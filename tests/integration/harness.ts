import { randomBytes } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import type { FastifyInstance } from 'fastify';
import pg from 'pg';
import { buildApp } from '../../apps/api/src/app.ts';
import { loadConfig } from '../../apps/api/src/config.ts';
import { createDb, runMigrations } from '../../apps/api/src/db.ts';
import { seed } from '../../apps/api/src/seed.ts';
import { buildDemoProvider } from '../../apps/demo-provider/src/server.ts';
import { buildWorker } from '../../apps/worker/src/server.ts';

export const PASSWORD = 'test-password-123';
export const DEMO_TOKEN = 'canary-demo-token-9f3a';

export async function startStack(extraEnv: Record<string, string> = {}) {
  const adminUrl = process.env.TEST_DATABASE_URL;
  if (!adminUrl) throw new Error('TEST_DATABASE_URL is required.');
  const database = `toolmesh_test_${randomBytes(4).toString('hex')}`;
  const admin = new pg.Client({ connectionString: adminUrl });
  await admin.connect();
  await admin.query(`create database ${database}`);
  const url = new URL(adminUrl);
  url.pathname = `/${database}`;

  const listen = async (app: FastifyInstance) => {
    await app.listen({ host: '127.0.0.1', port: 0 });
    return `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`;
  };
  const demo = buildDemoProvider({ token: DEMO_TOKEN });
  const demoUrl = await listen(demo as unknown as FastifyInstance);
  const encryptionKey = randomBytes(32).toString('base64');
  const workerToken = randomBytes(24).toString('hex');
  const worker = buildWorker({
    token: workerToken,
    encryptionKey: Buffer.from(encryptionKey, 'base64'),
    allowlist: [new URL(demoUrl).host],
    maxResponseBytes: 100_000,
    maxConcurrentPerConnection: 10,
  });
  const workerUrl = await listen(worker as unknown as FastifyInstance);
  const config = loadConfig({
    NODE_ENV: 'test',
    DATABASE_URL: url.href,
    API_KEY_PEPPER: randomBytes(24).toString('hex'),
    CREDENTIAL_ENCRYPTION_KEY: encryptionKey,
    WORKER_URL: workerUrl,
    WORKER_TOKEN: workerToken,
    SEED_ADMIN_PASSWORD: PASSWORD,
    DEMO_PROVIDER_URL: demoUrl,
    DEMO_PROVIDER_TOKEN: DEMO_TOKEN,
    ...extraEnv,
  });
  const { db, pool } = createDb(url.href);
  await runMigrations(db, 'infra/migrations');
  await seed(db, config);
  const { app, context } = await buildApp(db, config);

  type Method = 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
  const call = async (method: Method, path: string, body?: unknown, headers: Record<string, string> = {}) => {
    const response = await app.inject({
      method,
      url: `/api/v1${path}`,
      headers,
      ...(body === undefined ? {} : { payload: body as object }),
    });
    return { status: response.statusCode, body: response.json(), raw: response.body, headers: response.headers };
  };
  const login = async (username: string, password = PASSWORD) => {
    const response = await call('POST', '/auth/login', { username, password });
    const cookie = String(response.headers['set-cookie'] ?? '').split(';')[0] ?? '';
    const as = (method: Method, path: string, body?: unknown) =>
      call(method, path, body, { cookie, 'x-toolmesh-request': '1' });
    return { response, cookie, as };
  };
  const stop = async () => {
    await app.close();
    await worker.close();
    await demo.close();
    await pool.end();
    await admin.query(`drop database ${database} with (force)`);
    await admin.end();
  };
  return { app, context, db, config, call, login, stop, demoUrl };
}
export type Stack = Awaited<ReturnType<typeof startStack>>;
