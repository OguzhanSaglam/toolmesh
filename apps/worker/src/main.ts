import { parseEncryptionKey } from '@toolmesh/core';
import { z } from 'zod';
import { buildWorker } from './server.ts';

const env = z
  .object({
    WORKER_TOKEN: z.string().min(24),
    CREDENTIAL_ENCRYPTION_KEY: z.string(),
    OUTBOUND_ALLOWLIST: z.string().default(''),
    WORKER_HOST: z.string().default('127.0.0.1'),
    WORKER_PORT: z.coerce.number().default(4100),
    MAX_RESPONSE_BYTES: z.coerce.number().int().positive().default(1_048_576),
    MAX_CONCURRENT_PER_CONNECTION: z.coerce.number().int().positive().default(10),
  })
  .parse(process.env);

const app = buildWorker({
  token: env.WORKER_TOKEN,
  encryptionKey: parseEncryptionKey(env.CREDENTIAL_ENCRYPTION_KEY),
  allowlist: env.OUTBOUND_ALLOWLIST.split(',')
    .map((entry) => entry.trim().toLowerCase())
    .filter(Boolean),
  maxResponseBytes: env.MAX_RESPONSE_BYTES,
  maxConcurrentPerConnection: env.MAX_CONCURRENT_PER_CONNECTION,
  logger: true,
});
await app.listen({ host: env.WORKER_HOST, port: env.WORKER_PORT });
for (const signal of ['SIGINT', 'SIGTERM'] as const)
  process.on(signal, () => void app.close().then(() => process.exit(0)));
