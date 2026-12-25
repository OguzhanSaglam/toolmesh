import type { AddressInfo } from 'node:net';
import ldap from 'ldapjs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startStack, type Stack } from './harness.ts';

const BASE = 'dc=example,dc=com';
const USERS: Record<string, { password: string; groups: string[] }> = {
  ogretmen: { password: 'dizin-parola-1', groups: [`cn=toolmesh,${BASE}`] },
  mudur: { password: 'dizin-parola-2', groups: [`cn=toolmesh-admin,${BASE}`] },
  yabanci: { password: 'dizin-parola-3', groups: [] },
};
const server = ldap.createServer();
let stack: Stack;

beforeAll(async () => {
  server.bind(
    BASE,
    (req: { dn: { toString(): string }; credentials: string }, res: { end(): void }, next: (e?: Error) => void) => {
      const dn = req.dn.toString().replace(/\s/g, '');
      const uid = /^cn=([^,]+)/i.exec(dn)?.[1] ?? '';
      const valid = uid === 'servis' ? req.credentials === 'servis-parola' : USERS[uid]?.password === req.credentials;
      if (!valid) return next(new ldap.InvalidCredentialsError() as unknown as Error);
      res.end();
      return next();
    },
  );
  server.search(
    BASE,
    (
      req: { filter: { matches(o: object): boolean } },
      res: { attributes: string[]; send(o: object): void; end(): void },
    ) => {
      res.attributes = [];
      for (const [uid, user] of Object.entries(USERS)) {
        const attributes = {
          objectclass: ['user'],
          samaccountname: uid,
          displayName: `Dizin ${uid}`,
          memberOf: user.groups,
        };
        if (req.filter.matches({ ...attributes, sAMAccountName: uid }))
          res.send({ dn: `cn=${uid},${BASE}`, attributes });
      }
      res.end();
    },
  );
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = (server as unknown as { address(): AddressInfo }).address();
  stack = await startStack({
    LDAP_URL: `ldap://127.0.0.1:${port}`,
    LDAP_ALLOW_PLAINTEXT: 'true',
    LDAP_BIND_DN: `cn=servis,${BASE}`,
    LDAP_BIND_PASSWORD: 'servis-parola',
    LDAP_BASE_DN: BASE,
    LDAP_REQUIRED_GROUP_DN: `cn=toolmesh,${BASE}`,
    LDAP_ADMIN_GROUP_DN: `cn=toolmesh-admin,${BASE}`,
  });
});
afterAll(async () => {
  await stack?.stop();
  await new Promise<void>((resolve) => {
    server.close(() => resolve());
    resolve();
  });
});

describe('LDAP girişi', () => {
  it('grup üyesini üye, yönetici grubunu admin olarak açar', async () => {
    const member = await stack.login('ogretmen', 'dizin-parola-1');
    expect((await member.as('GET', '/me')).body.data).toMatchObject({
      role: 'member',
      authSource: 'ldap',
      name: 'Dizin ogretmen',
    });
    expect((await member.as('GET', '/workspaces')).body.data).toEqual([]);
    const admin = await stack.login('mudur', 'dizin-parola-2');
    expect((await admin.as('GET', '/me')).body.data.role).toBe('admin');
  });
  it('hatalı parola, grup dışı kullanıcı ve filtre enjeksiyonunu reddeder', async () => {
    expect((await stack.login('ogretmen', 'yanlis')).response.status).toBe(401);
    expect((await stack.login('yabanci', 'dizin-parola-3')).response.status).toBe(401);
    expect((await stack.login('*', 'dizin-parola-1')).response.status).toBe(401);
    expect((await stack.login('ogr*', 'dizin-parola-1')).response.status).toBe(401);
  });
  it('yerel hesap çalışmaya devam eder', async () =>
    expect((await stack.login('admin@toolmesh.local')).response.status).toBe(200));
});
