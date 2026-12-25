import { lookup as dnsLookup, type LookupAddress } from 'node:dns';
import { isIP, type LookupFunction } from 'node:net';
import ipaddr from 'ipaddr.js';
import { Agent, fetch as undiciFetch } from 'undici';
import { AdapterError } from './types.ts';

export type GuardedFetch = (url: string | URL, init?: RequestInit) => Promise<Response>;

export interface GuardOptions {
  allowlist: string[];
  maxResponseBytes: number;
}

export function classifyAddress(address: string): 'public' | 'internal' | 'forbidden' {
  if (!ipaddr.isValid(address)) return 'forbidden';
  const range = ipaddr.process(address).range();
  if (range === 'unicast') return 'public';
  return ['private', 'loopback', 'uniqueLocal', 'carrierGradeNat'].includes(range) ? 'internal' : 'forbidden';
}

const blocked = (host: string) =>
  new AdapterError(
    'DESTINATION_BLOCKED',
    `${host} is blocked for outbound calls. Internal addresses must be added to OUTBOUND_ALLOWLIST by an administrator.`,
  );

export function assertAddress(address: string, host: string, allowlisted: boolean): void {
  const kind = classifyAddress(address);
  if (kind === 'forbidden' || (kind === 'internal' && !allowlisted)) throw blocked(host);
}

export function isAllowlisted(url: URL, allowlist: string[]): boolean {
  const port = url.port || (url.protocol === 'https:' ? '443' : '80');
  return allowlist.includes(`${url.hostname.toLowerCase()}:${port}`);
}

function guardedLookup(allowlisted: boolean): LookupFunction {
  return (hostname, options, callback) => {
    dnsLookup(hostname, { ...options, all: true }, (error, result) => {
      const addresses = result as LookupAddress[];
      if (error) return callback(error, '', 0);
      try {
        for (const entry of addresses) assertAddress(entry.address, hostname, allowlisted);
      } catch (cause) {
        return callback(cause as Error, '', 0);
      }
      const first = addresses[0];
      if (!first) return callback(blocked(hostname), '', 0);
      if (options.all) callback(null, addresses);
      else callback(null, first.address, first.family);
    });
  };
}

function limitBody(body: ReadableStream<Uint8Array>, max: number): ReadableStream<Uint8Array> {
  let total = 0;
  return body.pipeThrough(
    new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, controller) {
        total += chunk.byteLength;
        if (total > max)
          controller.error(
            new AdapterError('RESPONSE_TOO_LARGE', `The provider response exceeded the limit of ${max} bytes.`),
          );
        else controller.enqueue(chunk);
      },
    }),
  );
}

function findAdapterError(error: unknown): AdapterError | null {
  for (let current = error, depth = 0; current && depth < 6; depth += 1) {
    if (current instanceof AdapterError) return current;
    current = (current as { cause?: unknown }).cause;
  }
  return null;
}

export function toAdapterError(error: unknown, signal?: AbortSignal): AdapterError {
  const known = findAdapterError(error);
  if (known) return known;
  if (signal?.aborted)
    return new AdapterError('PROVIDER_TIMEOUT', 'The provider did not respond within the time limit.', true);
  const cause = (error as { cause?: { code?: string } })?.cause;
  if (cause?.code || (error instanceof TypeError && error.message === 'fetch failed'))
    return new AdapterError(
      'PROVIDER_UNREACHABLE',
      `The provider is unreachable (${cause?.code ?? 'network error'}).`,
      true,
    );
  return new AdapterError('PROVIDER_ERROR', error instanceof Error ? error.message.slice(0, 500) : 'Unknown error.');
}

export function createGuardedFetch(options: GuardOptions): { fetch: GuardedFetch; close: () => Promise<void> } {
  const agents = [false, true].map(
    (allowlisted) => new Agent({ connect: { lookup: guardedLookup(allowlisted), timeout: 10_000 } }),
  );
  const guardedFetch: GuardedFetch = async (input, init = {}) => {
    const url = new URL(input);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') throw blocked(url.href);
    if (url.username || url.password)
      throw new AdapterError('INVALID_ENDPOINT', 'The address cannot contain user credentials.');
    const allowlisted = isAllowlisted(url, options.allowlist);
    const host = url.hostname.replace(/^\[|\]$/g, '');
    if (isIP(host)) assertAddress(host, host, allowlisted);
    const response = await undiciFetch(url, {
      ...(init as object),
      redirect: 'manual',
      dispatcher: agents[allowlisted ? 1 : 0],
    });
    if (response.status >= 300 && response.status < 400 && response.status !== 304) {
      await response.body?.cancel();
      throw new AdapterError('REDIRECT_BLOCKED', 'The provider returned a redirect; redirects are not followed.');
    }
    const body = response.body as ReadableStream<Uint8Array> | null;
    const empty = !body || [204, 205, 304].includes(response.status);
    return new Response(empty ? null : limitBody(body, options.maxResponseBytes), {
      status: response.status,
      headers: [...response.headers.entries()],
    });
  };
  return { fetch: guardedFetch, close: async () => void (await Promise.all(agents.map((a) => a.destroy()))) };
}
