import type { AddressInfo } from 'node:net';
import ldap from 'ldapjs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startStack, type Stack } from './harness.ts';

const BASE = 'dc=example,dc=com';
const USERS: Record<string, { password: string; groups: string[] }> = {
  teacher: { password: 'directory-password-1', groups: [`cn=toolmesh,${BASE}`] },
  manager: { password: 'directory-password-2', groups: [`cn=toolmesh-admin,${BASE}`] },
  outsider: { password: 'directory-password-3', groups: [] },
};
const server = ldap.createServer();
let stack: Stack;

beforeAll(async () => {
  server.bind(
    BASE,
    (req: { dn: { toString(): string }; credentials: string }, res: { end(): void }, next: (e?: Error) => void) => {
      const dn = req.dn.toString().replace(/\s/g, '');
      const uid = /^cn=([^,]+)/i.exec(dn)?.[1] ?? '';
      const valid =
        uid === 'service' ? req.credentials === 'service-password' : USERS[uid]?.password === req.credentials;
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
          displayName: `Directory ${uid}`,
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
    LDAP_BIND_DN: `cn=service,${BASE}`,
    LDAP_BIND_PASSWORD: 'service-password',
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

describe('LDAP sign-in', () => {
  it('maps group members to member and the admin group to admin', async () => {
    const member = await stack.login('teacher', 'directory-password-1');
    expect((await member.as('GET', '/me')).body.data).toMatchObject({
      role: 'member',
      authSource: 'ldap',
      name: 'Directory teacher',
    });
    expect((await member.as('GET', '/workspaces')).body.data).toEqual([]);
    const admin = await stack.login('manager', 'directory-password-2');
    expect((await admin.as('GET', '/me')).body.data.role).toBe('admin');
  });
  it('rejects a wrong password, users outside the groups and filter injection', async () => {
    expect((await stack.login('teacher', 'wrong')).response.status).toBe(401);
    expect((await stack.login('outsider', 'directory-password-3')).response.status).toBe(401);
    expect((await stack.login('*', 'directory-password-1')).response.status).toBe(401);
    expect((await stack.login('teach*', 'directory-password-1')).response.status).toBe(401);
  });
  it('local accounts keep working', async () =>
    expect((await stack.login('admin@toolmesh.local')).response.status).toBe(200));
});
