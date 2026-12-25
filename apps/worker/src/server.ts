import { adapters, AdapterError, createGuardedFetch, toAdapterError } from '@toolmesh/adapters';
import {
  credentialSchema,
  hmac,
  open,
  redact,
  redactText,
  safeEqual,
  workerJobSchema,
  type Credential,
  type WorkerJob,
  type WorkerResult,
} from '@toolmesh/core';
import Fastify from 'fastify';
import { z } from 'zod';

export interface WorkerOptions {
  token: string;
  encryptionKey: Buffer;
  allowlist: string[];
  maxResponseBytes: number;
  maxConcurrentPerConnection: number;
  logger?: boolean;
}

const FAILURE_THRESHOLD = 5;
const OPEN_MS = 30_000;
const CIRCUIT_CODES = new Set(['PROVIDER_UNREACHABLE', 'PROVIDER_TIMEOUT']);

const webhookSchema = z.object({ url: z.url(), secretId: z.uuid(), sealedSecret: z.string(), body: z.string() });

function secretLiterals(credential: Credential | null): string[] {
  if (!credential) return [];
  if (credential.type === 'bearer') return [credential.token];
  if (credential.type === 'header') return [credential.value];
  const pair = `${credential.username}:${credential.password}`;
  return [credential.password, Buffer.from(pair).toString('base64')];
}

export function buildWorker(options: WorkerOptions) {
  const app = Fastify({ logger: options.logger ?? false, bodyLimit: 4 * 1024 * 1024 });
  const running = new Map<string, number>();
  const circuits = new Map<string, { failures: number; openUntil: number }>();

  app.get('/health', async () => ({ status: 'ok' }));
  app.addHook('onRequest', async (request, reply) => {
    if (request.url === '/health') return;
    if (!safeEqual(request.headers.authorization ?? '', `Bearer ${options.token}`))
      return reply.code(401).send({ error: 'unauthorized' });
  });

  async function run(job: WorkerJob): Promise<WorkerResult> {
    const started = performance.now();
    const elapsed = () => Math.round(performance.now() - started);
    const id = job.connection.id;
    const circuit = circuits.get(id) ?? { failures: 0, openUntil: 0 };
    const active = running.get(id) ?? 0;
    const refuse = (code: string, message: string): WorkerResult => ({
      ok: false,
      durationMs: elapsed(),
      error: { code, message, retryable: false },
    });
    if (job.op === 'invoke' && circuit.openUntil > Date.now())
      return refuse('CIRCUIT_OPEN', 'The connection failed repeatedly and is paused for a short time.');
    if (active >= options.maxConcurrentPerConnection)
      return refuse('PROVIDER_BUSY', 'The connection reached its concurrent call limit.');

    running.set(id, active + 1);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), job.timeoutMs);
    const guard = createGuardedFetch(options);
    let literals: string[] = [];
    try {
      const adapter = adapters[job.connection.type];
      const problems = adapter.validateConnection(job.connection.config);
      if (problems.length) throw new AdapterError('INVALID_ENDPOINT', problems.join(' '));
      const credential = job.connection.sealedCredential
        ? credentialSchema.parse(JSON.parse(open(job.connection.sealedCredential, options.encryptionKey, id)))
        : null;
      literals = secretLiterals(credential);
      const work = async (): Promise<WorkerResult> => {
        const session = await adapter.connect({
          config: job.connection.config,
          credential,
          fetch: guard.fetch,
          signal: controller.signal,
          timeoutMs: job.timeoutMs,
          attempt: job.attempt,
        });
        try {
          if (job.op === 'health') return { ok: true, durationMs: elapsed(), info: await session.healthCheck() };
          if (job.op === 'discover') return { ok: true, durationMs: elapsed(), tools: await session.discoverTools() };
          if (!job.tool) throw new AdapterError('TOOL_NOT_FOUND', 'The tool details are missing.');
          const result = await session.invokeTool(job.tool, job.input ?? {});
          return {
            ok: true,
            durationMs: elapsed(),
            result: redact(result, { extraKeys: job.redactKeys, literals }),
          };
        } finally {
          await session.close().catch(() => undefined);
        }
      };
      const aborted = new Promise<never>((_, reject) =>
        controller.signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true }),
      );
      const result = await Promise.race([work(), aborted]);
      circuits.delete(id);
      return result;
    } catch (cause) {
      const error = toAdapterError(cause, controller.signal);
      if (CIRCUIT_CODES.has(error.code)) {
        const failures = circuit.failures + 1;
        circuits.set(id, { failures, openUntil: failures >= FAILURE_THRESHOLD ? Date.now() + OPEN_MS : 0 });
      }
      return {
        ok: false,
        durationMs: elapsed(),
        error: { code: error.code, message: redactText(error.message, literals), retryable: error.retryable },
      };
    } finally {
      clearTimeout(timer);
      controller.abort();
      await guard.close();
      const left = (running.get(id) ?? 1) - 1;
      if (left > 0) running.set(id, left);
      else running.delete(id);
    }
  }

  app.post('/jobs', async (request, reply) => {
    const job = workerJobSchema.safeParse(request.body);
    if (!job.success) return reply.code(400).send({ error: 'invalid job' });
    return run(job.data);
  });

  app.post('/webhooks', async (request, reply) => {
    const job = webhookSchema.safeParse(request.body);
    if (!job.success) return reply.code(400).send({ error: 'invalid webhook' });
    const guard = createGuardedFetch({ ...options, maxResponseBytes: 64 * 1024 });
    try {
      const secret = open(job.data.sealedSecret, options.encryptionKey, job.data.secretId);
      const timestamp = Math.floor(Date.now() / 1000).toString();
      const response = await guard.fetch(job.data.url, {
        method: 'POST',
        signal: AbortSignal.timeout(10_000),
        headers: {
          'content-type': 'application/json',
          'x-toolmesh-timestamp': timestamp,
          'x-toolmesh-signature': `v1=${hmac(`${timestamp}.${job.data.body}`, secret)}`,
        },
        body: job.data.body,
      });
      await response.body?.cancel();
      return { delivered: response.ok, detail: `HTTP ${response.status}` };
    } catch (error) {
      return { delivered: false, detail: toAdapterError(error).message };
    } finally {
      await guard.close();
    }
  });

  return app;
}
