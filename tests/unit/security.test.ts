import { randomBytes } from 'node:crypto';
import { buildRequest, classifyAddress, createGuardedFetch } from '@toolmesh/adapters';
import {
  canonicalJson,
  hashPassword,
  open,
  redact,
  REDACTED,
  sanitizeSchema,
  seal,
  validateInput,
  verifyPassword,
} from '@toolmesh/core';
import { describe, expect, it } from 'vitest';

describe('encryption', () => {
  const key = randomBytes(32);
  it('opens only with the same context', () => {
    const sealed = seal('secret-value', key, 'a');
    expect(sealed).not.toContain('secret');
    expect(open(sealed, key, 'a')).toBe('secret-value');
    expect(() => open(sealed, key, 'b')).toThrow();
    expect(() => open(sealed, randomBytes(32), 'a')).toThrow();
  });
  it('verifies passwords', async () => {
    const hash = await hashPassword('right-password');
    expect(await verifyPassword('right-password', hash)).toBe(true);
    expect(await verifyPassword('wrong-password', hash)).toBe(false);
  });
  it('canonical JSON ignores key order', () =>
    expect(canonicalJson({ b: 1, a: [{ d: 1, c: 2 }] })).toBe(canonicalJson({ a: [{ c: 2, d: 1 }], b: 1 })));
});

describe('redaction', () => {
  it('hides sensitive fields, custom keys and known values', () => {
    const output = redact(
      {
        user: 'a',
        password: 'x',
        nested: [{ access_token: 'y', 'X-Api-Key': 'z', nationalId: '1' }],
        text: 'the canary-123 key is here',
        auth: 'Bearer abcdefghijk',
      },
      { extraKeys: ['national_id'], literals: ['canary-123'] },
    );
    expect(output).toEqual({
      user: 'a',
      password: REDACTED,
      nested: [{ access_token: REDACTED, 'X-Api-Key': REDACTED, nationalId: REDACTED }],
      text: `the ${REDACTED} key is here`,
      auth: REDACTED,
    });
  });
});

describe('schema validation', () => {
  const schema = {
    type: 'object',
    properties: { n: { type: 'integer', minimum: 1 } },
    required: ['n'],
    additionalProperties: false,
  };
  it('reports invalid input', () => {
    expect(validateInput(schema, { n: 1 })).toEqual([]);
    expect(validateInput(schema, {})).not.toEqual([]);
    expect(validateInput(schema, { n: 0 })).not.toEqual([]);
    expect(validateInput(schema, { n: 1, x: 1 })).not.toEqual([]);
  });
  it('removes unsafe patterns but keeps a field named pattern', () => {
    const output = sanitizeSchema({
      properties: { pattern: { type: 'string', pattern: '(a+)+$' }, ok: { pattern: '^a$' } },
    });
    expect(output).toEqual({ properties: { pattern: { type: 'string' }, ok: { pattern: '^a$' } } });
  });
});

describe('SSRF protection', () => {
  it.each(['169.254.169.254', '::ffff:169.254.169.254', '0.0.0.0', '224.0.0.1', 'fe80::1', '64:ff9b::a9fe:a9fe'])(
    '%s is always forbidden',
    (address) => expect(classifyAddress(address)).toBe('forbidden'),
  );
  it.each(['127.0.0.1', '10.0.0.1', '192.168.1.1', '172.16.0.1', '::1', 'fd00::1', '::ffff:127.0.0.1', '100.64.0.1'])(
    '%s needs the allowlist',
    (address) => expect(classifyAddress(address)).toBe('internal'),
  );
  it('accepts a public address', () => expect(classifyAddress('93.184.216.34')).toBe('public'));

  const guard = createGuardedFetch({ allowlist: ['169.254.169.254:80'], maxResponseBytes: 1000 });
  it.each([
    'http://127.0.0.1:8099/',
    'http://localhost:8099/',
    'http://2130706433/',
    'http://0x7f.1/',
    'http://[::1]/',
    'http://169.254.169.254/latest',
    'file:///etc/passwd',
  ])('blocks %s', async (url) => {
    const error = await guard.fetch(url).catch((e: unknown) => e);
    const chain = [error, (error as Error).cause].map((e) => (e as { code?: string } | undefined)?.code);
    expect(chain).toContain('DESTINATION_BLOCKED');
  });
});

describe('building REST requests', () => {
  const operation = {
    method: 'get' as const,
    path: '/items/{id}',
    baseUrl: 'https://api.example.com/v1',
    parameters: [{ name: 'id', in: 'path' as const }],
    hasBody: false,
  };
  it('encodes path parameters', () => {
    expect(buildRequest(operation, { id: '../../admin?x=1' }).url.href).toBe(
      'https://api.example.com/v1/items/..%2F..%2Fadmin%3Fx%3D1',
    );
    expect(() => buildRequest(operation, { id: '..' })).toThrow();
  });
  it('cannot leave the origin', () =>
    expect(buildRequest({ ...operation, path: '//evil.example/x' }, {}).url.origin).toBe('https://api.example.com'));
});
