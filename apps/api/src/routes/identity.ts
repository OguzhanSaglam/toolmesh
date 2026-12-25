import { hashPassword, verifyPassword } from '@toolmesh/core';
import { and, asc, eq, ne } from 'drizzle-orm';
import { z } from 'zod';
import { authenticate, createSession, SESSION_COOKIE } from '../auth.ts';
import {
  ApiError,
  audit,
  notFound,
  requireOrgAdmin,
  requireUser,
  requireWorkspace,
  type AppContext,
} from '../context.ts';
import * as s from '../schema.ts';
import { idParams, name, type App } from './shared.ts';

const password = z.string().min(12).max(200);
const publicUser = {
  id: s.users.id,
  username: s.users.username,
  name: s.users.name,
  authSource: s.users.authSource,
  active: s.users.active,
  role: s.memberships.role,
  createdAt: s.users.createdAt,
};

export function identityRoutes(app: App, context: AppContext) {
  const { db, config } = context;

  app.post(
    '/auth/login',
    {
      config: { rateLimit: { max: 10, timeWindow: '1 minute' } },
      schema: {
        tags: ['Oturum'],
        summary: 'Yerel veya LDAP hesabıyla oturum açar',
        security: [],
        body: z.object({ username: z.string().trim().min(1).max(200), password: z.string().min(1).max(200) }),
      },
    },
    async (request, reply) => {
      const user = await authenticate(context, request.body.username, request.body.password);
      const [membership] = user ? await db.select().from(s.memberships).where(eq(s.memberships.userId, user.id)) : [];
      if (!user || !membership) {
        const [organization] = await db.select({ id: s.organizations.id }).from(s.organizations).limit(1);
        if (organization)
          await audit(db, null, {
            organizationId: organization.id,
            action: 'auth.failed',
            targetType: 'user',
            detail: { username: request.body.username },
            requestId: request.id,
          });
        throw new ApiError(401, 'INVALID_CREDENTIALS', 'Kullanıcı adı veya parola hatalı.');
      }
      const session = await createSession(db, user.id);
      await audit(
        db,
        { kind: 'user', id: user.id, name: user.name },
        {
          organizationId: membership.organizationId,
          action: 'auth.login',
          targetType: 'user',
          targetId: user.id,
          requestId: request.id,
        },
      );
      reply.setCookie(SESSION_COOKIE, session.token, {
        path: '/',
        httpOnly: true,
        sameSite: 'strict',
        secure: config.COOKIE_SECURE,
        expires: session.expiresAt,
      });
      return { data: { id: user.id, name: user.name } };
    },
  );

  app.post('/auth/logout', { schema: { tags: ['Oturum'], summary: 'Oturumu kapatır' } }, async (request, reply) => {
    const user = requireUser(request);
    await db.delete(s.sessions).where(eq(s.sessions.id, user.sessionId));
    reply.clearCookie(SESSION_COOKIE, { path: '/' });
    return { data: { ok: true } };
  });

  app.get('/me', { schema: { tags: ['Oturum'], summary: 'Çağıran kimliği döndürür' } }, async (request) => {
    if (request.caller?.kind === 'agent')
      return { data: { kind: 'agent', id: request.caller.id, name: request.caller.name } };
    const user = requireUser(request);
    const [organization] = await db.select().from(s.organizations).where(eq(s.organizations.id, user.organizationId));
    const [row] = await db
      .select(publicUser)
      .from(s.users)
      .innerJoin(s.memberships, eq(s.memberships.userId, s.users.id))
      .where(eq(s.users.id, user.id));
    return { data: { kind: 'user', ...row, organization: { id: organization?.id, name: organization?.name } } };
  });

  app.patch(
    '/me',
    {
      schema: {
        tags: ['Oturum'],
        summary: 'Profili veya parolayı günceller',
        body: z.object({
          name: name.optional(),
          currentPassword: z.string().optional(),
          newPassword: password.optional(),
        }),
      },
    },
    async (request) => {
      const caller = requireUser(request);
      const [user] = await db.select().from(s.users).where(eq(s.users.id, caller.id));
      if (!user) throw notFound('Kullanıcı');
      if (user.authSource === 'ldap')
        throw new ApiError(409, 'DIRECTORY_MANAGED', 'Bu hesap dizin tarafından yönetiliyor.');
      const { newPassword, currentPassword } = request.body;
      if (newPassword) {
        if (!(await verifyPassword(currentPassword ?? '', user.passwordHash ?? '')))
          throw new ApiError(403, 'INVALID_CREDENTIALS', 'Mevcut parola hatalı.');
        await db
          .update(s.users)
          .set({ passwordHash: await hashPassword(newPassword) })
          .where(eq(s.users.id, user.id));
        await db.delete(s.sessions).where(and(eq(s.sessions.userId, user.id), ne(s.sessions.id, caller.sessionId)));
        await audit(db, caller, {
          organizationId: caller.organizationId,
          action: 'user.password_changed',
          targetType: 'user',
          targetId: user.id,
          requestId: request.id,
        });
      }
      if (request.body.name) await db.update(s.users).set({ name: request.body.name }).where(eq(s.users.id, user.id));
      return { data: { ok: true } };
    },
  );

  app.get('/users', { schema: { tags: ['Yönetim'], summary: 'Kullanıcıları listeler' } }, async (request) => {
    const admin = requireOrgAdmin(request);
    const data = await db
      .select(publicUser)
      .from(s.users)
      .innerJoin(s.memberships, eq(s.memberships.userId, s.users.id))
      .where(eq(s.memberships.organizationId, admin.organizationId))
      .orderBy(asc(s.users.name));
    return { data };
  });

  app.post(
    '/users',
    {
      schema: {
        tags: ['Yönetim'],
        summary: 'Yerel kullanıcı oluşturur',
        body: z.object({
          username: z.string().trim().min(3).max(200),
          name,
          password,
          role: z.enum(['admin', 'member']),
        }),
      },
    },
    async (request, reply) => {
      const admin = requireOrgAdmin(request);
      const passwordHash = await hashPassword(request.body.password);
      const user = await db.transaction(async (tx) => {
        const [created] = await tx
          .insert(s.users)
          .values({ username: request.body.username, name: request.body.name, passwordHash })
          .returning({ id: s.users.id });
        if (!created) throw new Error('Kullanıcı oluşturulamadı.');
        await tx
          .insert(s.memberships)
          .values({ organizationId: admin.organizationId, userId: created.id, role: request.body.role });
        await audit(tx, admin, {
          organizationId: admin.organizationId,
          action: 'user.created',
          targetType: 'user',
          targetId: created.id,
          detail: { username: request.body.username, role: request.body.role },
          requestId: request.id,
        });
        return created;
      });
      return reply.code(201).send({ data: user });
    },
  );

  app.patch(
    '/users/:id',
    {
      schema: {
        tags: ['Yönetim'],
        summary: 'Kullanıcının rolünü veya durumunu değiştirir',
        params: idParams,
        body: z.object({ role: z.enum(['admin', 'member']).optional(), active: z.boolean().optional() }),
      },
    },
    async (request) => {
      const admin = requireOrgAdmin(request);
      const [target] = await db
        .select()
        .from(s.memberships)
        .where(
          and(eq(s.memberships.userId, request.params.id), eq(s.memberships.organizationId, admin.organizationId)),
        );
      if (!target) throw notFound('Kullanıcı');
      if (target.userId === admin.id)
        throw new ApiError(409, 'SELF_CHANGE', 'Kendi rolünüzü veya durumunuzu değiştiremezsiniz.');
      if (target.role === 'owner')
        throw new ApiError(403, 'OWNER_PROTECTED', 'Kurum sahibi bu ekrandan değiştirilemez.');
      const { role, active } = request.body;
      await db.transaction(async (tx) => {
        if (role) await tx.update(s.memberships).set({ role }).where(eq(s.memberships.userId, target.userId));
        if (active !== undefined) {
          await tx.update(s.users).set({ active }).where(eq(s.users.id, target.userId));
          if (!active) await tx.delete(s.sessions).where(eq(s.sessions.userId, target.userId));
        }
        await audit(tx, admin, {
          organizationId: admin.organizationId,
          action: 'user.updated',
          targetType: 'user',
          targetId: target.userId,
          detail: { role, active },
          requestId: request.id,
        });
      });
      return { data: { ok: true } };
    },
  );

  app.get(
    '/workspaces',
    { schema: { tags: ['Çalışma alanları'], summary: 'Erişilebilen çalışma alanlarını listeler' } },
    async (request) => {
      const user = requireUser(request);
      const rows = await db
        .select({ workspace: s.workspaces, role: s.workspaceMembers.role })
        .from(s.workspaces)
        .leftJoin(
          s.workspaceMembers,
          and(eq(s.workspaceMembers.workspaceId, s.workspaces.id), eq(s.workspaceMembers.userId, user.id)),
        )
        .where(eq(s.workspaces.organizationId, user.organizationId))
        .orderBy(asc(s.workspaces.createdAt));
      return {
        data: rows
          .filter((row) => user.role !== 'member' || row.role)
          .map((row) => ({ ...row.workspace, role: user.role === 'member' ? row.role : 'admin' })),
      };
    },
  );

  app.post(
    '/workspaces',
    { schema: { tags: ['Çalışma alanları'], summary: 'Çalışma alanı oluşturur', body: z.object({ name }) } },
    async (request, reply) => {
      const admin = requireOrgAdmin(request);
      const [row] = await db
        .insert(s.workspaces)
        .values({ organizationId: admin.organizationId, name: request.body.name })
        .returning();
      if (row)
        await audit(db, admin, {
          organizationId: admin.organizationId,
          workspaceId: row.id,
          action: 'workspace.created',
          targetType: 'workspace',
          targetId: row.id,
          detail: { name: row.name },
          requestId: request.id,
        });
      return reply.code(201).send({ data: row });
    },
  );

  app.patch(
    '/workspaces/:id',
    {
      schema: {
        tags: ['Çalışma alanları'],
        summary: 'Adı, saklama ayarlarını veya arşiv durumunu değiştirir',
        params: idParams,
        body: z.object({
          name: name.optional(),
          retainPayloads: z.boolean().optional(),
          redactKeys: z.array(z.string().trim().min(1).max(64)).max(50).optional(),
          archived: z.boolean().optional(),
        }),
      },
    },
    async (request) => {
      const { archived, ...changes } = request.body;
      const user = archived === undefined ? requireUser(request) : requireOrgAdmin(request);
      await requireWorkspace(db, user, request.params.id, archived === undefined ? 'admin' : 'viewer');
      const values = { ...changes, ...(archived === undefined ? {} : { archivedAt: archived ? new Date() : null }) };
      const [row] = await db
        .update(s.workspaces)
        .set({ ...values, updatedAt: new Date() })
        .where(eq(s.workspaces.id, request.params.id))
        .returning();
      await audit(db, user, {
        organizationId: user.organizationId,
        workspaceId: request.params.id,
        action: archived === undefined ? 'workspace.updated' : archived ? 'workspace.archived' : 'workspace.restored',
        targetType: 'workspace',
        targetId: request.params.id,
        detail: changes,
        requestId: request.id,
      });
      return { data: row };
    },
  );

  app.get(
    '/workspaces/:id/projects',
    { schema: { tags: ['Çalışma alanları'], summary: 'Projeleri listeler', params: idParams } },
    async (request) => {
      await requireWorkspace(db, requireUser(request), request.params.id, 'viewer');
      return {
        data: await db
          .select()
          .from(s.projects)
          .where(eq(s.projects.workspaceId, request.params.id))
          .orderBy(asc(s.projects.name)),
      };
    },
  );

  app.post(
    '/workspaces/:id/projects',
    { schema: { tags: ['Çalışma alanları'], summary: 'Proje oluşturur', params: idParams, body: z.object({ name }) } },
    async (request, reply) => {
      const user = requireUser(request);
      await requireWorkspace(db, user, request.params.id, 'operator');
      const [row] = await db
        .insert(s.projects)
        .values({ workspaceId: request.params.id, name: request.body.name })
        .returning();
      await audit(db, user, {
        organizationId: user.organizationId,
        workspaceId: request.params.id,
        action: 'project.created',
        targetType: 'project',
        targetId: row?.id ?? null,
        detail: { name: request.body.name },
        requestId: request.id,
      });
      return reply.code(201).send({ data: row });
    },
  );

  app.get(
    '/workspaces/:id/members',
    { schema: { tags: ['Çalışma alanları'], summary: 'Üyeleri listeler', params: idParams } },
    async (request) => {
      await requireWorkspace(db, requireUser(request), request.params.id, 'viewer');
      const data = await db
        .select({ userId: s.users.id, name: s.users.name, username: s.users.username, role: s.workspaceMembers.role })
        .from(s.workspaceMembers)
        .innerJoin(s.users, eq(s.users.id, s.workspaceMembers.userId))
        .where(eq(s.workspaceMembers.workspaceId, request.params.id))
        .orderBy(asc(s.users.name));
      return { data };
    },
  );

  app.put(
    '/workspaces/:id/members/:userId',
    {
      schema: {
        tags: ['Çalışma alanları'],
        summary: 'Üye ekler, rolünü değiştirir veya rol null ise çıkarır',
        params: z.object({ id: z.uuid(), userId: z.uuid() }),
        body: z.object({ role: z.enum(['admin', 'operator', 'viewer']).nullable() }),
      },
    },
    async (request) => {
      const admin = requireOrgAdmin(request);
      const { id, userId } = request.params;
      await requireWorkspace(db, admin, id, 'admin');
      const [member] = await db
        .select({ id: s.users.id })
        .from(s.memberships)
        .innerJoin(s.users, eq(s.users.id, s.memberships.userId))
        .where(and(eq(s.memberships.userId, userId), eq(s.memberships.organizationId, admin.organizationId)));
      if (!member) throw notFound('Kullanıcı');
      const { role } = request.body;
      if (role)
        await db
          .insert(s.workspaceMembers)
          .values({ workspaceId: id, userId, role })
          .onConflictDoUpdate({ target: [s.workspaceMembers.workspaceId, s.workspaceMembers.userId], set: { role } });
      else
        await db
          .delete(s.workspaceMembers)
          .where(and(eq(s.workspaceMembers.workspaceId, id), eq(s.workspaceMembers.userId, userId)));
      await audit(db, admin, {
        organizationId: admin.organizationId,
        workspaceId: id,
        action: role ? 'member.updated' : 'member.removed',
        targetType: 'user',
        targetId: userId,
        detail: { role },
        requestId: request.id,
      });
      return { data: { ok: true } };
    },
  );
}
