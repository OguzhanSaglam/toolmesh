export * from './types.ts';
export * from './net.ts';
export { mockAdapter } from './mock.ts';
export { mcpAdapter } from './mcp.ts';
export { buildRequest, openApiAdapter } from './openapi.ts';
import type { ProviderType } from '@toolmesh/core';
import { mcpAdapter } from './mcp.ts';
import { mockAdapter } from './mock.ts';
import { openApiAdapter } from './openapi.ts';
import type { ProviderAdapter } from './types.ts';

export const adapters: Record<ProviderType, ProviderAdapter> = {
  mock: mockAdapter,
  mcp_http: mcpAdapter,
  openapi: openApiAdapter,
};
