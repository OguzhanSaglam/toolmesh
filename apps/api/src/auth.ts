import '@fastify/cookie';
import { readFileSync } from 'node:fs';
import { hashPassword, hmac, randomToken, safeEqual, sha256, verifyPassword } from '@toolmesh/core';
import { and, eq, gt, sql } from 'drizzle-orm';
import type { FastifyRequest } from 'fastify';
import { Client, type Entry } from 'ldapts';
import type { Config } from './config.ts';
import { ApiError, type AppContext, type Caller } from './context.ts';
import type { Db } from './db.ts';
import * as s from './schema.ts';

export const SESSION_COOKIE = 'tm_session';
export const SESSION_TTL_MS = 12 * 60 * 60 * 1000;
const decoyHash = hashPassword(randomToken());

const escapeFilter = (value: string) =>
  value.replace(/[\\*()\0]/g, (char) => `\\${char.charCodeAt(0).toString(16).padStart(2, '0')}`);
const attribute = (entry: Entry | undefined, name: string): string[] => {
  const key = Object.keys(entry ?? {}).find((k) => k.toLowerCase() === name.toLowerCase());
  const value = key && entry ? entry[key] : [];
  return (Array.isArray(value) ? value : [value]).filter((v) => v !== undefined).map((v) => v.toString());
};

export async function ldapAuthenticate(config: Config, username: string, password: string) {
  if (!config.LDAP_URL || !password) return null;
  const tlsOptions = config.LDAP_CA_FILE ? { ca: [readFileSync(config.LDAP_CA_FILE)] } : {};
  const connect = async () => {
    const client = new Client({
      url: config.LDAP_URL ?? '',
      timeout: 5000,
      connectTimeout: 5000,
      ...(config.LDAP_URL?.startsWith('ldaps:') ? { tlsOptions } : {}),
    });
    if (config.LDAP_STARTTLS) await client.startTLS(tlsOptions);
    return client;
  };
  const directory = await connect();
  let entry: Entry | undefined;
  let groups: string[];
  try {
    await directory.bind(config.LDAP_BIND_DN, config.LDAP_BIND_PASSWORD);
    const { searchEntries } = await directory.search(config.LDAP_BASE_DN, {
      scope: 'sub',
      sizeLimit: 2,
      filter: config.LDAP_USER_FILTER.replaceAll('{username}', () => escapeFilter(username)),
      attributes: ['dn', 'memberOf', config.LDAP_NAME_ATTRIBUTE],
    });
    if (searchEntries.length !== 1) return null;
    entry = searchEntries[0];
    groups = attribute(entry, 'memberOf').map((group) => group.toLowerCase());
  } finally {
    await directory.unbind().catch(() => undefined);
  }
  if (!entry) return null;
  const isAdmin = config.LDAP_ADMIN_GROUP_DN !== '' && groups.includes(config.LDAP_ADMIN_GROUP_DN.toLowerCase());
  if (!isAdmin && !groups.includes(config.LDAP_REQUIRED_GROUP_DN.toLowerCase())) return null;
  const session = await connect();
  try {
    await session.bind(entry.dn, password);
  } catch {
    return null;
  } finally {
    await session.unbind().catch(() => undefined);
  }
  return {
    name: attribute(entry, config.LDAP_NAME_ATTRIBUTE)[0] || username,
    role: isAdmin ? ('admin' as const) : ('member' as const),
  };
}

export async function authenticate(context: AppContext, username: string, password: string) {
  const { db, config } = context;
  const [user] = await db
    .select()
    .from(s.users)
    .where(sql`lower(${s.users.username}) = ${username.toLowerCase()}`);
  if (user?.authSource === 'local') {
    const valid = await verifyPassword(password, user.passwordHash ?? (await decoyHash));
    return valid && user.active ? user : null;
  }
  if (!config.LDAP_URL) {
    await verifyPassword(password, await decoyHash);
    return null;
  }
  let identity;
  try {
    identity = await ldapAuthenticate(config, username, password);
  } catch (error) {
    context.log.error({ reason: error instanceof Error ? error.message : 'unknown' }, 'LDAP is unreachable');
    throw new ApiError(503, 'DIRECTORY_UNAVAILABLE', 'The directory service is unreachable. Try again later.');
  }
  if (!identity || user?.active === false) return null;
  return db.transaction(async (tx) => {
    const [organization] = await tx.select().from(s.organizations).limit(1);
    if (!organization) return null;
    const [saved] = user
      ? await tx.update(s.users).set({ name: identity.name }).where(eq(s.users.id, user.id)).returning()
      : await tx
          .insert(s.users)
          .values({ username: username.toLowerCase(), name: identity.name, authSource: 'ldap' })
          .returning();
    if (!saved) return null;
    await tx
      .insert(s.memberships)
      .values({ organizationId: organization.id, userId: saved.id, role: identity.role })
      .onConflictDoUpdate({
        target: [s.memberships.organizationId, s.memberships.userId],
        set: { role: identity.role },
      });
    return saved;
  });
}

export async function createSession(db: Db, userId: string) {
  const token = randomToken();
  const expiresAt = new Date(Date.now() + SESSION_TTL_MS);
  await db.insert(s.sessions).values({ tokenHash: sha256(token), userId, expiresAt });
  return { token, expiresAt };
}

export function createApiKey(pepper: string) {
  const prefix = Buffer.from(crypto.getRandomValues(new Uint8Array(4))).toString('hex');
  const key = `tm_${prefix}_${randomToken()}`;
  return { key, prefix, keyHash: hmac(key, pepper) };
}

export async function resolveCaller(context: AppContext, request: FastifyRequest): Promise<Caller | null> {
  const { db, config } = context;
  const authorization = request.headers.authorization;
  if (authorization) {
    const key = /^Bearer (tm_([0-9a-f]{8})_[A-Za-z0-9_-]{43})$/.exec(authorization);
    if (!key?.[1] || !key[2]) return null;
    const [row] = await db
      .select({ key: s.apiKeys, agent: s.agents, organizationId: s.workspaces.organizationId })
      .from(s.apiKeys)
      .innerJoin(s.agents, eq(s.agents.id, s.apiKeys.agentId))
      .innerJoin(s.workspaces, eq(s.workspaces.id, s.agents.workspaceId))
      .where(eq(s.apiKeys.prefix, key[2]));
    if (!row || !safeEqual(row.key.keyHash, hmac(key[1], config.API_KEY_PEPPER))) return null;
    if (row.key.revokedAt || row.key.expiresAt <= new Date()) return null;
    if (!row.key.lastUsedAt || Date.now() - row.key.lastUsedAt.getTime() > 60_000)
      await db.update(s.apiKeys).set({ lastUsedAt: new Date() }).where(eq(s.apiKeys.id, row.key.id));
    return {
      kind: 'agent',
      id: row.agent.id,
      name: row.agent.name,
      workspaceId: row.agent.workspaceId,
      organizationId: row.organizationId,
      scopes: row.key.scopes,
    };
  }
  const token = request.cookies[SESSION_COOKIE];
  if (!token) return null;
  const [row] = await db
    .select({ session: s.sessions, user: s.users, membership: s.memberships })
    .from(s.sessions)
    .innerJoin(s.users, eq(s.users.id, s.sessions.userId))
    .innerJoin(s.memberships, eq(s.memberships.userId, s.users.id))
    .where(
      and(eq(s.sessions.tokenHash, sha256(token)), gt(s.sessions.expiresAt, new Date()), eq(s.users.active, true)),
    );
  if (!row) return null;
  if (!['GET', 'HEAD', 'OPTIONS'].includes(request.method) && request.headers['x-toolmesh-request'] !== '1')
    throw new ApiError(403, 'CSRF_REJECTED', 'The request verification header is missing.');
  return {
    kind: 'user',
    id: row.user.id,
    name: row.user.name,
    username: row.user.username,
    organizationId: row.membership.organizationId,
    role: row.membership.role,
    sessionId: row.session.id,
  };
}
