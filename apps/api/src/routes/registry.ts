import { adapters } from '@toolmesh/adapters';
import { connectionConfigSchema, credentialSchema, PROVIDER_TYPES, RISKS, seal, type Credential } from '@toolmesh/core';
import { and, asc, desc, eq, ilike, inArray, or, sql } from 'drizzle-orm';
import { z } from 'zod';
import { createApiKey } from '../auth.ts';
import { checkConnection, connectionJob, importTools } from '../catalog.ts';
import {
  ApiError,
  audit,
  notFound,
  requireUser,
  requireWorkspace,
  type AppContext,
  type UserCaller,
  type WorkspaceRole,
} from '../context.ts';
import * as s from '../schema.ts';
import { runJob } from '../worker-client.ts';
import { environment, idParams, name, workspaceQuery, type App } from './shared.ts';

const agentFields = {
  name,
  description: z.string().trim().max(500).default(''),
  projectId: z.uuid().nullable().default(null),
  ratePerMinute: z.number().int().min(1).max(10_000).default(60),
  maxConcurrent: z.number().int().min(1).max(100).default(5),
  timeoutMs: z.number().int().min(100).max(60_000).default(15_000),
  maxPayloadBytes: z.number().int().min(100).max(1_000_000).default(65_536),
};
const agentPatch = z.object({
  name: name.optional(),
  description: z.string().trim().max(500).optional(),
  projectId: z.uuid().nullable().optional(),
  active: z.boolean().optional(),
  ratePerMinute: z.number().int().min(1).max(10_000).optional(),
  maxConcurrent: z.number().int().min(1).max(100).optional(),
  timeoutMs: z.number().int().min(100).max(60_000).optional(),
  maxPayloadBytes: z.number().int().min(100).max(1_000_000).optional(),
});

export function registryRoutes(app: App, context: AppContext) {
  const { db, config } = context;

  async function loadConnection(user: UserCaller, id: string, role: WorkspaceRole) {
    const [row] = await db.select().from(s.connections).where(eq(s.connections.id, id));
    if (!row) throw notFound('Connection');
    await requireWorkspace(db, user, row.workspaceId, role);
    return row;
  }
  async function loadAgent(user: UserCaller, id: string, role: WorkspaceRole) {
    const [row] = await db.select().from(s.agents).where(eq(s.agents.id, id));
    if (!row) throw notFound('Agent');
    await requireWorkspace(db, user, row.workspaceId, role);
    return row;
  }
  async function assertProject(workspaceId: string, projectId: string | null | undefined) {
    if (!projectId) return;
    const [row] = await db
      .select()
      .from(s.projects)
      .where(and(eq(s.projects.id, projectId), eq(s.projects.workspaceId, workspaceId)));
    if (!row) throw notFound('Project');
  }
  const sealCredential = (connectionId: string, credential: Credential) => ({
    connectionId,
    type: credential.type,
    sealed: seal(JSON.stringify(credential), config.encryptionKey, connectionId),
    rotatedAt: new Date(),
  });

  app.get(
    '/connections',
    { schema: { tags: ['Connections'], summary: 'Lists connections', querystring: workspaceQuery } },
    async (request) => {
      await requireWorkspace(db, requireUser(request), request.query.workspaceId, 'viewer');
      const rows = await db
        .select({
          connection: s.connections,
          simulated: s.providers.simulated,
          credentialType: s.credentials.type,
          credentialRotatedAt: s.credentials.rotatedAt,
          toolCount: sql<number>`(select count(*)::int from ${s.tools} where ${s.tools.connectionId} = ${s.connections.id} and not ${s.tools.missing})`,
          enabledCount: sql<number>`(select count(*)::int from ${s.tools} where ${s.tools.connectionId} = ${s.connections.id} and ${s.tools.enabled})`,
        })
        .from(s.connections)
        .innerJoin(s.providers, eq(s.providers.type, s.connections.providerType))
        .leftJoin(s.credentials, eq(s.credentials.connectionId, s.connections.id))
        .where(eq(s.connections.workspaceId, request.query.workspaceId))
        .orderBy(asc(s.connections.name));
      return { data: rows.map(({ connection, ...rest }) => ({ ...connection, ...rest })) };
    },
  );

  app.post(
    '/connections',
    {
      schema: {
        tags: ['Connections'],
        summary: 'Creates a draft connection',
        body: z.object({
          workspaceId: z.uuid(),
          name,
          providerType: z.enum(PROVIDER_TYPES),
          environment,
          config: connectionConfigSchema,
          credential: credentialSchema.nullable().default(null),
        }),
      },
    },
    async (request, reply) => {
      const user = requireUser(request);
      const { credential, ...values } = request.body;
      await requireWorkspace(db, user, values.workspaceId, 'admin');
      const problems = adapters[values.providerType].validateConnection(values.config);
      if (problems.length) throw new ApiError(422, 'INVALID_CONFIG', problems.join(' '));
      const row = await db.transaction(async (tx) => {
        const [created] = await tx.insert(s.connections).values(values).returning();
        if (!created) throw new Error('The connection could not be created.');
        if (credential) await tx.insert(s.credentials).values(sealCredential(created.id, credential));
        await audit(tx, user, {
          organizationId: user.organizationId,
          workspaceId: values.workspaceId,
          action: 'connection.created',
          targetType: 'connection',
          targetId: created.id,
          detail: { name: values.name, providerType: values.providerType, authenticated: credential !== null },
          requestId: request.id,
        });
        return created;
      });
      return reply.code(201).send({ data: row });
    },
  );

  app.patch(
    '/connections/:id',
    {
      schema: {
        tags: ['Connections'],
        summary: 'Updates a connection. Changing the address deletes the stored credential',
        params: idParams,
        body: z.object({
          name: name.optional(),
          config: connectionConfigSchema.optional(),
          disabled: z.boolean().optional(),
        }),
      },
    },
    async (request) => {
      const user = requireUser(request);
      const connection = await loadConnection(user, request.params.id, 'admin');
      const { disabled, config: nextConfig, name: nextName } = request.body;
      if (nextConfig) {
        const problems = adapters[connection.providerType].validateConnection(nextConfig);
        if (problems.length) throw new ApiError(422, 'INVALID_CONFIG', problems.join(' '));
      }
      const [row] = await db.transaction(async (tx) => {
        if (nextConfig) await tx.delete(s.credentials).where(eq(s.credentials.connectionId, connection.id));
        await audit(tx, user, {
          organizationId: user.organizationId,
          workspaceId: connection.workspaceId,
          action: disabled ? 'connection.disabled' : 'connection.updated',
          targetType: 'connection',
          targetId: connection.id,
          detail: { name: nextName, config: nextConfig, disabled },
          requestId: request.id,
        });
        return tx
          .update(s.connections)
          .set({
            ...(nextName ? { name: nextName } : {}),
            ...(nextConfig ? { config: nextConfig, status: 'draft' as const, statusDetail: null } : {}),
            ...(disabled === undefined
              ? {}
              : { status: disabled ? ('disabled' as const) : ('draft' as const), statusDetail: null }),
            updatedAt: new Date(),
          })
          .where(eq(s.connections.id, connection.id))
          .returning();
      });
      return { data: row };
    },
  );

  app.put(
    '/connections/:id/credential',
    {
      schema: {
        tags: ['Connections'],
        summary: 'Replaces or removes the credential. The stored value can never be read back',
        params: idParams,
        body: z.object({ credential: credentialSchema.nullable() }),
      },
    },
    async (request) => {
      const user = requireUser(request);
      const connection = await loadConnection(user, request.params.id, 'admin');
      const { credential } = request.body;
      if (credential) {
        const values = sealCredential(connection.id, credential);
        await db
          .insert(s.credentials)
          .values(values)
          .onConflictDoUpdate({ target: s.credentials.connectionId, set: values });
      } else await db.delete(s.credentials).where(eq(s.credentials.connectionId, connection.id));
      await audit(db, user, {
        organizationId: user.organizationId,
        workspaceId: connection.workspaceId,
        action: credential ? 'credential.rotated' : 'credential.removed',
        targetType: 'connection',
        targetId: connection.id,
        requestId: request.id,
      });
      return { data: { ok: true } };
    },
  );

  app.post(
    '/connections/:id/test',
    { schema: { tags: ['Connections'], summary: 'Runs a real health check', params: idParams } },
    async (request) => {
      const user = requireUser(request);
      const connection = await loadConnection(user, request.params.id, 'operator');
      if (connection.status === 'disabled')
        throw new ApiError(409, 'CONNECTION_DISABLED', 'A disabled connection cannot be tested.');
      const outcome = await checkConnection(context, connection);
      await audit(db, user, {
        organizationId: user.organizationId,
        workspaceId: connection.workspaceId,
        action: 'connection.tested',
        targetType: 'connection',
        targetId: connection.id,
        detail: { ok: outcome.ok },
        requestId: request.id,
      });
      return { data: outcome };
    },
  );

  app.post(
    '/connections/:id/discover',
    {
      schema: {
        tags: ['Connections'],
        summary: 'Discovers tools. New and changed tools arrive disabled',
        params: idParams,
      },
    },
    async (request) => {
      const user = requireUser(request);
      const connection = await loadConnection(user, request.params.id, 'admin');
      if (connection.status === 'disabled')
        throw new ApiError(409, 'CONNECTION_DISABLED', 'Tools cannot be discovered on a disabled connection.');
      const outcome = await runJob(config, await connectionJob(db, connection, 'discover'));
      if (!outcome.ok) throw new ApiError(502, outcome.error.code, outcome.error.message);
      const summary = await db.transaction((tx) => importTools(tx, connection, outcome.tools ?? []));
      await audit(db, user, {
        organizationId: user.organizationId,
        workspaceId: connection.workspaceId,
        action: 'connection.discovered',
        targetType: 'connection',
        targetId: connection.id,
        detail: summary,
        requestId: request.id,
      });
      return { data: summary };
    },
  );

  app.get(
    '/catalog/tools',
    {
      schema: {
        tags: ['Catalog'],
        summary: 'Lists tools. An agent key only sees the tools it was granted',
        querystring: z.object({
          workspaceId: z.uuid().optional(),
          search: z.string().trim().max(100).optional(),
          category: z.string().max(100).optional(),
          providerType: z.enum(PROVIDER_TYPES).optional(),
          risk: z.enum(RISKS).optional(),
          enabled: z.enum(['true', 'false']).optional(),
          connectionId: z.uuid().optional(),
        }),
      },
    },
    async (request) => {
      const q = request.query;
      const caller = request.caller;
      let workspaceId = q.workspaceId;
      if (caller?.kind === 'agent') workspaceId = caller.workspaceId;
      else {
        const user = requireUser(request);
        if (!workspaceId) throw new ApiError(400, 'VALIDATION_FAILED', 'workspaceId is required.');
        await requireWorkspace(db, user, workspaceId, 'viewer');
      }
      const like = q.search ? `%${q.search.replace(/[\\%_]/g, '\\$&')}%` : null;
      const rows = await db
        .select({
          tool: s.tools,
          connectionName: s.connections.name,
          connectionStatus: s.connections.status,
          providerType: s.connections.providerType,
          environment: s.connections.environment,
          simulated: s.providers.simulated,
          authType: s.credentials.type,
        })
        .from(s.tools)
        .innerJoin(s.connections, eq(s.connections.id, s.tools.connectionId))
        .innerJoin(s.providers, eq(s.providers.type, s.connections.providerType))
        .leftJoin(s.credentials, eq(s.credentials.connectionId, s.connections.id))
        .where(
          and(
            eq(s.tools.workspaceId, workspaceId),
            eq(s.tools.missing, false),
            caller?.kind === 'agent'
              ? inArray(
                  s.tools.id,
                  db
                    .select({ id: s.agentToolGrants.toolId })
                    .from(s.agentToolGrants)
                    .where(eq(s.agentToolGrants.agentId, caller.id)),
                )
              : undefined,
            like
              ? or(
                  ilike(s.tools.name, like),
                  ilike(s.tools.description, like),
                  ilike(s.connections.name, like),
                  sql`array_to_string(${s.tools.tags}, ' ') ilike ${like}`,
                )
              : undefined,
            q.category ? eq(s.tools.category, q.category) : undefined,
            q.providerType ? eq(s.connections.providerType, q.providerType) : undefined,
            q.risk ? eq(s.tools.risk, q.risk) : undefined,
            q.enabled ? eq(s.tools.enabled, q.enabled === 'true') : undefined,
            q.connectionId ? eq(s.tools.connectionId, q.connectionId) : undefined,
          ),
        )
        .orderBy(asc(s.tools.name))
        .limit(1000);
      return { data: rows.map(({ tool, ...rest }) => ({ ...tool, ...rest })) };
    },
  );

  app.get(
    '/catalog/tools/:id',
    { schema: { tags: ['Catalog'], summary: 'Tool detail, schemas and versions', params: idParams } },
    async (request) => {
      const [row] = await db
        .select({
          tool: s.tools,
          connection: s.connections,
          simulated: s.providers.simulated,
          authType: s.credentials.type,
        })
        .from(s.tools)
        .innerJoin(s.connections, eq(s.connections.id, s.tools.connectionId))
        .innerJoin(s.providers, eq(s.providers.type, s.connections.providerType))
        .leftJoin(s.credentials, eq(s.credentials.connectionId, s.connections.id))
        .where(eq(s.tools.id, request.params.id));
      if (!row) throw notFound('Tool');
      if (request.caller?.kind === 'agent') {
        const [grant] = await db
          .select()
          .from(s.agentToolGrants)
          .where(and(eq(s.agentToolGrants.agentId, request.caller.id), eq(s.agentToolGrants.toolId, row.tool.id)));
        if (!grant) throw notFound('Tool');
      } else await requireWorkspace(db, requireUser(request), row.tool.workspaceId, 'viewer');
      const versions = await db
        .select()
        .from(s.toolVersions)
        .where(eq(s.toolVersions.toolId, row.tool.id))
        .orderBy(desc(s.toolVersions.version));
      const current = versions[0];
      return {
        data: {
          ...row.tool,
          connectionName: row.connection.name,
          connectionStatus: row.connection.status,
          providerType: row.connection.providerType,
          environment: row.connection.environment,
          simulated: row.simulated,
          authType: row.authType,
          inputSchema: current?.inputSchema ?? {},
          outputSchema: current?.outputSchema ?? null,
          versions: versions.map((v) => ({
            version: v.version,
            discoveredAt: v.discoveredAt,
            adapterVersion: v.adapterVersion,
          })),
        },
      };
    },
  );

  app.patch(
    '/catalog/tools/:id',
    {
      schema: {
        tags: ['Catalog'],
        summary: 'Reviews a tool: enables it and sets its risk tier and idempotency',
        params: idParams,
        body: z.object({
          enabled: z.boolean().optional(),
          risk: z.enum(RISKS).optional(),
          idempotent: z.boolean().optional(),
        }),
      },
    },
    async (request) => {
      const user = requireUser(request);
      const [tool] = await db.select().from(s.tools).where(eq(s.tools.id, request.params.id));
      if (!tool) throw notFound('Tool');
      await requireWorkspace(db, user, tool.workspaceId, 'admin');
      if (request.body.enabled && tool.missing)
        throw new ApiError(409, 'TOOL_MISSING', 'The provider no longer offers this tool.');
      const [row] = await db
        .update(s.tools)
        .set({ ...request.body, ...(request.body.enabled ? { reviewedAt: new Date() } : {}), updatedAt: new Date() })
        .where(eq(s.tools.id, tool.id))
        .returning();
      await audit(db, user, {
        organizationId: user.organizationId,
        workspaceId: tool.workspaceId,
        action: 'tool.updated',
        targetType: 'tool',
        targetId: tool.id,
        detail: { name: tool.name, ...request.body },
        requestId: request.id,
      });
      return { data: row };
    },
  );

  app.get(
    '/agents',
    { schema: { tags: ['Agents'], summary: 'Lists agents', querystring: workspaceQuery } },
    async (request) => {
      await requireWorkspace(db, requireUser(request), request.query.workspaceId, 'viewer');
      const rows = await db
        .select({
          agent: s.agents,
          projectName: s.projects.name,
          grantCount: sql<number>`(select count(*)::int from ${s.agentToolGrants} where ${s.agentToolGrants.agentId} = ${s.agents.id})`,
          lastExecutionAt: sql<
            string | null
          >`(select max(${s.executions.createdAt}) from ${s.executions} where ${s.executions.agentId} = ${s.agents.id})`,
        })
        .from(s.agents)
        .leftJoin(s.projects, eq(s.projects.id, s.agents.projectId))
        .where(eq(s.agents.workspaceId, request.query.workspaceId))
        .orderBy(asc(s.agents.name));
      return { data: rows.map(({ agent, ...rest }) => ({ ...agent, ...rest })) };
    },
  );

  app.post(
    '/agents',
    {
      schema: {
        tags: ['Agents'],
        summary: 'Creates an agent',
        body: z.object({ workspaceId: z.uuid(), environment, ...agentFields }),
      },
    },
    async (request, reply) => {
      const user = requireUser(request);
      await requireWorkspace(db, user, request.body.workspaceId, 'admin');
      await assertProject(request.body.workspaceId, request.body.projectId);
      const [row] = await db
        .insert(s.agents)
        .values({ ...request.body, ownerId: user.id })
        .returning();
      await audit(db, user, {
        organizationId: user.organizationId,
        workspaceId: request.body.workspaceId,
        action: 'agent.created',
        targetType: 'agent',
        targetId: row?.id ?? null,
        detail: { name: request.body.name, environment: request.body.environment },
        requestId: request.id,
      });
      return reply.code(201).send({ data: row });
    },
  );

  app.get(
    '/agents/:id',
    { schema: { tags: ['Agents'], summary: 'An agent with its grants and keys', params: idParams } },
    async (request) => {
      const agent = await loadAgent(requireUser(request), request.params.id, 'viewer');
      const grants = await db
        .select({
          toolId: s.tools.id,
          name: s.tools.name,
          toolRisk: s.tools.risk,
          enabled: s.tools.enabled,
          grantedRisk: s.agentToolGrants.risk,
          requireApproval: s.agentToolGrants.requireApproval,
          connectionName: s.connections.name,
        })
        .from(s.agentToolGrants)
        .innerJoin(s.tools, eq(s.tools.id, s.agentToolGrants.toolId))
        .innerJoin(s.connections, eq(s.connections.id, s.tools.connectionId))
        .where(eq(s.agentToolGrants.agentId, agent.id))
        .orderBy(asc(s.tools.name));
      const keys = await db
        .select({
          id: s.apiKeys.id,
          name: s.apiKeys.name,
          prefix: s.apiKeys.prefix,
          expiresAt: s.apiKeys.expiresAt,
          revokedAt: s.apiKeys.revokedAt,
          lastUsedAt: s.apiKeys.lastUsedAt,
          createdAt: s.apiKeys.createdAt,
        })
        .from(s.apiKeys)
        .where(eq(s.apiKeys.agentId, agent.id))
        .orderBy(desc(s.apiKeys.createdAt));
      return { data: { ...agent, grants, keys } };
    },
  );

  app.patch(
    '/agents/:id',
    {
      schema: {
        tags: ['Agents'],
        summary: 'Updates or disables an agent',
        params: idParams,
        body: agentPatch,
      },
    },
    async (request) => {
      const user = requireUser(request);
      const agent = await loadAgent(user, request.params.id, 'admin');
      await assertProject(agent.workspaceId, request.body.projectId);
      const [row] = await db
        .update(s.agents)
        .set({ ...request.body, updatedAt: new Date() })
        .where(eq(s.agents.id, agent.id))
        .returning();
      await audit(db, user, {
        organizationId: user.organizationId,
        workspaceId: agent.workspaceId,
        action: 'agent.updated',
        targetType: 'agent',
        targetId: agent.id,
        detail: request.body,
        requestId: request.id,
      });
      return { data: row };
    },
  );

  app.put(
    '/agents/:id/tool-grants',
    {
      schema: {
        tags: ['Agents'],
        summary: 'Replaces all tool grants of an agent',
        params: idParams,
        body: z.object({
          grants: z.array(z.object({ toolId: z.uuid(), requireApproval: z.boolean().default(false) })).max(500),
        }),
      },
    },
    async (request) => {
      const user = requireUser(request);
      const agent = await loadAgent(user, request.params.id, 'admin');
      const wanted = new Map(request.body.grants.map((g) => [g.toolId, g.requireApproval]));
      const available = wanted.size
        ? await db
            .select({ id: s.tools.id, name: s.tools.name, risk: s.tools.risk, environment: s.connections.environment })
            .from(s.tools)
            .innerJoin(s.connections, eq(s.connections.id, s.tools.connectionId))
            .where(and(inArray(s.tools.id, [...wanted.keys()]), eq(s.tools.workspaceId, agent.workspaceId)))
        : [];
      if (available.length !== wanted.size) throw notFound('One of the selected tools was');
      if (available.some((tool) => tool.environment !== agent.environment))
        throw new ApiError(
          422,
          'ENVIRONMENT_MISMATCH',
          'One of the selected tools is not in the same environment as the agent.',
        );
      await db.transaction(async (tx) => {
        await tx.delete(s.agentToolGrants).where(eq(s.agentToolGrants.agentId, agent.id));
        if (available.length)
          await tx.insert(s.agentToolGrants).values(
            available.map((tool) => ({
              agentId: agent.id,
              toolId: tool.id,
              risk: tool.risk,
              requireApproval: wanted.get(tool.id) ?? false,
              grantedBy: user.id,
            })),
          );
        await audit(tx, user, {
          organizationId: user.organizationId,
          workspaceId: agent.workspaceId,
          action: 'agent.grants_changed',
          targetType: 'agent',
          targetId: agent.id,
          detail: { tools: available.map((t) => t.name) },
          requestId: request.id,
        });
      });
      return { data: { count: available.length } };
    },
  );

  app.post(
    '/agents/:id/api-keys',
    {
      schema: {
        tags: ['API keys'],
        summary: 'Creates an agent key. The key is only shown in this response',
        params: idParams,
        body: z.object({ name, expiresInDays: z.number().int().min(1).max(365).default(90) }),
      },
    },
    async (request, reply) => {
      const user = requireUser(request);
      const agent = await loadAgent(user, request.params.id, 'admin');
      const { key, prefix, keyHash } = createApiKey(config.API_KEY_PEPPER);
      const expiresAt = new Date(Date.now() + request.body.expiresInDays * 86_400_000);
      const [row] = await db
        .insert(s.apiKeys)
        .values({ agentId: agent.id, name: request.body.name, prefix, keyHash, expiresAt })
        .returning({ id: s.apiKeys.id });
      await audit(db, user, {
        organizationId: user.organizationId,
        workspaceId: agent.workspaceId,
        action: 'api_key.created',
        targetType: 'api_key',
        targetId: row?.id ?? null,
        detail: { agent: agent.name, prefix },
        requestId: request.id,
      });
      return reply
        .code(201)
        .header('cache-control', 'no-store')
        .send({ data: { id: row?.id, key, prefix, expiresAt } });
    },
  );

  app.get(
    '/api-keys',
    {
      schema: {
        tags: ['API keys'],
        summary: 'Lists the keys in a workspace',
        querystring: workspaceQuery,
      },
    },
    async (request) => {
      await requireWorkspace(db, requireUser(request), request.query.workspaceId, 'viewer');
      const data = await db
        .select({
          id: s.apiKeys.id,
          name: s.apiKeys.name,
          prefix: s.apiKeys.prefix,
          agentId: s.agents.id,
          agentName: s.agents.name,
          expiresAt: s.apiKeys.expiresAt,
          revokedAt: s.apiKeys.revokedAt,
          lastUsedAt: s.apiKeys.lastUsedAt,
        })
        .from(s.apiKeys)
        .innerJoin(s.agents, eq(s.agents.id, s.apiKeys.agentId))
        .where(eq(s.agents.workspaceId, request.query.workspaceId))
        .orderBy(desc(s.apiKeys.createdAt));
      return { data };
    },
  );

  app.delete(
    '/api-keys/:id',
    { schema: { tags: ['API keys'], summary: 'Revokes a key', params: idParams } },
    async (request) => {
      const user = requireUser(request);
      const [row] = await db
        .select({ key: s.apiKeys, workspaceId: s.agents.workspaceId })
        .from(s.apiKeys)
        .innerJoin(s.agents, eq(s.agents.id, s.apiKeys.agentId))
        .where(eq(s.apiKeys.id, request.params.id));
      if (!row) throw notFound('API key');
      await requireWorkspace(db, user, row.workspaceId, 'admin');
      if (!row.key.revokedAt)
        await db.update(s.apiKeys).set({ revokedAt: new Date() }).where(eq(s.apiKeys.id, row.key.id));
      await audit(db, user, {
        organizationId: user.organizationId,
        workspaceId: row.workspaceId,
        action: 'api_key.revoked',
        targetType: 'api_key',
        targetId: row.key.id,
        detail: { prefix: row.key.prefix },
        requestId: request.id,
      });
      return { data: { ok: true } };
    },
  );
}
