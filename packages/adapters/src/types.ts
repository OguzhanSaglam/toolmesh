import type { ConnectionConfig, Credential, DiscoveredTool, JsonObject } from '@toolmesh/core';
import type { GuardedFetch } from './net.ts';

export interface AdapterContext {
  config: ConnectionConfig;
  credential: Credential | null;
  fetch: GuardedFetch;
  signal: AbortSignal;
  timeoutMs: number;
  attempt: number;
}

export interface ToolReference {
  key: string;
  providerSchema: JsonObject;
}

export interface ProviderSession {
  healthCheck(): Promise<JsonObject>;
  discoverTools(): Promise<DiscoveredTool[]>;
  getToolSchema(toolKey: string): Promise<JsonObject | null>;
  invokeTool(tool: ToolReference, input: JsonObject): Promise<unknown>;
  close(): Promise<void>;
}

export interface ProviderAdapter {
  version: string;
  validateConnection(config: ConnectionConfig): string[];
  connect(context: AdapterContext): Promise<ProviderSession>;
}

export class AdapterError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly retryable = false,
  ) {
    super(message);
  }
}

export function credentialHeaders(credential: Credential | null): Record<string, string> {
  if (!credential) return {};
  if (credential.type === 'bearer') return { authorization: `Bearer ${credential.token}` };
  if (credential.type === 'header') return { [credential.name]: credential.value };
  return {
    authorization: `Basic ${Buffer.from(`${credential.username}:${credential.password}`).toString('base64')}`,
  };
}
