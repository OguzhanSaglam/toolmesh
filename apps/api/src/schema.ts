import {
  CONNECTION_STATUSES,
  ENVIRONMENTS,
  EXECUTION_STATUSES,
  PROVIDER_TYPES,
  RISKS,
  WEBHOOK_EVENTS,
  type ConnectionConfig,
  type GateResult,
  type JsonObject,
} from '@toolmesh/core';
import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

export const riskEnum = pgEnum('risk', RISKS);
export const environmentEnum = pgEnum('environment', ENVIRONMENTS);
export const providerEnum = pgEnum('provider_type', PROVIDER_TYPES);
export const executionStatusEnum = pgEnum('execution_status', EXECUTION_STATUSES);
export const connectionStatusEnum = pgEnum('connection_status', CONNECTION_STATUSES);
export const orgRoleEnum = pgEnum('org_role', ['owner', 'admin', 'member']);
export const workspaceRoleEnum = pgEnum('workspace_role', ['admin', 'operator', 'viewer']);
export const authSourceEnum = pgEnum('auth_source', ['local', 'ldap']);
export const ruleEffectEnum = pgEnum('rule_effect', ['allow', 'deny', 'require_approval', 'limit']);
export const approvalStatusEnum = pgEnum('approval_status', ['pending', 'approved', 'rejected', 'expired']);
export const webhookEventEnum = pgEnum('webhook_event', WEBHOOK_EVENTS);

const id = () => uuid('id').primaryKey().defaultRandom();
const at = (name: string) => timestamp(name, { withTimezone: true, mode: 'date' });
const createdAt = () => at('created_at').notNull().defaultNow();
const updatedAt = () =>
  at('updated_at')
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date());

export const organizations = pgTable('organizations', {
  id: id(),
  name: text('name').notNull(),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export const users = pgTable(
  'users',
  {
    id: id(),
    username: text('username').notNull(),
    name: text('name').notNull(),
    authSource: authSourceEnum('auth_source').notNull().default('local'),
    passwordHash: text('password_hash'),
    active: boolean('active').notNull().default(true),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex('users_username_key').on(sql`lower(${t.username})`)],
);

export const memberships = pgTable(
  'memberships',
  {
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    role: orgRoleEnum('role').notNull(),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.organizationId, t.userId] }), uniqueIndex('memberships_user_key').on(t.userId)],
);

export const sessions = pgTable(
  'sessions',
  {
    id: id(),
    tokenHash: text('token_hash').notNull().unique(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    expiresAt: at('expires_at').notNull(),
    createdAt: createdAt(),
  },
  (t) => [index('sessions_user_idx').on(t.userId)],
);

export const workspaces = pgTable(
  'workspaces',
  {
    id: id(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'restrict' }),
    name: text('name').notNull(),
    retainPayloads: boolean('retain_payloads').notNull().default(false),
    redactKeys: text('redact_keys').array().notNull().default([]),
    archivedAt: at('archived_at'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex('workspaces_name_key').on(t.organizationId, t.name)],
);

const workspaceId = () =>
  uuid('workspace_id')
    .notNull()
    .references(() => workspaces.id, { onDelete: 'restrict' });

export const workspaceMembers = pgTable(
  'workspace_members',
  {
    workspaceId: workspaceId(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    role: workspaceRoleEnum('role').notNull(),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.workspaceId, t.userId] })],
);

export const projects = pgTable(
  'projects',
  {
    id: id(),
    workspaceId: workspaceId(),
    name: text('name').notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex('projects_name_key').on(t.workspaceId, t.name)],
);

export const providers = pgTable('providers', {
  type: providerEnum('type').primaryKey(),
  name: text('name').notNull(),
  simulated: boolean('simulated').notNull().default(false),
  adapterVersion: text('adapter_version').notNull(),
});

export const connections = pgTable(
  'connections',
  {
    id: id(),
    workspaceId: workspaceId(),
    providerType: providerEnum('provider_type')
      .notNull()
      .references(() => providers.type),
    name: text('name').notNull(),
    environment: environmentEnum('environment').notNull(),
    config: jsonb('config').$type<ConnectionConfig>().notNull(),
    status: connectionStatusEnum('status').notNull().default('draft'),
    statusDetail: text('status_detail'),
    lastCheckedAt: at('last_checked_at'),
    lastDiscoveredAt: at('last_discovered_at'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex('connections_name_key').on(t.workspaceId, t.environment, t.name),
    index('connections_status_idx').on(t.id, t.status),
  ],
);

export const credentials = pgTable('credentials', {
  connectionId: uuid('connection_id')
    .primaryKey()
    .references(() => connections.id, { onDelete: 'cascade' }),
  type: text('type').notNull(),
  sealed: text('sealed').notNull(),
  rotatedAt: at('rotated_at').notNull().defaultNow(),
  createdAt: createdAt(),
});

export const tools = pgTable(
  'tools',
  {
    id: id(),
    workspaceId: workspaceId(),
    connectionId: uuid('connection_id')
      .notNull()
      .references(() => connections.id, { onDelete: 'restrict' }),
    key: text('key').notNull(),
    name: text('name').notNull(),
    description: text('description').notNull(),
    category: text('category').notNull(),
    tags: text('tags').array().notNull().default([]),
    risk: riskEnum('risk').notNull(),
    idempotent: boolean('idempotent').notNull().default(false),
    enabled: boolean('enabled').notNull().default(false),
    missing: boolean('missing').notNull().default(false),
    version: integer('version').notNull().default(1),
    reviewedAt: at('reviewed_at'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex('tools_key_key').on(t.connectionId, t.key),
    index('tools_workspace_idx').on(t.workspaceId, t.name),
  ],
);

export const toolVersions = pgTable(
  'tool_versions',
  {
    id: id(),
    toolId: uuid('tool_id')
      .notNull()
      .references(() => tools.id, { onDelete: 'restrict' }),
    version: integer('version').notNull(),
    schemaHash: text('schema_hash').notNull(),
    inputSchema: jsonb('input_schema').$type<JsonObject>().notNull(),
    outputSchema: jsonb('output_schema').$type<JsonObject>(),
    providerSchema: jsonb('provider_schema').$type<JsonObject>().notNull(),
    adapterVersion: text('adapter_version').notNull(),
    discoveredAt: at('discovered_at').notNull().defaultNow(),
  },
  (t) => [uniqueIndex('tool_versions_version_key').on(t.toolId, t.version)],
);

export const agents = pgTable(
  'agents',
  {
    id: id(),
    workspaceId: workspaceId(),
    projectId: uuid('project_id').references(() => projects.id, { onDelete: 'set null' }),
    ownerId: uuid('owner_id').references(() => users.id, { onDelete: 'set null' }),
    name: text('name').notNull(),
    description: text('description').notNull().default(''),
    environment: environmentEnum('environment').notNull(),
    active: boolean('active').notNull().default(true),
    ratePerMinute: integer('rate_per_minute').notNull().default(60),
    maxConcurrent: integer('max_concurrent').notNull().default(5),
    timeoutMs: integer('timeout_ms').notNull().default(15000),
    maxPayloadBytes: integer('max_payload_bytes').notNull().default(65536),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex('agents_name_key').on(t.workspaceId, t.name),
    check(
      'agents_limits',
      sql`${t.ratePerMinute} > 0 and ${t.maxConcurrent} > 0 and ${t.timeoutMs} between 100 and 60000`,
    ),
  ],
);

const agentId = () =>
  uuid('agent_id')
    .notNull()
    .references(() => agents.id, { onDelete: 'restrict' });

export const agentToolGrants = pgTable(
  'agent_tool_grants',
  {
    agentId: agentId(),
    toolId: uuid('tool_id')
      .notNull()
      .references(() => tools.id, { onDelete: 'cascade' }),
    risk: riskEnum('risk').notNull(),
    requireApproval: boolean('require_approval').notNull().default(false),
    grantedBy: uuid('granted_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.agentId, t.toolId] })],
);

export const apiKeys = pgTable(
  'api_keys',
  {
    id: id(),
    agentId: agentId(),
    name: text('name').notNull(),
    prefix: text('prefix').notNull().unique(),
    keyHash: text('key_hash').notNull(),
    scopes: text('scopes').array().notNull().default(['tools:invoke']),
    expiresAt: at('expires_at').notNull(),
    revokedAt: at('revoked_at'),
    lastUsedAt: at('last_used_at'),
    createdAt: createdAt(),
  },
  (t) => [index('api_keys_agent_idx').on(t.agentId)],
);

export const policies = pgTable(
  'policies',
  {
    id: id(),
    workspaceId: workspaceId(),
    name: text('name').notNull(),
    description: text('description').notNull().default(''),
    enabled: boolean('enabled').notNull().default(true),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex('policies_name_key').on(t.workspaceId, t.name)],
);

export const policyRules = pgTable(
  'policy_rules',
  {
    id: id(),
    policyId: uuid('policy_id')
      .notNull()
      .references(() => policies.id, { onDelete: 'cascade' }),
    effect: ruleEffectEnum('effect').notNull(),
    agentId: uuid('agent_id').references(() => agents.id, { onDelete: 'cascade' }),
    toolPattern: text('tool_pattern'),
    risk: riskEnum('risk'),
    environment: environmentEnum('environment'),
    ratePerMinute: integer('rate_per_minute'),
    timeoutMs: integer('timeout_ms'),
    maxPayloadBytes: integer('max_payload_bytes'),
    createdAt: createdAt(),
  },
  (t) => [
    index('policy_rules_policy_idx').on(t.policyId),
    check(
      'policy_rules_allow_scope',
      sql`${t.effect} <> 'allow' or ${t.agentId} is not null or ${t.toolPattern} is not null`,
    ),
  ],
);

export const executions = pgTable(
  'executions',
  {
    id: id(),
    workspaceId: workspaceId(),
    agentId: agentId(),
    toolId: uuid('tool_id')
      .notNull()
      .references(() => tools.id, { onDelete: 'restrict' }),
    toolVersionId: uuid('tool_version_id')
      .notNull()
      .references(() => toolVersions.id, { onDelete: 'restrict' }),
    connectionId: uuid('connection_id')
      .notNull()
      .references(() => connections.id, { onDelete: 'restrict' }),
    requestedBy: uuid('requested_by').references(() => users.id, { onDelete: 'set null' }),
    replayOf: uuid('replay_of'),
    environment: environmentEnum('environment').notNull(),
    risk: riskEnum('risk').notNull(),
    status: executionStatusEnum('status').notNull(),
    traceId: text('trace_id').notNull(),
    idempotencyKey: text('idempotency_key'),
    requestHash: text('request_hash').notNull(),
    decision: jsonb('decision').$type<{
      outcome: string;
      reasonCode: string;
      explanation: string;
      trace: GateResult[];
    }>(),
    input: jsonb('input').$type<JsonObject>(),
    inputRedacted: boolean('input_redacted').notNull().default(false),
    result: jsonb('result').$type<unknown>(),
    requestBytes: integer('request_bytes').notNull().default(0),
    responseBytes: integer('response_bytes'),
    errorCode: text('error_code'),
    errorMessage: text('error_message'),
    attemptCount: integer('attempt_count').notNull().default(0),
    durationMs: integer('duration_ms'),
    isDemo: boolean('is_demo').notNull().default(false),
    startedAt: at('started_at'),
    finishedAt: at('finished_at'),
    createdAt: createdAt(),
  },
  (t) => [
    index('executions_workspace_created_idx').on(t.workspaceId, t.createdAt, t.id),
    index('executions_workspace_status_idx').on(t.workspaceId, t.status, t.createdAt),
    index('executions_agent_idx').on(t.agentId, t.createdAt),
    index('executions_tool_idx').on(t.toolId, t.createdAt),
    uniqueIndex('executions_idempotency_key').on(t.agentId, t.idempotencyKey),
  ],
);

export const executionAttempts = pgTable(
  'execution_attempts',
  {
    id: id(),
    executionId: uuid('execution_id')
      .notNull()
      .references(() => executions.id, { onDelete: 'cascade' }),
    number: integer('number').notNull(),
    ok: boolean('ok').notNull(),
    durationMs: integer('duration_ms').notNull(),
    errorCode: text('error_code'),
    errorMessage: text('error_message'),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('execution_attempts_number_key').on(t.executionId, t.number)],
);

export const approvalRequests = pgTable(
  'approval_requests',
  {
    id: id(),
    workspaceId: workspaceId(),
    executionId: uuid('execution_id')
      .notNull()
      .unique()
      .references(() => executions.id, { onDelete: 'cascade' }),
    status: approvalStatusEnum('status').notNull().default('pending'),
    requestHash: text('request_hash').notNull(),
    inputPreview: jsonb('input_preview').$type<JsonObject>().notNull(),
    sealedInput: text('sealed_input'),
    reason: text('reason').notNull(),
    decidedBy: uuid('decided_by').references(() => users.id, { onDelete: 'set null' }),
    decisionNote: text('decision_note'),
    decidedAt: at('decided_at'),
    expiresAt: at('expires_at').notNull(),
    createdAt: createdAt(),
  },
  (t) => [index('approvals_workspace_idx').on(t.workspaceId, t.status, t.createdAt)],
);

export const auditEvents = pgTable(
  'audit_events',
  {
    id: id(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'restrict' }),
    workspaceId: uuid('workspace_id').references(() => workspaces.id, { onDelete: 'restrict' }),
    actorType: text('actor_type').notNull(),
    actorId: uuid('actor_id'),
    actorName: text('actor_name').notNull(),
    action: text('action').notNull(),
    targetType: text('target_type').notNull(),
    targetId: text('target_id'),
    detail: jsonb('detail').$type<JsonObject>().notNull().default({}),
    requestId: text('request_id'),
    createdAt: createdAt(),
  },
  (t) => [
    index('audit_org_created_idx').on(t.organizationId, t.createdAt, t.id),
    index('audit_workspace_created_idx').on(t.workspaceId, t.createdAt, t.id),
  ],
);

export const webhooks = pgTable('webhooks', {
  id: id(),
  workspaceId: workspaceId(),
  url: text('url').notNull(),
  events: webhookEventEnum('events').array().notNull(),
  sealedSecret: text('sealed_secret').notNull(),
  active: boolean('active').notNull().default(true),
  lastStatus: text('last_status'),
  lastDeliveredAt: at('last_delivered_at'),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});
