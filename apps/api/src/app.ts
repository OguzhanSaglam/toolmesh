import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import cookie from '@fastify/cookie';
import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import staticFiles from '@fastify/static';
import swagger from '@fastify/swagger';
import { sql } from 'drizzle-orm';
import Fastify from 'fastify';
import {
  hasZodFastifySchemaValidationErrors,
  jsonSchemaTransform,
  serializerCompiler,
  validatorCompiler,
  type ZodTypeProvider,
} from 'fastify-type-provider-zod';
import { resolveCaller } from './auth.ts';
import type { Config } from './config.ts';
import { ApiError, type AppContext } from './context.ts';
import type { Db } from './db.ts';
import { governanceRoutes } from './routes/governance.ts';
import { identityRoutes } from './routes/identity.ts';
import { registryRoutes } from './routes/registry.ts';
import { isUniqueViolation, type App } from './routes/shared.ts';
import { workerHealthy } from './worker-client.ts';

export async function buildApp(db: Db, config: Config, options: { logger?: boolean } = {}) {
  const app = Fastify({
    logger: options.logger ? { redact: ['req.headers.authorization', 'req.headers.cookie'] } : false,
    trustProxy: config.TRUST_PROXY,
    bodyLimit: 1_100_000,
    genReqId: () => `req_${crypto.randomUUID()}`,
  }).withTypeProvider<ZodTypeProvider>();
  const context: AppContext = { db, config, log: app.log };

  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);
  app.setErrorHandler((error: Error & { statusCode?: number }, request, reply) => {
    const send = (status: number, code: string, message: string, details?: unknown) =>
      reply
        .code(status)
        .send({ error: { code, message, requestId: request.id, ...(details === undefined ? {} : { details }) } });
    if (error instanceof ApiError) return send(error.statusCode, error.code, error.message, error.details);
    if (hasZodFastifySchemaValidationErrors(error))
      return send(
        400,
        'VALIDATION_FAILED',
        'The request is not valid.',
        error.validation.map((v) => ({ path: v.instancePath, message: v.message })),
      );
    if (isUniqueViolation(error)) return send(409, 'ALREADY_EXISTS', 'A record with this name already exists.');
    if (error.statusCode === 429) return send(429, 'TOO_MANY_REQUESTS', 'Too many requests. Wait a moment.');
    if (error.statusCode === 413) return send(413, 'PAYLOAD_TOO_LARGE', 'The request body is too large.');
    if (error.statusCode && error.statusCode < 500)
      return send(error.statusCode, 'BAD_REQUEST', 'The request could not be processed.');
    request.log.error({ err: error }, 'Unexpected error');
    return send(500, 'INTERNAL_ERROR', 'Something went wrong on the server.');
  });

  await app.register(helmet, {
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'", "'unsafe-inline'"],
        imgSrc: ["'self'", 'data:'],
        frameAncestors: ["'none'"],
        upgradeInsecureRequests: config.COOKIE_SECURE ? [] : null,
      },
    },
    strictTransportSecurity: config.COOKIE_SECURE,
  });
  await app.register(cookie);
  await app.register(rateLimit, {
    max: config.API_RATE_LIMIT_PER_MINUTE,
    timeWindow: '1 minute',
    allowList: (request) => !request.url.startsWith('/api/'),
  });
  await app.register(swagger, {
    openapi: {
      openapi: '3.1.0',
      info: { title: 'ToolMesh API', version: '0.3.0', license: { name: 'MIT' } },
      components: {
        securitySchemes: {
          agentKey: { type: 'http', scheme: 'bearer' },
          session: { type: 'apiKey', in: 'cookie', name: 'tm_session' },
        },
      },
      security: [{ agentKey: [] }, { session: [] }],
    },
    transform: jsonSchemaTransform,
  });

  app.decorateRequest('caller', null);
  app.get('/health/live', { schema: { hide: true } }, async () => ({ status: 'ok' }));
  app.get('/health/ready', { schema: { hide: true } }, async (_request, reply) => {
    const database = await db.execute(sql`select 1`).then(
      () => true,
      () => false,
    );
    const worker = await workerHealthy(config);
    return reply
      .code(database && worker ? 200 : 503)
      .send({ status: database && worker ? 'ok' : 'degraded', database, worker });
  });

  await app.register(
    async (scope) => {
      const api = scope.withTypeProvider<ZodTypeProvider>() as App;
      api.addHook('onRequest', async (request) => {
        if (request.routeOptions.url === '/api/v1/auth/login') return;
        request.caller = await resolveCaller(context, request);
        if (!request.caller && request.headers.authorization)
          throw new ApiError(401, 'INVALID_API_KEY', 'The API key is invalid, expired or revoked.');
      });
      api.get('/openapi.json', { schema: { hide: true } }, async () => app.swagger());
      identityRoutes(api, context);
      registryRoutes(api, context);
      governanceRoutes(api, context);
    },
    { prefix: '/api/v1' },
  );

  const root = resolve(config.WEB_ROOT);
  const hasWeb = existsSync(resolve(root, 'index.html'));
  if (hasWeb) await app.register(staticFiles, { root, wildcard: false });
  app.setNotFoundHandler((request, reply) => {
    const isPage = request.method === 'GET' && !request.url.startsWith('/api/') && !/\.\w+($|\?)/.test(request.url);
    if (hasWeb && isPage) return reply.sendFile('index.html');
    return reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'Address not found.', requestId: request.id } });
  });
  return { app, context };
}
