import { adapters, mockAdapter } from '@toolmesh/adapters';
import {
  hashPassword,
  PROVIDER_TYPES,
  seal,
  type DiscoveredTool,
  type GateResult,
  type ProviderType,
} from '@toolmesh/core';
import { eq } from 'drizzle-orm';
import { importTools } from './catalog.ts';
import type { Config } from './config.ts';
import type { Db } from './db.ts';
import * as s from './schema.ts';

const PROVIDER_NAMES: Record<ProviderType, string> = {
  mock: 'Yerel mock',
  mcp_http: 'MCP Streamable HTTP',
  openapi: 'REST / OpenAPI',
};

export async function syncProviders(db: Db) {
  for (const type of PROVIDER_TYPES) {
    const values = {
      type,
      name: PROVIDER_NAMES[type],
      simulated: type === 'mock',
      adapterVersion: adapters[type].version,
    };
    await db.insert(s.providers).values(values).onConflictDoUpdate({ target: s.providers.type, set: values });
  }
}

function sequence(seed: number) {
  let state = seed;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 2 ** 32;
  };
}

async function discoverMock(): Promise<DiscoveredTool[]> {
  const session = await mockAdapter.connect({
    config: {},
    credential: null,
    fetch: () => Promise.reject(new Error('Mock ağ kullanmaz.')),
    signal: new AbortController().signal,
    timeoutMs: 1000,
    attempt: 1,
  });
  return session.discoverTools();
}

export async function seed(db: Db, config: Config): Promise<string> {
  await syncProviders(db);
  const [existing] = await db.select().from(s.organizations).limit(1);
  if (existing) return 'Veritabanında kurum var; seed atlandı.';
  if (!config.SEED_ADMIN_PASSWORD)
    throw new Error('SEED_ADMIN_PASSWORD tanımlı değil. Önce "npm run setup" çalıştırın.');
  const passwordHash = await hashPassword(config.SEED_ADMIN_PASSWORD);

  await db.transaction(async (tx) => {
    const one = <T>(rows: T[]): T => {
      const row = rows[0];
      if (!row) throw new Error('Seed kaydı oluşturulamadı.');
      return row;
    };
    const org = one(await tx.insert(s.organizations).values({ name: 'Acme' }).returning());
    const owner = one(
      await tx
        .insert(s.users)
        .values({ username: 'admin@toolmesh.local', name: 'Demo Yönetici', passwordHash })
        .returning(),
    );
    const viewer = one(
      await tx
        .insert(s.users)
        .values({ username: 'viewer@toolmesh.local', name: 'Demo İzleyici', passwordHash })
        .returning(),
    );
    await tx.insert(s.memberships).values([
      { organizationId: org.id, userId: owner.id, role: 'owner' },
      { organizationId: org.id, userId: viewer.id, role: 'member' },
    ]);
    const workspace = one(
      await tx
        .insert(s.workspaces)
        .values({ organizationId: org.id, name: 'Acme Platform', retainPayloads: true })
        .returning(),
    );
    await tx.insert(s.workspaceMembers).values({ workspaceId: workspace.id, userId: viewer.id, role: 'viewer' });
    const project = one(
      await tx.insert(s.projects).values({ workspaceId: workspace.id, name: 'Destek otomasyonu' }).returning(),
    );
    const base = { workspaceId: workspace.id, environment: 'development' as const };

    const mock = one(
      await tx
        .insert(s.connections)
        .values({
          ...base,
          providerType: 'mock',
          name: 'Yerel mock',
          config: {},
          status: 'connected',
          lastCheckedAt: new Date(),
        })
        .returning(),
    );
    await importTools(tx, mock, await discoverMock());
    await tx.update(s.tools).set({ enabled: true, reviewedAt: new Date() }).where(eq(s.tools.connectionId, mock.id));

    if (config.DEMO_PROVIDER_URL) {
      const demo = config.DEMO_PROVIDER_URL.replace(/\/$/, '');
      const rest = one(
        await tx
          .insert(s.connections)
          .values([
            {
              ...base,
              providerType: 'openapi',
              name: 'Demo REST',
              config: { endpoint: `${demo}/rest`, specUrl: `${demo}/openapi.json` },
            },
            { ...base, providerType: 'mcp_http', name: 'Demo MCP', config: { endpoint: `${demo}/mcp` } },
          ])
          .returning(),
      );
      if (config.DEMO_PROVIDER_TOKEN)
        await tx.insert(s.credentials).values({
          connectionId: rest.id,
          type: 'bearer',
          sealed: seal(
            JSON.stringify({ type: 'bearer', token: config.DEMO_PROVIDER_TOKEN }),
            config.encryptionKey,
            rest.id,
          ),
        });
    }

    const agents = await tx
      .insert(s.agents)
      .values([
        {
          ...base,
          ownerId: owner.id,
          projectId: project.id,
          name: 'Destek asistanı',
          description: 'Destek kaydı açar ve kişi bilgisi arar.',
        },
        {
          ...base,
          ownerId: owner.id,
          name: 'Bilgi asistanı',
          description: 'Belgelerde arama yapar.',
          ratePerMinute: 120,
        },
      ])
      .returning();
    const [support, knowledge] = agents;
    if (!support || !knowledge) throw new Error('Seed agentları oluşturulamadı.');
    const toolRows = await tx
      .select({ tool: s.tools, versionId: s.toolVersions.id })
      .from(s.tools)
      .innerJoin(s.toolVersions, eq(s.toolVersions.toolId, s.tools.id));
    const byName = new Map(toolRows.map((row) => [row.tool.name, row]));
    const grants: [string, string[]][] = [
      [support.id, ['crm.lookup_contact', 'tickets.create', 'docs.search', 'records.delete']],
      [knowledge.id, ['docs.search', 'jobs.unstable']],
    ];
    await tx.insert(s.agentToolGrants).values(
      grants.flatMap(([agentId, names]) =>
        names.flatMap((toolName) => {
          const row = byName.get(toolName);
          return row ? [{ agentId, toolId: row.tool.id, risk: row.tool.risk, grantedBy: owner.id }] : [];
        }),
      ),
    );
    const policy = one(
      await tx
        .insert(s.policies)
        .values({
          workspaceId: workspace.id,
          name: 'Üretimde yazma koruması',
          description: 'Üretim ortamında yazma işlemleri onay ister, ayrıcalıklı işlemler kapalıdır.',
        })
        .returning(),
    );
    await tx.insert(s.policyRules).values([
      { policyId: policy.id, effect: 'require_approval', risk: 'write', environment: 'production' },
      { policyId: policy.id, effect: 'deny', risk: 'privileged', environment: 'production' },
    ]);

    const random = sequence(42);
    const passed: GateResult[] = (['caller', 'scope', 'agent', 'tool'] as const).map((gate) => ({
      gate,
      outcome: 'pass',
      detail: 'Geçti (demo).',
    }));
    const trace = (denied: boolean): GateResult[] =>
      denied
        ? [...passed, { gate: 'grant', outcome: 'stop', detail: 'Bu agent için bu araca verilmiş bir yetki yok.' }]
        : [
            ...passed,
            ...(['grant', 'deny_rules', 'limits', 'approval'] as const).map((gate): GateResult => ({
              gate,
              outcome: 'pass',
              detail: 'Geçti (demo).',
            })),
          ];
    const rows = [];
    for (let day = 13; day >= 0; day -= 1) {
      const count = 14 + Math.floor(random() * 22) + (13 - day);
      for (let index = 0; index < count; index += 1) {
        const agent = random() < 0.6 ? support : knowledge;
        const roll = random();
        const status = roll < 0.9 ? 'succeeded' : roll < 0.95 ? 'failed' : 'denied';
        const names =
          agent === support
            ? ['crm.lookup_contact', 'crm.lookup_contact', 'tickets.create', 'docs.search']
            : ['docs.search'];
        const row = byName.get(
          status === 'denied' ? 'access.rotate_key' : (names[Math.floor(random() * names.length)] ?? 'docs.search'),
        );
        if (!row) continue;
        const createdAt = new Date(Date.now() - day * 86_400_000 - (0.02 + random() * 0.95) * 86_400_000);
        const durationMs = status === 'denied' ? 0 : Math.round(40 + random() ** 3 * 900);
        rows.push({
          workspaceId: workspace.id,
          agentId: agent.id,
          toolId: row.tool.id,
          toolVersionId: row.versionId,
          connectionId: mock.id,
          environment: 'development' as const,
          risk: row.tool.risk,
          status: status as 'succeeded' | 'failed' | 'denied',
          traceId: `trace_demo_${rows.length}`,
          requestHash: 'demo',
          decision: {
            outcome: status === 'denied' ? 'deny' : 'allow',
            reasonCode: status === 'denied' ? 'NO_GRANT' : 'ALLOWED',
            explanation:
              status === 'denied' ? 'Bu agent için bu araca verilmiş bir yetki yok.' : 'Tüm kontroller geçti.',
            trace: trace(status === 'denied'),
          },
          errorCode: status === 'failed' ? 'PROVIDER_ERROR' : status === 'denied' ? 'NO_GRANT' : null,
          errorMessage:
            status === 'failed'
              ? 'Demo hata kaydı.'
              : status === 'denied'
                ? 'Bu agent için bu araca verilmiş bir yetki yok.'
                : null,
          attemptCount: status === 'denied' ? 0 : 1,
          durationMs,
          isDemo: true,
          createdAt,
          startedAt: createdAt,
          finishedAt: new Date(createdAt.getTime() + durationMs),
        });
      }
    }
    await tx.insert(s.executions).values(rows);
    await tx.insert(s.auditEvents).values({
      organizationId: org.id,
      workspaceId: workspace.id,
      actorType: 'system',
      actorName: 'Sistem',
      action: 'system.seeded',
      targetType: 'workspace',
      targetId: workspace.id,
    });
  });
  return 'Demo verisi oluşturuldu. Kullanıcı: admin@toolmesh.local (parola .env içindeki SEED_ADMIN_PASSWORD).';
}
