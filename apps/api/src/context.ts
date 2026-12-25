import { redact, type JsonObject } from '@toolmesh/core';
import { and, eq } from 'drizzle-orm';
import type { FastifyBaseLogger, FastifyRequest } from 'fastify';
import type { Config } from './config.ts';
import type { Db, Tx } from './db.ts';
import * as s from './schema.ts';

export class ApiError extends Error {
  constructor(
    readonly statusCode: number,
    readonly code: string,
    message: string,
    readonly details?: unknown,
  ) {
    super(message);
  }
}
export const notFound = (what: string) => new ApiError(404, 'NOT_FOUND', `${what} not found.`);

export interface UserCaller {
  kind: 'user';
  id: string;
  name: string;
  username: string;
  organizationId: string;
  role: 'owner' | 'admin' | 'member';
  sessionId: string;
}
export interface AgentCaller {
  kind: 'agent';
  id: string;
  name: string;
  workspaceId: string;
  organizationId: string;
  scopes: string[];
}
export type Caller = UserCaller | AgentCaller;

export interface AppContext {
  db: Db;
  config: Config;
  log: FastifyBaseLogger;
}

declare module 'fastify' {
  interface FastifyRequest {
    caller: Caller | null;
  }
}

export function requireUser(request: FastifyRequest): UserCaller {
  if (!request.caller) throw new ApiError(401, 'UNAUTHENTICATED', 'You need to sign in.');
  if (request.caller.kind !== 'user') throw new ApiError(403, 'FORBIDDEN', 'This action requires a user session.');
  return request.caller;
}

export function requireOrgAdmin(request: FastifyRequest): UserCaller {
  const user = requireUser(request);
  if (user.role === 'member') throw new ApiError(403, 'FORBIDDEN', 'This action requires an administrator role.');
  return user;
}

const LEVEL = { viewer: 0, operator: 1, admin: 2 } as const;
export type WorkspaceRole = keyof typeof LEVEL;

export async function workspaceRole(db: Db, user: UserCaller, workspaceId: string) {
  const [row] = await db
    .select({ workspace: s.workspaces, role: s.workspaceMembers.role })
    .from(s.workspaces)
    .leftJoin(
      s.workspaceMembers,
      and(eq(s.workspaceMembers.workspaceId, s.workspaces.id), eq(s.workspaceMembers.userId, user.id)),
    )
    .where(and(eq(s.workspaces.id, workspaceId), eq(s.workspaces.organizationId, user.organizationId)));
  if (!row) return null;
  const role: WorkspaceRole | null = user.role === 'member' ? row.role : 'admin';
  return role ? { workspace: row.workspace, role } : null;
}

export async function requireWorkspace(db: Db, user: UserCaller, workspaceId: string, minimum: WorkspaceRole) {
  const access = await workspaceRole(db, user, workspaceId);
  if (!access) throw notFound('Workspace');
  if (LEVEL[access.role] < LEVEL[minimum])
    throw new ApiError(403, 'FORBIDDEN', 'You do not have sufficient access in this workspace.');
  if (access.workspace.archivedAt && minimum !== 'viewer')
    throw new ApiError(409, 'WORKSPACE_ARCHIVED', 'An archived workspace cannot be changed.');
  return access.workspace;
}

export interface AuditEntry {
  organizationId: string;
  workspaceId?: string | null;
  action: string;
  targetType: string;
  targetId?: string | null;
  detail?: JsonObject;
  requestId?: string;
}

export async function audit(db: Db | Tx, caller: Pick<Caller, 'kind' | 'id' | 'name'> | null, entry: AuditEntry) {
  await db.insert(s.auditEvents).values({
    organizationId: entry.organizationId,
    workspaceId: entry.workspaceId ?? null,
    actorType: caller?.kind ?? 'system',
    actorId: caller?.id ?? null,
    actorName: caller?.name ?? 'System',
    action: entry.action,
    targetType: entry.targetType,
    targetId: entry.targetId ?? null,
    detail: redact(entry.detail ?? {}) as JsonObject,
    requestId: entry.requestId ?? null,
  });
}

export const encodeCursor = (createdAt: Date, id: string) =>
  Buffer.from(`${createdAt.toISOString()}|${id}`).toString('base64url');

export function decodeCursor(cursor: string): { createdAt: Date; id: string } {
  const [time, id] = Buffer.from(cursor, 'base64url').toString().split('|');
  const createdAt = new Date(time ?? '');
  if (!id || !/^[0-9a-f-]{36}$/.test(id) || Number.isNaN(createdAt.getTime()))
    throw new ApiError(400, 'INVALID_CURSOR', 'The pagination cursor is not valid.');
  return { createdAt, id };
}
