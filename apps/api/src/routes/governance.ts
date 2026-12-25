import { EXECUTION_STATUSES, randomToken, RISKS, seal, WEBHOOK_EVENTS } from '@toolmesh/core';
import { and, asc, desc, eq, gte, inArray, lt, or, sql, type SQL } from 'drizzle-orm';
import type { PgColumn } from 'drizzle-orm/pg-core';
import { z } from 'zod';
import {
  ApiError,
  audit,
  decodeCursor,
  encodeCursor,
  notFound,
  requireOrgAdmin,
  requireUser,
  requireWorkspace,
  type AppContext,
} from '../context.ts';
import { decideApproval, invokeTool, simulate } from '../invoke.ts';
import * as s from '../schema.ts';
import { deliver } from '../webhooks.ts';
import { workerHealthy } from '../worker-client.ts';
import { environment, idParams, jsonInput, name, pageQuery, workspaceQuery, type App } from './shared.ts';

const invokeResponse = z.object({
  executionId: z.uuid(),
  status: z.enum(EXECUTION_STATUSES),
  approvalRequired: z.boolean(),
  approvalId: z.uuid().nullable(),
  result: z.unknown(),
  error: z.object({ code: z.string(), message: z.string() }).nullable(),
  traceId: z.string(),
});

const ruleSchema = z
  .object({
    effect: z.enum(['allow', 'deny', 'require_approval', 'limit']),
    agentId: z.uuid().nullable().default(null),
    toolPattern: z.string().trim().min(1).max(200).nullable().default(null),
    risk: z.enum(RISKS).nullable().default(null),
    environment: environment.nullable().default(null),
    ratePerMinute: z.number().int().min(1).max(10_000).nullable().default(null),
    timeoutMs: z.number().int().min(100).max(60_000).nullable().default(null),
    maxPayloadBytes: z.number().int().min(100).max(1_000_000).nullable().default(null),
  })
  .refine((r) => r.effect !== 'allow' || r.agentId !== null || r.toolPattern !== null, {
    message: 'An allow rule must name at least one agent or tool pattern.',
  })
  .refine(
    (r) => r.effect !== 'limit' || r.ratePerMinute !== null || r.timeoutMs !== null || r.maxPayloadBytes !== null,
    {
      message: 'A limit rule must contain at least one limit.',
    },
  );
const policyBody = z.object({
  name,
  description: z.string().trim().max(500).default(''),
  enabled: z.boolean().default(true),
  rules: z.array(ruleSchema).min(1).max(100),
});
const executionFilters = z.object({
  workspaceId: z.uuid(),
  status: z.enum(EXECUTION_STATUSES).optional(),
  toolId: z.uuid().optional(),
  agentId: z.uuid().optional(),
  risk: z.enum(RISKS).optional(),
  from: z.iso.datetime({ offset: true }).optional(),
  to: z.iso.datetime({ offset: true }).optional(),
});
const analyticsQuery = z.object({
  workspaceId: z.uuid(),
  days: z.coerce.number().int().min(1).max(90).default(7),
  environment: environment.optional(),
  includeDemo: z.enum(['true', 'false']).default('true'),
});

const before = (createdAt: PgColumn, id: PgColumn, cursor: string | undefined): SQL | undefined => {
  if (!cursor) return undefined;
  const c = decodeCursor(cursor);
  const time = sql`date_trunc('milliseconds', ${createdAt})`;
  return or(lt(time, c.createdAt.toISOString()), and(eq(time, c.createdAt.toISOString()), lt(id, c.id)));
};
const paginate = <T extends { id: string; createdAt: Date }>(rows: T[], limit: number) => {
  const data = rows.slice(0, limit);
  const last = data.at(-1);
  return { data, nextCursor: rows.length > limit && last ? encodeCursor(last.createdAt, last.id) : null };
};
const csvCell = (value: unknown) => {
  const text = value instanceof Date ? value.toISOString() : String(value ?? '');
  return `"${(/^[=+\-@\t\r]/.test(text) ? `'${text}` : text).replaceAll('"', '""')}"`;
};

export function governanceRoutes(app: App, context: AppContext) {
  const { db, config } = context;

  app.post(
    '/tools/:id/invoke',
    {
      schema: {
        tags: ['Execution'],
        summary: 'Runs a tool after policy checks',
        params: idParams,
        body: z.object({
          agentId: z.uuid().optional().describe('Optional with an agent key, required with a user session'),
          environment: environment.optional(),
          input: jsonInput,
          idempotencyKey: z.string().min(8).max(200).optional(),
        }),
        response: { 200: invokeResponse, 202: invokeResponse },
      },
    },
    async (request, reply) => {
      const caller = request.caller;
      if (!caller) throw new ApiError(401, 'UNAUTHENTICATED', 'A valid API key or session is required.');
      const { agentId: requested, ...body } = request.body;
      let agentId: string;
      if (caller.kind === 'agent') {
        if (!caller.scopes.includes('tools:invoke'))
          throw new ApiError(403, 'SCOPE_MISSING', 'The key does not have the tool invocation scope.');
        if (requested && requested !== caller.id)
          throw new ApiError(403, 'AGENT_MISMATCH', 'The key belongs to another agent.');
        agentId = caller.id;
      } else {
        if (!requested) throw new ApiError(400, 'VALIDATION_FAILED', 'agentId is required.');
        const [agent] = await db.select().from(s.agents).where(eq(s.agents.id, requested));
        if (!agent) throw notFound('Agent');
        await requireWorkspace(db, caller, agent.workspaceId, 'operator');
        agentId = agent.id;
      }
      const response = await invokeTool(context, {
        caller,
        agentId,
        toolId: request.params.id,
        requestId: request.id,
        ...body,
      });
      return reply.code(response.approvalRequired ? 202 : 200).send(response);
    },
  );

  app.get(
    '/policies',
    { schema: { tags: ['Policies'], summary: 'Lists policies with their rules', querystring: workspaceQuery } },
    async (request) => {
      await requireWorkspace(db, requireUser(request), request.query.workspaceId, 'viewer');
      const rows = await db
        .select()
        .from(s.policies)
        .where(eq(s.policies.workspaceId, request.query.workspaceId))
        .orderBy(asc(s.policies.name));
      const rules = rows.length
        ? await db
            .select()
            .from(s.policyRules)
            .where(
              inArray(
                s.policyRules.policyId,
                rows.map((r) => r.id),
              ),
            )
            .orderBy(asc(s.policyRules.createdAt))
        : [];
      return { data: rows.map((row) => ({ ...row, rules: rules.filter((rule) => rule.policyId === row.id) })) };
    },
  );

  async function assertRuleAgents(workspaceId: string, rules: z.infer<typeof ruleSchema>[]) {
    const ids = [...new Set(rules.map((r) => r.agentId).filter((v) => v !== null))];
    if (!ids.length) return;
    const found = await db
      .select({ id: s.agents.id })
      .from(s.agents)
      .where(and(inArray(s.agents.id, ids), eq(s.agents.workspaceId, workspaceId)));
    if (found.length !== ids.length) throw notFound('Agent in the rule');
  }

  app.post(
    '/policies',
    {
      schema: {
        tags: ['Policies'],
        summary: 'Creates a policy',
        body: policyBody.extend({ workspaceId: z.uuid() }),
      },
    },
    async (request, reply) => {
      const user = requireUser(request);
      const { rules, ...values } = request.body;
      await requireWorkspace(db, user, values.workspaceId, 'admin');
      await assertRuleAgents(values.workspaceId, rules);
      const row = await db.transaction(async (tx) => {
        const [created] = await tx.insert(s.policies).values(values).returning();
        if (!created) throw new Error('The policy could not be created.');
        await tx.insert(s.policyRules).values(rules.map((rule) => ({ ...rule, policyId: created.id })));
        await audit(tx, user, {
          organizationId: user.organizationId,
          workspaceId: values.workspaceId,
          action: 'policy.created',
          targetType: 'policy',
          targetId: created.id,
          detail: { name: values.name, rules },
          requestId: request.id,
        });
        return created;
      });
      return reply.code(201).send({ data: row });
    },
  );

  async function loadPolicy(id: string, user: ReturnType<typeof requireUser>) {
    const [policy] = await db.select().from(s.policies).where(eq(s.policies.id, id));
    if (!policy) throw notFound('Policy');
    await requireWorkspace(db, user, policy.workspaceId, 'admin');
    return policy;
  }

  app.put(
    '/policies/:id',
    {
      schema: {
        tags: ['Policies'],
        summary: 'Replaces a policy and its rules',
        params: idParams,
        body: policyBody,
      },
    },
    async (request) => {
      const user = requireUser(request);
      const policy = await loadPolicy(request.params.id, user);
      const { rules, ...values } = request.body;
      await assertRuleAgents(policy.workspaceId, rules);
      await db.transaction(async (tx) => {
        await tx.update(s.policies).set(values).where(eq(s.policies.id, policy.id));
        await tx.delete(s.policyRules).where(eq(s.policyRules.policyId, policy.id));
        await tx.insert(s.policyRules).values(rules.map((rule) => ({ ...rule, policyId: policy.id })));
        await audit(tx, user, {
          organizationId: user.organizationId,
          workspaceId: policy.workspaceId,
          action: 'policy.updated',
          targetType: 'policy',
          targetId: policy.id,
          detail: { name: values.name, enabled: values.enabled, rules },
          requestId: request.id,
        });
      });
      return { data: { ok: true } };
    },
  );

  app.delete(
    '/policies/:id',
    { schema: { tags: ['Policies'], summary: 'Deletes a policy', params: idParams } },
    async (request) => {
      const user = requireUser(request);
      const policy = await loadPolicy(request.params.id, user);
      await db.transaction(async (tx) => {
        await tx.delete(s.policies).where(eq(s.policies.id, policy.id));
        await audit(tx, user, {
          organizationId: user.organizationId,
          workspaceId: policy.workspaceId,
          action: 'policy.deleted',
          targetType: 'policy',
          targetId: policy.id,
          detail: { name: policy.name },
          requestId: request.id,
        });
      });
      return { data: { ok: true } };
    },
  );

  app.post(
    '/policies/evaluate',
    {
      schema: {
        tags: ['Policies'],
        summary: 'Explains the policy decision without running the tool',
        body: z.object({
          agentId: z.uuid(),
          toolId: z.uuid(),
          environment: environment.optional(),
          input: jsonInput.optional(),
        }),
      },
    },
    async (request) => {
      const user = requireUser(request);
      const [agent] = await db.select().from(s.agents).where(eq(s.agents.id, request.body.agentId));
      if (!agent) throw notFound('Agent');
      await requireWorkspace(db, user, agent.workspaceId, 'viewer');
      return { data: await simulate(db, request.body) };
    },
  );

  app.get(
    '/approvals',
    {
      schema: {
        tags: ['Approvals'],
        summary: 'Lists approval requests',
        querystring: workspaceQuery.extend({
          status: z.enum(['pending', 'approved', 'rejected', 'expired']).optional(),
        }),
      },
    },
    async (request) => {
      await requireWorkspace(db, requireUser(request), request.query.workspaceId, 'viewer');
      const data = await db
        .select({
          id: s.approvalRequests.id,
          executionId: s.approvalRequests.executionId,
          status: s.approvalRequests.status,
          inputPreview: s.approvalRequests.inputPreview,
          reason: s.approvalRequests.reason,
          decisionNote: s.approvalRequests.decisionNote,
          decidedAt: s.approvalRequests.decidedAt,
          expiresAt: s.approvalRequests.expiresAt,
          createdAt: s.approvalRequests.createdAt,
          decidedByName: s.users.name,
          toolName: s.tools.name,
          agentName: s.agents.name,
          risk: s.executions.risk,
          environment: s.executions.environment,
        })
        .from(s.approvalRequests)
        .innerJoin(s.executions, eq(s.executions.id, s.approvalRequests.executionId))
        .innerJoin(s.tools, eq(s.tools.id, s.executions.toolId))
        .innerJoin(s.agents, eq(s.agents.id, s.executions.agentId))
        .leftJoin(s.users, eq(s.users.id, s.approvalRequests.decidedBy))
        .where(
          and(
            eq(s.approvalRequests.workspaceId, request.query.workspaceId),
            request.query.status ? eq(s.approvalRequests.status, request.query.status) : undefined,
          ),
        )
        .orderBy(desc(s.approvalRequests.createdAt))
        .limit(100);
      return { data };
    },
  );

  app.post(
    '/approvals/:id/decision',
    {
      schema: {
        tags: ['Approvals'],
        summary: 'Approves or rejects a request. Policy is evaluated again after approval',
        params: idParams,
        body: z.object({ decision: z.enum(['approve', 'reject']), note: z.string().trim().max(500).default('') }),
        response: { 200: invokeResponse },
      },
    },
    async (request) => {
      const user = requireUser(request);
      const [approval] = await db.select().from(s.approvalRequests).where(eq(s.approvalRequests.id, request.params.id));
      if (!approval) throw notFound('Approval request');
      await requireWorkspace(db, user, approval.workspaceId, 'admin');
      return decideApproval(
        context,
        user,
        approval.id,
        request.body.decision === 'approve',
        request.body.note,
        request.id,
      );
    },
  );

  const executionRow = {
    id: s.executions.id,
    status: s.executions.status,
    risk: s.executions.risk,
    environment: s.executions.environment,
    durationMs: s.executions.durationMs,
    attemptCount: s.executions.attemptCount,
    errorCode: s.executions.errorCode,
    isDemo: s.executions.isDemo,
    createdAt: s.executions.createdAt,
    toolId: s.tools.id,
    toolName: s.tools.name,
    agentId: s.agents.id,
    agentName: s.agents.name,
  };

  app.get(
    '/executions',
    {
      schema: {
        tags: ['Execution'],
        summary: 'Pages through execution history with a cursor',
        querystring: executionFilters.extend(pageQuery.shape),
      },
    },
    async (request) => {
      const q = request.query;
      await requireWorkspace(db, requireUser(request), q.workspaceId, 'viewer');
      const rows = await db
        .select(executionRow)
        .from(s.executions)
        .innerJoin(s.tools, eq(s.tools.id, s.executions.toolId))
        .innerJoin(s.agents, eq(s.agents.id, s.executions.agentId))
        .where(
          and(
            eq(s.executions.workspaceId, q.workspaceId),
            q.status ? eq(s.executions.status, q.status) : undefined,
            q.toolId ? eq(s.executions.toolId, q.toolId) : undefined,
            q.agentId ? eq(s.executions.agentId, q.agentId) : undefined,
            q.risk ? eq(s.executions.risk, q.risk) : undefined,
            q.from ? gte(s.executions.createdAt, new Date(q.from)) : undefined,
            q.to ? lt(s.executions.createdAt, new Date(q.to)) : undefined,
            before(s.executions.createdAt, s.executions.id, q.cursor),
          ),
        )
        .orderBy(desc(sql`date_trunc('milliseconds', ${s.executions.createdAt})`), desc(s.executions.id))
        .limit(q.limit + 1);
      return paginate(rows, q.limit);
    },
  );

  async function loadExecution(id: string) {
    const [row] = await db
      .select({
        execution: s.executions,
        tool: s.tools,
        agent: s.agents,
        connectionName: s.connections.name,
        version: s.toolVersions,
      })
      .from(s.executions)
      .innerJoin(s.tools, eq(s.tools.id, s.executions.toolId))
      .innerJoin(s.agents, eq(s.agents.id, s.executions.agentId))
      .innerJoin(s.connections, eq(s.connections.id, s.executions.connectionId))
      .innerJoin(s.toolVersions, eq(s.toolVersions.id, s.executions.toolVersionId))
      .where(eq(s.executions.id, id));
    return row;
  }
  type Loaded = NonNullable<Awaited<ReturnType<typeof loadExecution>>>;
  const replayBlock = ({ execution, tool }: Loaded): string | null => {
    if (execution.isDemo) return 'Demo records cannot be replayed.';
    if (tool.risk === 'destructive' || tool.risk === 'privileged')
      return 'Destructive and privileged operations cannot be replayed.';
    if (!tool.idempotent) return 'The tool is not marked as idempotent.';
    if (!execution.finishedAt) return 'The execution has not finished yet.';
    if (!execution.input) return 'The input of this execution was not stored.';
    if (execution.inputRedacted) return 'The input contained secrets that are not stored, so it cannot be replayed.';
    return null;
  };

  app.get(
    '/executions/:id',
    {
      schema: {
        tags: ['Execution'],
        summary: 'Execution detail. An agent key only sees its own executions',
        params: idParams,
      },
    },
    async (request) => {
      const row = await loadExecution(request.params.id);
      if (!row) throw notFound('Execution');
      if (request.caller?.kind === 'agent') {
        if (row.execution.agentId !== request.caller.id) throw notFound('Execution');
      } else await requireWorkspace(db, requireUser(request), row.execution.workspaceId, 'viewer');
      const attempts = await db
        .select()
        .from(s.executionAttempts)
        .where(eq(s.executionAttempts.executionId, row.execution.id))
        .orderBy(asc(s.executionAttempts.number));
      const [approval] = await db
        .select({
          id: s.approvalRequests.id,
          status: s.approvalRequests.status,
          decisionNote: s.approvalRequests.decisionNote,
          decidedAt: s.approvalRequests.decidedAt,
        })
        .from(s.approvalRequests)
        .where(eq(s.approvalRequests.executionId, row.execution.id));
      const blocked = replayBlock(row);
      return {
        data: {
          ...row.execution,
          toolName: row.tool.name,
          agentName: row.agent.name,
          connectionName: row.connectionName,
          toolVersion: row.version.version,
          adapterVersion: row.version.adapterVersion,
          attempts,
          approval: approval ?? null,
          replay: { allowed: blocked === null, reason: blocked },
        },
      };
    },
  );

  app.post(
    '/executions/:id/replay',
    {
      schema: {
        tags: ['Execution'],
        summary: 'Repeats an idempotent execution after checking permissions again',
        params: idParams,
        response: { 200: invokeResponse },
      },
    },
    async (request) => {
      const user = requireUser(request);
      const row = await loadExecution(request.params.id);
      if (!row) throw notFound('Execution');
      await requireWorkspace(db, user, row.execution.workspaceId, 'operator');
      const blocked = replayBlock(row);
      if (blocked || !row.execution.input) throw new ApiError(409, 'REPLAY_NOT_ALLOWED', blocked ?? '');
      return invokeTool(context, {
        caller: user,
        agentId: row.agent.id,
        toolId: row.tool.id,
        environment: row.execution.environment,
        input: row.execution.input,
        replayOf: row.execution.id,
        requestId: request.id,
      });
    },
  );

  const analyticsWhere = (q: z.infer<typeof analyticsQuery>) =>
    and(
      eq(s.executions.workspaceId, q.workspaceId),
      gte(s.executions.createdAt, new Date(Date.now() - q.days * 86_400_000)),
      q.environment ? eq(s.executions.environment, q.environment) : undefined,
      q.includeDemo === 'false' ? eq(s.executions.isDemo, false) : undefined,
    );
  const failed = sql`${s.executions.status} in ('failed', 'timed_out')`;

  app.get(
    '/analytics/overview',
    { schema: { tags: ['Analytics'], summary: 'Execution metrics', querystring: analyticsQuery } },
    async (request) => {
      const q = request.query;
      await requireWorkspace(db, requireUser(request), q.workspaceId, 'viewer');
      const where = analyticsWhere(q);
      const unit = q.days <= 2 ? 'hour' : 'day';
      const [totals] = await db
        .select({
          total: sql<number>`count(*)::int`,
          succeeded: sql<number>`(count(*) filter (where ${s.executions.status} = 'succeeded'))::int`,
          failed: sql<number>`(count(*) filter (where ${failed}))::int`,
          denied: sql<number>`(count(*) filter (where ${s.executions.status} = 'denied'))::int`,
          demo: sql<number>`(count(*) filter (where ${s.executions.isDemo}))::int`,
          p50: sql<
            number | null
          >`percentile_cont(0.5) within group (order by ${s.executions.durationMs}) filter (where ${s.executions.status} = 'succeeded')`,
          p95: sql<
            number | null
          >`percentile_cont(0.95) within group (order by ${s.executions.durationMs}) filter (where ${s.executions.status} = 'succeeded')`,
          p99: sql<
            number | null
          >`percentile_cont(0.99) within group (order by ${s.executions.durationMs}) filter (where ${s.executions.status} = 'succeeded')`,
        })
        .from(s.executions)
        .where(where);
      const series = await db.execute(sql`
      with buckets as (
        select generate_series(
          date_trunc(${unit}, now() - make_interval(days => ${q.days})),
          date_trunc(${unit}, now()),
          make_interval(${sql.raw(unit === 'hour' ? 'hours' : 'days')} => 1)
        ) as bucket
      ), counts as (
        select date_trunc(${unit}, ${s.executions.createdAt}) as bucket,
          (count(*) filter (where ${s.executions.status} = 'succeeded'))::int as succeeded,
          (count(*) filter (where ${failed}))::int as failed,
          (count(*) filter (where ${s.executions.status} = 'denied'))::int as denied
        from ${s.executions} where ${where} group by 1
      )
      select to_char(b.bucket at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') as bucket,
        coalesce(c.succeeded, 0) as succeeded, coalesce(c.failed, 0) as failed, coalesce(c.denied, 0) as denied
      from buckets b left join counts c using (bucket) order by 1`);
      const count = sql<number>`count(*)::int`;
      const topTools = await db
        .select({ id: s.tools.id, name: s.tools.name, count })
        .from(s.executions)
        .innerJoin(s.tools, eq(s.tools.id, s.executions.toolId))
        .where(where)
        .groupBy(s.tools.id)
        .orderBy(desc(count))
        .limit(8);
      const topAgents = await db
        .select({ id: s.agents.id, name: s.agents.name, count })
        .from(s.executions)
        .innerJoin(s.agents, eq(s.agents.id, s.executions.agentId))
        .where(where)
        .groupBy(s.agents.id)
        .orderBy(desc(count))
        .limit(8);
      const agentFlow = await db
        .select({
          id: s.agents.id,
          name: s.agents.name,
          total: sql<number>`count(${s.executions.id})::int`,
          denied: sql<number>`(count(*) filter (where ${s.executions.status} = 'denied'))::int`,
        })
        .from(s.agents)
        .leftJoin(s.executions, and(eq(s.executions.agentId, s.agents.id), where))
        .where(eq(s.agents.workspaceId, q.workspaceId))
        .groupBy(s.agents.id)
        .orderBy(asc(s.agents.name));
      const connectionFlow = await db
        .select({
          id: s.connections.id,
          name: s.connections.name,
          status: s.connections.status,
          total: sql<number>`(count(*) filter (where ${s.executions.status} <> 'denied'))::int`,
          failed: sql<number>`(count(*) filter (where ${failed}))::int`,
        })
        .from(s.connections)
        .leftJoin(s.executions, and(eq(s.executions.connectionId, s.connections.id), where))
        .where(eq(s.connections.workspaceId, q.workspaceId))
        .groupBy(s.connections.id)
        .orderBy(asc(s.connections.name));
      const [inventory] = await db
        .select({
          connected: sql<number>`(count(*) filter (where ${s.connections.status} in ('connected', 'degraded')))::int`,
          connections: sql<number>`count(*)::int`,
          tools: sql<number>`(select count(*)::int from ${s.tools} where ${s.tools.workspaceId} = ${q.workspaceId} and ${s.tools.enabled})`,
        })
        .from(s.connections)
        .where(eq(s.connections.workspaceId, q.workspaceId));
      const completed = (totals?.succeeded ?? 0) + (totals?.failed ?? 0);
      return {
        data: {
          unit,
          totals: { ...totals, completed, failureRate: completed ? (totals?.failed ?? 0) / completed : null },
          series: series.rows,
          topTools,
          topAgents,
          inventory,
          flow: { agents: agentFlow, connections: connectionFlow },
        },
      };
    },
  );

  app.get(
    '/analytics/export.csv',
    { schema: { tags: ['Analytics'], summary: 'Exports executions as CSV', querystring: analyticsQuery } },
    async (request, reply) => {
      await requireWorkspace(db, requireUser(request), request.query.workspaceId, 'viewer');
      const rows = await db
        .select(executionRow)
        .from(s.executions)
        .innerJoin(s.tools, eq(s.tools.id, s.executions.toolId))
        .innerJoin(s.agents, eq(s.agents.id, s.executions.agentId))
        .where(analyticsWhere(request.query))
        .orderBy(desc(s.executions.createdAt))
        .limit(50_000);
      const columns = [
        'id',
        'createdAt',
        'toolName',
        'agentName',
        'environment',
        'risk',
        'status',
        'durationMs',
        'attemptCount',
        'errorCode',
        'isDemo',
      ] as const;
      const csv = [columns.join(','), ...rows.map((row) => columns.map((c) => csvCell(row[c])).join(','))].join('\r\n');
      return reply
        .type('text/csv; charset=utf-8')
        .header('content-disposition', 'attachment; filename="toolmesh-executions.csv"')
        .send(`\uFEFF${csv}`);
    },
  );

  app.get(
    '/audit-events',
    {
      schema: {
        tags: ['Administration'],
        summary: 'Pages through audit events with a cursor',
        querystring: pageQuery.extend({ workspaceId: z.uuid().optional(), action: z.string().max(100).optional() }),
      },
    },
    async (request) => {
      const user = requireUser(request);
      const q = request.query;
      if (q.workspaceId) await requireWorkspace(db, user, q.workspaceId, 'admin');
      else requireOrgAdmin(request);
      const rows = await db
        .select()
        .from(s.auditEvents)
        .where(
          and(
            eq(s.auditEvents.organizationId, user.organizationId),
            q.workspaceId ? eq(s.auditEvents.workspaceId, q.workspaceId) : undefined,
            q.action ? eq(s.auditEvents.action, q.action) : undefined,
            before(s.auditEvents.createdAt, s.auditEvents.id, q.cursor),
          ),
        )
        .orderBy(desc(sql`date_trunc('milliseconds', ${s.auditEvents.createdAt})`), desc(s.auditEvents.id))
        .limit(q.limit + 1);
      return paginate(rows, q.limit);
    },
  );

  const publicWebhook = {
    id: s.webhooks.id,
    url: s.webhooks.url,
    events: s.webhooks.events,
    active: s.webhooks.active,
    lastStatus: s.webhooks.lastStatus,
    lastDeliveredAt: s.webhooks.lastDeliveredAt,
  };
  async function loadWebhook(id: string, user: ReturnType<typeof requireUser>) {
    const [hook] = await db.select().from(s.webhooks).where(eq(s.webhooks.id, id));
    if (!hook) throw notFound('Webhook');
    await requireWorkspace(db, user, hook.workspaceId, 'admin');
    return hook;
  }

  app.get(
    '/webhooks',
    { schema: { tags: ['Webhooks'], summary: 'Lists webhooks', querystring: workspaceQuery } },
    async (request) => {
      await requireWorkspace(db, requireUser(request), request.query.workspaceId, 'viewer');
      return {
        data: await db
          .select(publicWebhook)
          .from(s.webhooks)
          .where(eq(s.webhooks.workspaceId, request.query.workspaceId)),
      };
    },
  );

  app.post(
    '/webhooks',
    {
      schema: {
        tags: ['Webhooks'],
        summary: 'Adds a webhook. The signing secret is only shown in this response',
        body: z.object({
          workspaceId: z.uuid(),
          url: z.url({ protocol: /^https?$/ }),
          events: z.array(z.enum(WEBHOOK_EVENTS)).min(1),
        }),
      },
    },
    async (request, reply) => {
      const user = requireUser(request);
      await requireWorkspace(db, user, request.body.workspaceId, 'admin');
      const id = crypto.randomUUID();
      const secret = `whsec_${randomToken()}`;
      await db.insert(s.webhooks).values({ id, ...request.body, sealedSecret: seal(secret, config.encryptionKey, id) });
      await audit(db, user, {
        organizationId: user.organizationId,
        workspaceId: request.body.workspaceId,
        action: 'webhook.created',
        targetType: 'webhook',
        targetId: id,
        detail: { url: request.body.url, events: request.body.events },
        requestId: request.id,
      });
      return reply.code(201).header('cache-control', 'no-store').send({ data: { id, secret } });
    },
  );

  app.post(
    '/webhooks/:id/test',
    { schema: { tags: ['Webhooks'], summary: 'Sends a test event', params: idParams } },
    async (request) => {
      const hook = await loadWebhook(request.params.id, requireUser(request));
      return { data: await deliver(context, hook, 'webhook.test', { message: 'ToolMesh test event' }) };
    },
  );

  app.delete(
    '/webhooks/:id',
    { schema: { tags: ['Webhooks'], summary: 'Deletes a webhook', params: idParams } },
    async (request) => {
      const user = requireUser(request);
      const hook = await loadWebhook(request.params.id, user);
      await db.delete(s.webhooks).where(eq(s.webhooks.id, hook.id));
      await audit(db, user, {
        organizationId: user.organizationId,
        workspaceId: hook.workspaceId,
        action: 'webhook.deleted',
        targetType: 'webhook',
        targetId: hook.id,
        requestId: request.id,
      });
      return { data: { ok: true } };
    },
  );

  app.get(
    '/system',
    { schema: { tags: ['Administration'], summary: 'Version and component health' } },
    async (request) => {
      requireUser(request);
      const providers = await db.select().from(s.providers);
      return {
        data: {
          version: '0.3.0',
          database: true,
          worker: await workerHealthy(config),
          ldap: Boolean(config.LDAP_URL),
          providers,
        },
      };
    },
  );
}
