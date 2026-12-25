import type { WorkerJob, WorkerResult } from '@toolmesh/core';
import type { Config } from './config.ts';

async function post<T>(config: Config, path: string, body: unknown, timeoutMs: number): Promise<T> {
  const response = await fetch(new URL(path, config.WORKER_URL), {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${config.WORKER_TOKEN}` },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!response.ok) throw new Error(`Worker HTTP ${response.status}`);
  return (await response.json()) as T;
}

export async function runJob(config: Config, job: WorkerJob): Promise<WorkerResult> {
  const started = performance.now();
  try {
    return await post<WorkerResult>(config, '/jobs', job, job.timeoutMs + 3000);
  } catch {
    return {
      ok: false,
      durationMs: Math.round(performance.now() - started),
      error: { code: 'WORKER_UNAVAILABLE', message: 'The execution worker is unreachable.', retryable: false },
    };
  }
}

export const sendWebhook = (
  config: Config,
  job: { url: string; secretId: string; sealedSecret: string; body: string },
) =>
  post<{ delivered: boolean; detail: string }>(config, '/webhooks', job, 15_000).catch(() => ({
    delivered: false,
    detail: 'The execution worker is unreachable.',
  }));

export async function workerHealthy(config: Config): Promise<boolean> {
  try {
    return (await fetch(new URL('/health', config.WORKER_URL), { signal: AbortSignal.timeout(2000) })).ok;
  } catch {
    return false;
  }
}
