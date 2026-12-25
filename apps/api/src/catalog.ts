import { adapters } from '@toolmesh/adapters';
import {
  canonicalJson,
  sanitizeSchema,
  sha256,
  type DiscoveredTool,
  type JsonObject,
  type WorkerJob,
} from '@toolmesh/core';
import { and, eq, inArray, notInArray } from 'drizzle-orm';
import type { InferSelectModel } from 'drizzle-orm';
import type { AppContext } from './context.ts';
import type { Db, Tx } from './db.ts';
import * as s from './schema.ts';
import { runJob } from './worker-client.ts';

export type ConnectionRow = InferSelectModel<typeof s.connections>;

export async function connectionJob(
  db: Db,
  connection: ConnectionRow,
  op: WorkerJob['op'],
  rest: Partial<WorkerJob> = {},
): Promise<WorkerJob> {
  const [credential] = await db.select().from(s.credentials).where(eq(s.credentials.connectionId, connection.id));
  return {
    op,
    connection: {
      id: connection.id,
      type: connection.providerType,
      config: connection.config,
      sealedCredential: credential?.sealed ?? null,
    },
    timeoutMs: 20_000,
    redactKeys: [],
    traceId: `trace_${crypto.randomUUID()}`,
    attempt: 1,
    ...rest,
  };
}

export async function checkConnection(context: AppContext, connection: ConnectionRow) {
  const result = await runJob(context.config, await connectionJob(context.db, connection, 'health'));
  const detail = result.ok ? null : result.error.message;
  if (!result.ok && result.error.code === 'WORKER_UNAVAILABLE')
    return { ok: false, detail, info: null, status: connection.status };
  const wasUsable = connection.status === 'connected' || connection.status === 'degraded';
  const status = result.ok ? ('connected' as const) : wasUsable ? ('degraded' as const) : ('failed' as const);
  await context.db
    .update(s.connections)
    .set({ status, statusDetail: detail, lastCheckedAt: new Date() })
    .where(and(eq(s.connections.id, connection.id), eq(s.connections.status, connection.status)));
  return { ok: result.ok, detail, info: result.ok ? (result.info ?? null) : null, status };
}

export async function importTools(db: Db | Tx, connection: ConnectionRow, discovered: DiscoveredTool[]) {
  const summary = { added: 0, changed: 0, unchanged: 0, missing: 0, rejected: [] as string[] };
  const seen: string[] = [];
  const existing = new Map(
    (await db.select().from(s.tools).where(eq(s.tools.connectionId, connection.id))).map((t) => [t.key, t]),
  );
  for (const tool of discovered) {
    let inputSchema: JsonObject;
    let outputSchema: JsonObject | null;
    try {
      inputSchema = sanitizeSchema(tool.inputSchema);
      outputSchema = tool.outputSchema ? sanitizeSchema(tool.outputSchema) : null;
    } catch {
      summary.rejected.push(tool.name);
      continue;
    }
    if (seen.includes(tool.key)) continue;
    seen.push(tool.key);
    const schemaHash = sha256(
      canonicalJson({ inputSchema, outputSchema, providerSchema: tool.providerSchema, description: tool.description }),
    );
    const version = {
      schemaHash,
      inputSchema,
      outputSchema,
      providerSchema: tool.providerSchema,
      adapterVersion: adapters[connection.providerType].version,
    };
    const current = existing.get(tool.key);
    if (!current) {
      const [row] = await db
        .insert(s.tools)
        .values({
          workspaceId: connection.workspaceId,
          connectionId: connection.id,
          key: tool.key,
          name: tool.name,
          description: tool.description,
          category: tool.category,
          tags: tool.tags,
          risk: tool.suggestedRisk,
          idempotent: tool.idempotent,
        })
        .returning({ id: s.tools.id });
      if (row) await db.insert(s.toolVersions).values({ toolId: row.id, version: 1, ...version });
      summary.added += 1;
      continue;
    }
    const [latest] = await db
      .select({ hash: s.toolVersions.schemaHash })
      .from(s.toolVersions)
      .where(and(eq(s.toolVersions.toolId, current.id), eq(s.toolVersions.version, current.version)));
    if (latest?.hash === schemaHash) {
      if (current.missing) await db.update(s.tools).set({ missing: false }).where(eq(s.tools.id, current.id));
      summary.unchanged += 1;
      continue;
    }
    await db.insert(s.toolVersions).values({ toolId: current.id, version: current.version + 1, ...version });
    await db
      .update(s.tools)
      .set({
        name: tool.name,
        description: tool.description,
        category: tool.category,
        tags: tool.tags,
        version: current.version + 1,
        enabled: false,
        reviewedAt: null,
        missing: false,
      })
      .where(eq(s.tools.id, current.id));
    summary.changed += 1;
  }
  const gone = await db
    .update(s.tools)
    .set({ missing: true, enabled: false })
    .where(
      and(
        eq(s.tools.connectionId, connection.id),
        eq(s.tools.missing, false),
        seen.length ? notInArray(s.tools.key, seen) : undefined,
      ),
    )
    .returning({ id: s.tools.id });
  summary.missing = gone.length;
  await db.update(s.connections).set({ lastDiscoveredAt: new Date() }).where(eq(s.connections.id, connection.id));
  return summary;
}

export async function checkAllConnections(context: AppContext) {
  const rows = await context.db
    .select()
    .from(s.connections)
    .where(inArray(s.connections.status, ['connected', 'degraded']));
  for (const row of rows) await checkConnection(context, row);
}
