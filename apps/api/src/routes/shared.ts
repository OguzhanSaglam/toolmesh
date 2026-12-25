import { ENVIRONMENTS } from '@toolmesh/core';
import type { FastifyInstance, FastifyBaseLogger, RawServerDefault } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { z } from 'zod';

export type App = FastifyInstance<
  RawServerDefault,
  IncomingMessage,
  ServerResponse,
  FastifyBaseLogger,
  ZodTypeProvider
>;

export const idParams = z.object({ id: z.uuid() });
export const workspaceQuery = z.object({ workspaceId: z.uuid() });
export const pageQuery = z.object({
  cursor: z.string().max(200).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(25),
});
export const name = z.string().trim().min(2).max(100);
export const environment = z.enum(ENVIRONMENTS);
export const jsonInput = z.record(z.string(), z.unknown());

export const isUniqueViolation = (error: unknown): boolean => {
  for (let current = error, depth = 0; current && depth < 4; depth += 1) {
    if ((current as { code?: string }).code === '23505') return true;
    current = (current as { cause?: unknown }).cause;
  }
  return false;
};
