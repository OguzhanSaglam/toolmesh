import {
  canonicalJson,
  evaluatePolicy,
  open,
  redact,
  seal,
  sha256,
  validateInput,
  type Environment,
  type JsonObject,
  type PolicyDecision,
  type SchemaIssue,
} from '@toolmesh/core';
import { and, eq, gt, inArray, lt, ne, sql, type InferSelectModel } from 'drizzle-orm';
import { connectionJob } from './catalog.ts';
import { ApiError, audit, notFound, type AppContext, type Caller } from './context.ts';
import type { Db, Tx } from './db.ts';
import * as s from './schema.ts';
import { emitWebhook } from './webhooks.ts';
import { runJob } from './worker-client.ts';

type Execution = InferSelectModel<typeof s.executions>;
type Target = NonNullable<Awaited<ReturnType<typeof loadTarget>>>;

const APPROVAL_TTL_MS = 60 * 60 * 1000;
const RUNNING_WINDOW_MS = 5 * 60 * 1000;
const MAX_ATTEMPTS = 3;

export interface InvokeRequest {
  caller: Caller;
  agentId: string;
  toolId: string;
  environment?: Environment | undefined;
  input: JsonObject;
  idempotencyKey?: string | undefined;
  replayOf?: string;
  requestId: string;
}

export interface InvokeResponse {
  executionId: string;
  status: Execution['status'];
  approvalRequired: boolean;
  approvalId: string | null;
  result: unknown;
  error: { code: string; message: string } | null;
  traceId: string;
}

async function loadTarget(db: Db | Tx, agentId: string, toolId: string) {
  const [row] = await db
    .select({
      agent: s.agents,
      tool: s.tools,
      version: s.toolVersions,
      connection: s.connections,
      workspace: s.workspaces,
    })
    .from(s.agents)
    .innerJoin(s.workspaces, eq(s.workspaces.id, s.agents.workspaceId))
    .innerJoin(s.tools, and(eq(s.tools.id, toolId), eq(s.tools.workspaceId, s.agents.workspaceId)))
    .innerJoin(s.toolVersions, and(eq(s.toolVersions.toolId, s.tools.id), eq(s.toolVersions.version, s.tools.version)))
    .innerJoin(s.connections, eq(s.connections.id, s.tools.connectionId))
    .where(eq(s.agents.id, agentId));
  return row ?? null;
}

export async function decide(
  db: Db | Tx,
  target: Target,
  options: { environment: Environment; payloadBytes: number; approved: boolean; excludeExecutionId?: string },
): Promise<PolicyDecision> {
  const { agent, tool, connection, workspace } = target;
  const others = options.excludeExecutionId ? ne(s.executions.id, options.excludeExecutionId) : undefined;
  const [grant] = await db
    .select()
    .from(s.agentToolGrants)
    .where(and(eq(s.agentToolGrants.agentId, agent.id), eq(s.agentToolGrants.toolId, tool.id)));
  const rules = await db
    .select({ rule: s.policyRules, policyName: s.policies.name })
    .from(s.policyRules)
    .innerJoin(s.policies, eq(s.policies.id, s.policyRules.policyId))
    .where(and(eq(s.policies.workspaceId, agent.workspaceId), eq(s.policies.enabled, true)));
  const [recent] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(s.executions)
    .where(
      and(
        eq(s.executions.agentId, agent.id),
        gt(s.executions.createdAt, new Date(Date.now() - 60_000)),
        ne(s.executions.status, 'denied'),
        others,
      ),
    );
  const [running] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(s.executions)
    .where(
      and(
        eq(s.executions.agentId, agent.id),
        inArray(s.executions.status, ['queued', 'running']),
        gt(s.executions.createdAt, new Date(Date.now() - RUNNING_WINDOW_MS)),
        others,
      ),
    );
  return evaluatePolicy({
    callerActive: workspace.archivedAt === null,
    scopeMatches: tool.workspaceId === agent.workspaceId,
    environment: options.environment,
    agent: { id: agent.id, active: agent.active, environment: agent.environment },
    tool: { id: tool.id, name: tool.name, risk: tool.risk, enabled: tool.enabled && !tool.missing },
    connection: { status: connection.status, environment: connection.environment },
    grant: grant ? { risk: grant.risk, requireApproval: grant.requireApproval } : null,
    rules: rules.map(({ rule, policyName }) => ({ ...rule, policyName })),
    limits: {
      ratePerMinute: agent.ratePerMinute,
      maxConcurrent: agent.maxConcurrent,
      timeoutMs: agent.timeoutMs,
      maxPayloadBytes: agent.maxPayloadBytes,
    },
    usage: { callsLastMinute: recent?.n ?? 0, running: running?.n ?? 0, payloadBytes: options.payloadBytes },
    approved: options.approved,
  });
}

export async function simulate(
  db: Db,
  request: { agentId: string; toolId: string; environment?: Environment | undefined; input?: JsonObject | undefined },
): Promise<{ decision: PolicyDecision; issues: SchemaIssue[] }> {
  const target = await loadTarget(db, request.agentId, request.toolId);
  if (!target) throw notFound('Agent or tool');
  const input = request.input;
  const decision = await decide(db, target, {
    environment: request.environment ?? target.agent.environment,
    payloadBytes: input ? Buffer.byteLength(JSON.stringify(input)) : 0,
    approved: false,
  });
  return { decision, issues: input ? validateInput(target.version.inputSchema, input) : [] };
}

export function toResponse(execution: Execution, approvalId: string | null = null, result?: unknown): InvokeResponse {
  return {
    executionId: execution.id,
    status: execution.status,
    approvalRequired: execution.status === 'awaiting_approval',
    approvalId,
    result: result === undefined ? (execution.result ?? null) : result,
    error: execution.errorCode ? { code: execution.errorCode, message: execution.errorMessage ?? '' } : null,
    traceId: execution.traceId,
  };
}

const hashRequest = (target: Target, environment: Environment, input: JsonObject) =>
  sha256(canonicalJson({ agentId: target.agent.id, toolVersionId: target.version.id, environment, input }));

const summary = (decision: PolicyDecision) => ({
  outcome: decision.outcome,
  reasonCode: decision.reasonCode,
  explanation: decision.explanation,
  trace: decision.trace,
});

export async function invokeTool(context: AppContext, request: InvokeRequest): Promise<InvokeResponse> {
  const { db, config } = context;
  const target = await loadTarget(db, request.agentId, request.toolId);
  if (!target) {
    if (request.caller.kind === 'agent')
      await audit(db, request.caller, {
        organizationId: request.caller.organizationId,
        workspaceId: request.caller.workspaceId,
        action: 'execution.denied',
        targetType: 'tool',
        targetId: request.toolId,
        detail: { reasonCode: 'TOOL_NOT_FOUND' },
        requestId: request.requestId,
      });
    throw notFound('Tool');
  }
  const environment = request.environment ?? target.agent.environment;
  const requestHash = hashRequest(target, environment, request.input);
  const requestBytes = Buffer.byteLength(JSON.stringify(request.input));
  const issues = validateInput(target.version.inputSchema, request.input);
  const redactedInput = redact(request.input, { extraKeys: target.workspace.redactKeys }) as JsonObject;
  const inputRedacted = canonicalJson(redactedInput) !== canonicalJson(request.input);
  const scope = { organizationId: target.workspace.organizationId, workspaceId: target.workspace.id };

  const created = await db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${target.agent.id}, 0))`);
    if (request.idempotencyKey) {
      const [existing] = await tx
        .select()
        .from(s.executions)
        .where(and(eq(s.executions.agentId, target.agent.id), eq(s.executions.idempotencyKey, request.idempotencyKey)));
      if (existing) {
        if (existing.requestHash !== requestHash)
          throw new ApiError(
            409,
            'IDEMPOTENCY_CONFLICT',
            'This idempotency key was already used for a different request.',
          );
        return { kind: 'existing' as const, execution: existing };
      }
    }
    const decision = await decide(tx, target, { environment, payloadBytes: requestBytes, approved: false });
    const invalid = decision.outcome !== 'deny' && issues.length > 0;
    const status =
      decision.outcome === 'deny'
        ? 'denied'
        : invalid
          ? 'failed'
          : decision.outcome === 'allow'
            ? 'running'
            : 'awaiting_approval';
    const now = new Date();
    const closed = status === 'denied' || status === 'failed';
    const [execution] = await tx
      .insert(s.executions)
      .values({
        ...{ workspaceId: scope.workspaceId, agentId: target.agent.id, toolId: target.tool.id },
        toolVersionId: target.version.id,
        connectionId: target.connection.id,
        requestedBy: request.caller.kind === 'user' ? request.caller.id : null,
        replayOf: request.replayOf ?? null,
        environment,
        risk: target.tool.risk,
        status,
        traceId: `trace_${crypto.randomUUID().replaceAll('-', '')}`,
        idempotencyKey: status === 'denied' ? null : (request.idempotencyKey ?? null),
        requestHash,
        decision: summary(decision),
        input: target.workspace.retainPayloads ? redactedInput : null,
        inputRedacted,
        requestBytes,
        errorCode: status === 'denied' ? decision.reasonCode : invalid ? 'INVALID_INPUT' : null,
        errorMessage:
          status === 'denied' ? decision.explanation : invalid ? 'The input does not match the tool schema.' : null,
        startedAt: status === 'running' ? now : null,
        finishedAt: closed ? now : null,
        durationMs: closed ? 0 : null,
      })
      .returning();
    if (!execution) throw new Error('The execution could not be created.');
    let approvalId: string | null = null;
    if (status === 'awaiting_approval') {
      const [approval] = await tx
        .insert(s.approvalRequests)
        .values({
          workspaceId: scope.workspaceId,
          executionId: execution.id,
          requestHash,
          inputPreview: redactedInput,
          sealedInput: seal(JSON.stringify(request.input), config.encryptionKey, execution.id),
          reason: decision.explanation,
          expiresAt: new Date(now.getTime() + APPROVAL_TTL_MS),
        })
        .returning({ id: s.approvalRequests.id });
      approvalId = approval?.id ?? null;
    }
    await audit(tx, request.caller, {
      ...scope,
      action:
        status === 'denied'
          ? 'execution.denied'
          : status === 'awaiting_approval'
            ? 'approval.requested'
            : 'execution.created',
      targetType: 'execution',
      targetId: execution.id,
      detail: { tool: target.tool.name, agent: target.agent.name, status, reasonCode: decision.reasonCode },
      requestId: request.requestId,
    });
    return { kind: 'created' as const, status, execution, approvalId, decision };
  });

  if (created.kind === 'existing') {
    const [approval] = await db
      .select({ id: s.approvalRequests.id })
      .from(s.approvalRequests)
      .where(eq(s.approvalRequests.executionId, created.execution.id));
    return toResponse(created.execution, approval?.id ?? null);
  }
  const { execution, decision } = created;
  const details = { executionId: execution.id, reasonCode: decision.reasonCode, traceId: execution.traceId };
  if (created.status === 'denied') {
    const limited = ['RATE_LIMITED', 'CONCURRENCY_LIMITED'].includes(decision.reasonCode);
    throw new ApiError(
      limited ? 429 : 403,
      limited ? decision.reasonCode : 'POLICY_DENIED',
      decision.explanation,
      details,
    );
  }
  if (created.status === 'failed')
    throw new ApiError(422, 'INVALID_INPUT', 'The input does not match the tool schema.', {
      executionId: execution.id,
      issues,
    });
  if (created.status === 'awaiting_approval') {
    emitWebhook(context, scope.workspaceId, 'approval.requested', {
      executionId: execution.id,
      approvalId: created.approvalId,
    });
    return toResponse(execution, created.approvalId);
  }
  return dispatch(context, execution, target, request.input, decision.limits.timeoutMs);
}

async function dispatch(
  context: AppContext,
  execution: Execution,
  target: Target,
  input: JsonObject,
  timeoutMs: number,
): Promise<InvokeResponse> {
  const { db, config } = context;
  const started = performance.now();
  const job = await connectionJob(db, target.connection, 'invoke', {
    tool: { key: target.tool.key, providerSchema: target.version.providerSchema },
    input,
    timeoutMs,
    redactKeys: target.workspace.redactKeys,
    traceId: execution.traceId,
  });
  let attempt = 0;
  let outcome;
  do {
    attempt += 1;
    if (attempt > 1) await new Promise((resolve) => setTimeout(resolve, 200 * 2 ** (attempt - 2)));
    outcome = await runJob(config, { ...job, attempt });
    await db.insert(s.executionAttempts).values({
      executionId: execution.id,
      number: attempt,
      ok: outcome.ok,
      durationMs: outcome.durationMs,
      errorCode: outcome.ok ? null : outcome.error.code,
      errorMessage: outcome.ok ? null : outcome.error.message,
    });
  } while (!outcome.ok && outcome.error.retryable && target.tool.idempotent && attempt < MAX_ATTEMPTS);

  const result = outcome.ok ? (outcome.result ?? null) : null;
  const status = outcome.ok ? 'succeeded' : outcome.error.code === 'PROVIDER_TIMEOUT' ? 'timed_out' : 'failed';
  const [finished] = await db
    .update(s.executions)
    .set({
      status,
      attemptCount: attempt,
      durationMs: Math.round(performance.now() - started),
      finishedAt: new Date(),
      result: target.workspace.retainPayloads ? result : null,
      responseBytes: outcome.ok ? Buffer.byteLength(JSON.stringify(result)) : null,
      errorCode: outcome.ok ? null : outcome.error.code,
      errorMessage: outcome.ok ? null : outcome.error.message,
    })
    .where(eq(s.executions.id, execution.id))
    .returning();
  await audit(db, null, {
    organizationId: target.workspace.organizationId,
    workspaceId: target.workspace.id,
    action: 'execution.finished',
    targetType: 'execution',
    targetId: execution.id,
    detail: { tool: target.tool.name, agent: target.agent.name, status, attempts: attempt },
  });
  emitWebhook(context, target.workspace.id, 'execution.finished', { executionId: execution.id, status });
  return toResponse(finished ?? execution, null, result);
}

export async function decideApproval(
  context: AppContext,
  caller: Extract<Caller, { kind: 'user' }>,
  approvalId: string,
  approve: boolean,
  note: string,
  requestId: string,
): Promise<InvokeResponse> {
  const { db, config } = context;
  const prepared = await db.transaction(async (tx) => {
    const [approval] = await tx
      .select()
      .from(s.approvalRequests)
      .where(eq(s.approvalRequests.id, approvalId))
      .for('update');
    if (!approval) throw notFound('Approval request');
    if (approval.status !== 'pending')
      throw new ApiError(409, 'APPROVAL_CLOSED', 'This approval request is already closed.');
    if (approval.expiresAt <= new Date())
      throw new ApiError(409, 'APPROVAL_EXPIRED', 'This approval request has expired.');
    const [execution] = await tx.select().from(s.executions).where(eq(s.executions.id, approval.executionId));
    if (!execution || !approval.sealedInput) throw notFound('Execution');
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${execution.agentId}, 0))`);
    const target = await loadTarget(tx, execution.agentId, execution.toolId);
    if (!target) throw notFound('Tool');
    const input = JSON.parse(open(approval.sealedInput, config.encryptionKey, execution.id)) as JsonObject;

    let decision: PolicyDecision | null = null;
    let denial: { code: string; message: string } | null = null;
    if (!approve) denial = { code: 'APPROVAL_REJECTED', message: 'The approver rejected the request.' };
    else if (hashRequest(target, execution.environment, input) !== approval.requestHash)
      denial = {
        code: 'REQUEST_CHANGED',
        message: 'The tool version changed after approval was requested. Send a new request.',
      };
    else {
      decision = await decide(tx, target, {
        environment: execution.environment,
        payloadBytes: execution.requestBytes,
        approved: true,
        excludeExecutionId: execution.id,
      });
      if (decision.outcome !== 'allow') denial = { code: decision.reasonCode, message: decision.explanation };
    }
    await tx
      .update(s.approvalRequests)
      .set({
        status: approve ? 'approved' : 'rejected',
        decidedBy: caller.id,
        decisionNote: note || null,
        decidedAt: new Date(),
        sealedInput: null,
      })
      .where(eq(s.approvalRequests.id, approval.id));
    const [updated] = await tx
      .update(s.executions)
      .set(
        denial
          ? {
              status: 'denied',
              errorCode: denial.code,
              errorMessage: denial.message,
              finishedAt: new Date(),
              ...(decision ? { decision: summary(decision) } : {}),
            }
          : { status: 'running', startedAt: new Date(), ...(decision ? { decision: summary(decision) } : {}) },
      )
      .where(eq(s.executions.id, execution.id))
      .returning();
    await audit(tx, caller, {
      organizationId: target.workspace.organizationId,
      workspaceId: target.workspace.id,
      action: approve ? 'approval.approved' : 'approval.rejected',
      targetType: 'approval',
      targetId: approval.id,
      detail: { executionId: execution.id, tool: target.tool.name, note, ...(denial ? { denial: denial.code } : {}) },
      requestId,
    });
    return { execution: updated ?? execution, target, input, denial, timeoutMs: decision?.limits.timeoutMs ?? 15_000 };
  });
  if (prepared.denial) return toResponse(prepared.execution);
  return dispatch(context, prepared.execution, prepared.target, prepared.input, prepared.timeoutMs);
}

export async function sweep(context: AppContext) {
  const { db } = context;
  const now = new Date();
  const expired = await db
    .update(s.approvalRequests)
    .set({ status: 'expired', sealedInput: null, decidedAt: now })
    .where(and(eq(s.approvalRequests.status, 'pending'), lt(s.approvalRequests.expiresAt, now)))
    .returning({ executionId: s.approvalRequests.executionId });
  if (expired.length)
    await db
      .update(s.executions)
      .set({ status: 'denied', errorCode: 'APPROVAL_EXPIRED', errorMessage: 'The approval expired.', finishedAt: now })
      .where(
        and(
          eq(s.executions.status, 'awaiting_approval'),
          inArray(
            s.executions.id,
            expired.map((e) => e.executionId),
          ),
        ),
      );
  await db
    .update(s.executions)
    .set({
      status: 'failed',
      errorCode: 'INTERRUPTED',
      errorMessage: 'The execution was interrupted.',
      finishedAt: now,
    })
    .where(
      and(
        inArray(s.executions.status, ['queued', 'running']),
        lt(
          sql`coalesce(${s.executions.startedAt}, ${s.executions.createdAt})`,
          new Date(now.getTime() - RUNNING_WINDOW_MS),
        ),
      ),
    );
  await db.delete(s.sessions).where(lt(s.sessions.expiresAt, now));
}
