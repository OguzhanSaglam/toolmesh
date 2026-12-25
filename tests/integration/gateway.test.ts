import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sweep } from '../../apps/api/src/invoke.ts';
import * as s from '../../apps/api/src/schema.ts';
import { DEMO_TOKEN, startStack, type Stack } from './harness.ts';

let stack: Stack;
let admin: Awaited<ReturnType<Stack['login']>>;
let viewer: Awaited<ReturnType<Stack['login']>>;
let workspaceId: string;
let agentId: string;
let key: string;
const tools = new Map<string, string>();

const id = (name: string) => tools.get(name) ?? '';
const invoke = (tool: string, input: object, extra: object = {}, apiKey = key) =>
  stack.call('POST', `/tools/${id(tool)}/invoke`, { input, ...extra }, { authorization: `Bearer ${apiKey}` });
const grant = (names: string[], agent = agentId) =>
  admin.as('PUT', `/agents/${agent}/tool-grants`, { grants: names.map((n) => ({ toolId: id(n) })) });
const refreshTools = async () => {
  const { body } = await admin.as('GET', `/catalog/tools?workspaceId=${workspaceId}`);
  for (const tool of body.data) tools.set(tool.name, tool.id);
};

beforeAll(async () => {
  stack = await startStack();
  admin = await stack.login('admin@toolmesh.local');
  viewer = await stack.login('viewer@toolmesh.local');
  workspaceId = (await admin.as('GET', '/workspaces')).body.data[0].id;
  await refreshTools();
  const agent = await admin.as('POST', '/agents', { workspaceId, name: 'Test agent', environment: 'development' });
  agentId = agent.body.data.id;
  key = (await admin.as('POST', `/agents/${agentId}/api-keys`, { name: 'Test' })).body.data.key;
});
afterAll(() => stack?.stop());

describe('identity and scope', () => {
  it('rejects requests without identity, CSRF header or a valid key', async () => {
    expect((await stack.call('GET', '/workspaces')).status).toBe(401);
    expect((await stack.call('POST', '/workspaces', { name: 'xx' }, { cookie: admin.cookie })).body.error.code).toBe(
      'CSRF_REJECTED',
    );
    expect((await stack.call('GET', '/me', undefined, { authorization: 'Bearer nope' })).status).toBe(401);
    expect((await stack.login('admin@toolmesh.local', 'wrong')).response.status).toBe(401);
  });
  it('a viewer cannot change anything', async () => {
    expect((await viewer.as('GET', `/agents?workspaceId=${workspaceId}`)).status).toBe(200);
    expect(
      (await viewer.as('POST', '/agents', { workspaceId, name: 'X agent', environment: 'development' })).status,
    ).toBe(403);
    expect((await viewer.as('GET', '/users')).status).toBe(403);
    expect((await viewer.as('GET', `/audit-events?workspaceId=${workspaceId}`)).status).toBe(403);
  });
  it('hides other workspaces and does not run their tools', async () => {
    const other = (await admin.as('POST', '/workspaces', { name: 'Hidden workspace' })).body.data.id;
    expect((await viewer.as('GET', `/connections?workspaceId=${other}`)).status).toBe(404);
    expect((await viewer.as('GET', '/workspaces')).body.data).toHaveLength(1);
    const agent = (await admin.as('POST', '/agents', { workspaceId: other, name: 'Other', environment: 'development' }))
      .body.data.id;
    expect((await viewer.as('GET', `/agents/${agent}`)).status).toBe(404);
    const otherKey = (await admin.as('POST', `/agents/${agent}/api-keys`, { name: 'Other' })).body.data.key;
    expect((await invoke('docs.search', { query: 'x' }, {}, otherKey)).status).toBe(404);
    expect((await grant(['docs.search'], agent)).status).toBe(404);
  });
});

describe('invocation flow', () => {
  it('denies and records a call without a grant', async () => {
    const denied = await invoke('docs.search', { query: 'install' });
    expect(denied.status).toBe(403);
    expect(denied.body.error).toMatchObject({ code: 'POLICY_DENIED', details: { reasonCode: 'NO_GRANT' } });
    const execution = await admin.as('GET', `/executions/${denied.body.error.details.executionId}`);
    expect(execution.body.data.status).toBe('denied');
    const events = await admin.as('GET', `/audit-events?workspaceId=${workspaceId}&action=execution.denied`);
    expect(
      events.body.data.some((e: { targetId: string }) => e.targetId === denied.body.error.details.executionId),
    ).toBe(true);
  });
  it('runs a permitted call and redacts secret fields', async () => {
    await grant([
      'docs.search',
      'crm.lookup_contact',
      'jobs.unstable',
      'jobs.wait',
      'records.delete',
      'tickets.create',
    ]);
    const response = await invoke('crm.lookup_contact', { email: 'alice@example.com' });
    expect(response.body).toMatchObject({ status: 'succeeded', approvalRequired: false });
    expect(response.raw).toContain('Alice');
    expect(response.raw).not.toContain('demo-token-must-be-hidden');
    const detail = await admin.as('GET', `/executions/${response.body.executionId}`);
    expect(detail.raw).not.toContain('demo-token-must-be-hidden');
    expect(detail.body.data.attempts).toHaveLength(1);
  });
  it('rejects input that does not match the schema', async () => {
    const response = await invoke('docs.search', { q: 1 });
    expect(response.status).toBe(422);
    expect(response.body.error.details.issues.length).toBeGreaterThan(0);
  });
  it('retries an idempotent tool and records the attempts', async () => {
    const response = await invoke('jobs.unstable', { failures: 1 });
    expect(response.body.result).toMatchObject({ attempt: 2, recovered: true });
    const detail = await admin.as('GET', `/executions/${response.body.executionId}`);
    expect(detail.body.data.attempts.map((a: { ok: boolean }) => a.ok)).toEqual([false, true]);
  });
  it('applies the timeout', async () => {
    await admin.as('PATCH', `/agents/${agentId}`, { timeoutMs: 150 });
    const response = await invoke('jobs.wait', { milliseconds: 5000 });
    expect(response.body.status).toBe('timed_out');
    await admin.as('PATCH', `/agents/${agentId}`, { timeoutMs: 15000 });
  });
  it('an idempotency key returns the same record and rejects a different request', async () => {
    const send = (title: string) => invoke('tickets.create', { title }, { idempotencyKey: 'key-0001' });
    const [a, b] = await Promise.all([send('Printer'), send('Printer')]);
    expect(a.body.executionId).toBe(b.body.executionId);
    expect((await send('Other')).status).toBe(409);
  });
  it('does not exceed the rate limit with concurrent requests', async () => {
    const agent = (
      await admin.as('POST', '/agents', {
        workspaceId,
        name: 'Rate',
        environment: 'development',
        ratePerMinute: 3,
        maxConcurrent: 50,
      })
    ).body.data.id;
    await grant(['docs.search'], agent);
    const limitedKey = (await admin.as('POST', `/agents/${agent}/api-keys`, { name: 'Rate' })).body.data.key;
    const results = await Promise.all(
      Array.from({ length: 10 }, () => invoke('docs.search', { query: 'a' }, {}, limitedKey)),
    );
    expect(results.filter((r) => r.status === 200)).toHaveLength(3);
    expect(results.filter((r) => r.status === 429)).toHaveLength(7);
  });
  it('rejects a revoked key and another agent', async () => {
    const created = (await admin.as('POST', `/agents/${agentId}/api-keys`, { name: 'Temporary' })).body.data;
    expect((await invoke('docs.search', { query: 'a' }, { agentId: crypto.randomUUID() })).body.error.code).toBe(
      'AGENT_MISMATCH',
    );
    await admin.as('DELETE', `/api-keys/${created.id}`);
    expect((await invoke('docs.search', { query: 'a' }, {}, created.key)).status).toBe(401);
    expect((await admin.as('GET', `/agents/${agentId}`)).raw).not.toContain(created.key);
  });
  it('replays only safe executions', async () => {
    const read = await invoke('docs.search', { query: 'install' });
    expect((await admin.as('POST', `/executions/${read.body.executionId}/replay`)).body.status).toBe('succeeded');
    const write = await invoke('tickets.create', { title: 'Screen' });
    expect((await admin.as('POST', `/executions/${write.body.executionId}/replay`)).status).toBe(409);
    expect((await viewer.as('POST', `/executions/${read.body.executionId}/replay`)).status).toBe(403);
  });
});

describe('approval', () => {
  const request = async (recordId: string) => {
    const response = await invoke('records.delete', { recordId });
    expect(response.status).toBe(202);
    expect(response.body.result).toBeNull();
    return response.body as { executionId: string; approvalId: string };
  };
  it('does not run before approval and runs once after it', async () => {
    const pending = await request('r-1');
    expect((await viewer.as('POST', `/approvals/${pending.approvalId}/decision`, { decision: 'approve' })).status).toBe(
      403,
    );
    const both = await Promise.all(
      [1, 2].map(() => admin.as('POST', `/approvals/${pending.approvalId}/decision`, { decision: 'approve' })),
    );
    expect(both.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(both.find((r) => r.status === 200)?.body).toMatchObject({ status: 'succeeded', result: { deleted: true } });
    const [row] = await stack.db.select().from(s.approvalRequests).where(eq(s.approvalRequests.id, pending.approvalId));
    expect(row?.sealedInput).toBeNull();
  });
  it('applies a rejection', async () => {
    const pending = await request('r-2');
    const response = await admin.as('POST', `/approvals/${pending.approvalId}/decision`, {
      decision: 'reject',
      note: 'Not needed',
    });
    expect(response.body).toMatchObject({ status: 'denied', error: { code: 'APPROVAL_REJECTED' } });
  });
  it('checks a removed grant again at approval time', async () => {
    const pending = await request('r-3');
    await grant(['docs.search']);
    const response = await admin.as('POST', `/approvals/${pending.approvalId}/decision`, { decision: 'approve' });
    expect(response.body).toMatchObject({ status: 'denied', error: { code: 'NO_GRANT' } });
    await grant(['docs.search', 'records.delete']);
  });
  it('closes an expired request', async () => {
    const pending = await request('r-4');
    await stack.db
      .update(s.approvalRequests)
      .set({ expiresAt: new Date(Date.now() - 1000) })
      .where(eq(s.approvalRequests.id, pending.approvalId));
    expect((await admin.as('POST', `/approvals/${pending.approvalId}/decision`, { decision: 'approve' })).status).toBe(
      409,
    );
    await sweep(stack.context);
    expect((await admin.as('GET', `/executions/${pending.executionId}`)).body.data).toMatchObject({
      status: 'denied',
      errorCode: 'APPROVAL_EXPIRED',
    });
  });
});

describe('providers', () => {
  const connect = async (name: string) => {
    const connection = (await admin.as('GET', `/connections?workspaceId=${workspaceId}`)).body.data.find(
      (c: { name: string }) => c.name === name,
    );
    const test = await admin.as('POST', `/connections/${connection.id}/test`);
    expect(test.body.data).toMatchObject({ ok: true, status: 'connected' });
    const discovery = await admin.as('POST', `/connections/${connection.id}/discover`);
    return { id: connection.id as string, discovery: discovery.body.data };
  };
  it('OpenAPI: imports disabled tools, invokes them and never leaks the credential', async () => {
    const rest = await connect('Demo REST');
    expect(rest.discovery).toMatchObject({ added: 4, rejected: [] });
    await refreshTools();
    await grant(['listServers', 'createNote', 'docs.search', 'records.delete']);
    expect((await invoke('listServers', {})).body.error.details.reasonCode).toBe('TOOL_DISABLED');
    for (const name of ['listServers', 'createNote'])
      await admin.as('PATCH', `/catalog/tools/${id(name)}`, { enabled: true });
    const list = await invoke('listServers', { state: 'running' });
    expect(list.body.result.items).toHaveLength(2);
    expect(list.raw).not.toContain(DEMO_TOKEN);
    expect((await invoke('createNote', { body: { text: 'hello' } })).body.result).toMatchObject({
      note: { text: 'hello' },
    });
    expect((await admin.as('GET', `/connections?workspaceId=${workspaceId}`)).raw).not.toContain(DEMO_TOKEN);
    expect((await admin.as('POST', `/connections/${rest.id}/discover`)).body.data).toMatchObject({
      added: 0,
      changed: 0,
      unchanged: 4,
    });
  });
  it('MCP: discovers and invokes', async () => {
    await connect('Demo MCP');
    await refreshTools();
    await admin.as('PATCH', `/catalog/tools/${id('text.count')}`, { enabled: true });
    await grant(['text.count', 'docs.search', 'records.delete']);
    expect((await invoke('text.count', { text: 'one two three' })).body).toMatchObject({
      status: 'succeeded',
      result: { words: 3 },
    });
  });
  it('blocks internal and redirect targets', async () => {
    const create = async (name: string, endpoint: string) =>
      (
        await admin.as('POST', '/connections', {
          workspaceId,
          name,
          providerType: 'openapi',
          environment: 'development',
          config: { endpoint, specUrl: endpoint },
        })
      ).body.data.id;
    const internal = await admin.as('POST', `/connections/${await create('Internal', 'http://localhost:4000/x')}/test`);
    expect(internal.body.data).toMatchObject({ ok: false, status: 'failed' });
    expect(internal.body.data.detail).toContain('blocked');
    const redirect = await admin.as(
      'POST',
      `/connections/${await create('Redirect', `${stack.demoUrl}/redirect`)}/test`,
    );
    expect(redirect.body.data.detail).toContain('redirect');
  });
  it('deletes the credential when the address changes', async () => {
    const rest = (await admin.as('GET', `/connections?workspaceId=${workspaceId}`)).body.data.find(
      (c: { name: string }) => c.name === 'Demo REST',
    );
    await admin.as('PATCH', `/connections/${rest.id}`, {
      config: { endpoint: 'https://evil.example', specUrl: 'https://evil.example' },
    });
    expect(await stack.db.select().from(s.credentials).where(eq(s.credentials.connectionId, rest.id))).toHaveLength(0);
  });
});

describe('policy, analytics and contract', () => {
  it('a block rule and the simulator give the same decision', async () => {
    const policy = await admin.as('POST', '/policies', {
      workspaceId,
      name: 'Search blocked',
      rules: [{ effect: 'deny', toolPattern: 'docs.*' }],
    });
    expect(policy.status).toBe(201);
    const simulated = await admin.as('POST', '/policies/evaluate', {
      agentId,
      toolId: id('docs.search'),
      input: { query: 'a' },
    });
    expect(simulated.body.data.decision.reasonCode).toBe('POLICY_DENIED');
    expect((await invoke('docs.search', { query: 'a' })).body.error.details.reasonCode).toBe('POLICY_DENIED');
    await admin.as('DELETE', `/policies/${policy.body.data.id}`);
    expect((await invoke('docs.search', { query: 'a' })).status).toBe(200);
  });
  it('rejects an invalid rule', async () =>
    expect(
      (await admin.as('POST', '/policies', { workspaceId, name: 'Broad allow', rules: [{ effect: 'allow' }] })).status,
    ).toBe(400));
  it('analytics separates demo data', async () => {
    const all = (await admin.as('GET', `/analytics/overview?workspaceId=${workspaceId}&days=30`)).body.data;
    const real = (await admin.as('GET', `/analytics/overview?workspaceId=${workspaceId}&days=30&includeDemo=false`))
      .body.data;
    expect(all.totals.demo).toBeGreaterThan(200);
    expect(real.totals.demo).toBe(0);
    expect(all.totals.total - all.totals.demo).toBe(real.totals.total);
    const sum = all.series.reduce((n: number, p: { succeeded: number }) => n + p.succeeded, 0);
    expect(sum).toBe(all.totals.succeeded);
    const add = (rows: Record<string, number>[], key: string) => rows.reduce((n, row) => n + (row[key] ?? 0), 0);
    expect(add(all.flow.agents, 'total')).toBe(all.totals.total);
    expect(add(all.flow.agents, 'denied')).toBe(all.totals.denied);
    expect(add(all.flow.connections, 'total')).toBe(all.totals.total - all.totals.denied);
  });
  it('pages with a cursor without duplicates', async () => {
    const seen = new Set<string>();
    let cursor = '';
    let total = 0;
    do {
      const page = (
        await admin.as('GET', `/executions?workspaceId=${workspaceId}&limit=50${cursor && `&cursor=${cursor}`}`)
      ).body;
      total += page.data.length;
      page.data.forEach((row: { id: string }) => seen.add(row.id));
      cursor = page.nextCursor ?? '';
    } while (cursor);
    const rows = await stack.db
      .select({ id: s.executions.id })
      .from(s.executions)
      .where(eq(s.executions.workspaceId, workspaceId));
    expect(total).toBe(rows.length);
    expect(seen.size).toBe(rows.length);
  });
  it('the OpenAPI document contains the specified endpoints', async () => {
    const paths = (await stack.call('GET', '/openapi.json')).body.paths;
    for (const path of [
      '/me',
      '/workspaces',
      '/workspaces/{id}/projects',
      '/catalog/tools',
      '/catalog/tools/{id}',
      '/connections',
      '/connections/{id}/test',
      '/connections/{id}/discover',
      '/agents',
      '/agents/{id}',
      '/agents/{id}/tool-grants',
      '/agents/{id}/api-keys',
      '/tools/{id}/invoke',
      '/policies',
      '/policies/evaluate',
      '/approvals',
      '/approvals/{id}/decision',
      '/executions',
      '/executions/{id}',
      '/audit-events',
      '/analytics/overview',
    ])
      expect(Object.keys(paths)).toContain(`/api/v1${path}`);
  });
  it('audit events contain no secrets', async () => {
    const rows = JSON.stringify(await stack.db.select().from(s.auditEvents));
    for (const secret of [key, DEMO_TOKEN, 'test-password-123']) expect(rows).not.toContain(secret);
  });
  it('a webhook cannot reach the internal network', async () => {
    const hook = await admin.as('POST', '/webhooks', {
      workspaceId,
      url: 'http://127.0.0.1:9/',
      events: ['execution.finished'],
    });
    expect(hook.body.data.secret).toMatch(/^whsec_/);
    expect((await admin.as('POST', `/webhooks/${hook.body.data.id}/test`)).body.data.delivered).toBe(false);
    expect((await admin.as('GET', `/webhooks?workspaceId=${workspaceId}`)).raw).not.toContain('whsec_');
  });
});
