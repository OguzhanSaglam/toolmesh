import { z } from 'zod';

export const RISKS = ['read', 'write', 'destructive', 'privileged'] as const;
export const ENVIRONMENTS = ['development', 'staging', 'production'] as const;
export const PROVIDER_TYPES = ['mock', 'mcp_http', 'openapi'] as const;
export const EXECUTION_STATUSES = [
  'queued',
  'validating',
  'awaiting_approval',
  'running',
  'succeeded',
  'failed',
  'timed_out',
  'cancelled',
  'denied',
] as const;
export const CONNECTION_STATUSES = ['draft', 'testing', 'connected', 'degraded', 'failed', 'disabled'] as const;
export const WEBHOOK_EVENTS = ['execution.finished', 'approval.requested'] as const;

export type Risk = (typeof RISKS)[number];
export type Environment = (typeof ENVIRONMENTS)[number];
export type ProviderType = (typeof PROVIDER_TYPES)[number];
export type ExecutionStatus = (typeof EXECUTION_STATUSES)[number];
export type ConnectionStatus = (typeof CONNECTION_STATUSES)[number];
export type JsonObject = Record<string, unknown>;

export const credentialSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('bearer'), token: z.string().min(1).max(8192) }),
  z.object({
    type: z.literal('header'),
    name: z
      .string()
      .regex(/^[A-Za-z0-9-]{1,64}$/)
      .refine((n) => !['host', 'content-length', 'connection', 'transfer-encoding'].includes(n.toLowerCase())),
    value: z.string().min(1).max(8192),
  }),
  z.object({ type: z.literal('basic'), username: z.string().min(1).max(256), password: z.string().min(1).max(1024) }),
]);
export type Credential = z.infer<typeof credentialSchema>;

export const connectionConfigSchema = z.object({
  endpoint: z.url({ protocol: /^https?$/ }).optional(),
  specUrl: z.url({ protocol: /^https?$/ }).optional(),
});
export type ConnectionConfig = z.infer<typeof connectionConfigSchema>;

export interface DiscoveredTool {
  key: string;
  name: string;
  description: string;
  category: string;
  tags: string[];
  suggestedRisk: Risk;
  idempotent: boolean;
  inputSchema: JsonObject;
  outputSchema: JsonObject | null;
  providerSchema: JsonObject;
}

export const workerJobSchema = z.object({
  op: z.enum(['health', 'discover', 'invoke']),
  connection: z.object({
    id: z.uuid(),
    type: z.enum(PROVIDER_TYPES),
    config: connectionConfigSchema,
    sealedCredential: z.string().nullable(),
  }),
  tool: z.object({ key: z.string(), providerSchema: z.record(z.string(), z.unknown()) }).optional(),
  input: z.record(z.string(), z.unknown()).optional(),
  timeoutMs: z.number().int().min(100).max(120_000),
  redactKeys: z.array(z.string()).default([]),
  traceId: z.string(),
  attempt: z.number().int().default(1),
});
export type WorkerJob = z.infer<typeof workerJobSchema>;

export interface WorkerError {
  code: string;
  message: string;
  retryable: boolean;
}
export type WorkerResult =
  | { ok: true; durationMs: number; result?: unknown; tools?: DiscoveredTool[]; info?: JsonObject }
  | { ok: false; durationMs: number; error: WorkerError };
