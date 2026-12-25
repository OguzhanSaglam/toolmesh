import type { Environment, JsonObject, Risk } from '@toolmesh/core';

export interface Workspace {
  id: string;
  name: string;
  role: 'admin' | 'operator' | 'viewer';
  retainPayloads: boolean;
  redactKeys: string[];
  archivedAt: string | null;
}
export interface Me {
  id: string;
  name: string;
  username: string;
  role: 'owner' | 'admin' | 'member';
  authSource: 'local' | 'ldap';
  organization: { name: string };
}
export interface Tool {
  id: string;
  name: string;
  description: string;
  category: string;
  tags: string[];
  risk: Risk;
  idempotent: boolean;
  enabled: boolean;
  version: number;
  reviewedAt: string | null;
  connectionId: string;
  connectionName: string;
  connectionStatus: string;
  providerType: string;
  environment: Environment;
  simulated: boolean;
  authType: string | null;
}
export interface ToolDetail extends Tool {
  inputSchema: JsonObject;
  outputSchema: JsonObject | null;
  versions: { version: number; discoveredAt: string; adapterVersion: string }[];
}
export interface Agent {
  id: string;
  name: string;
  description: string;
  environment: Environment;
  active: boolean;
  projectId: string | null;
  projectName: string | null;
  ratePerMinute: number;
  maxConcurrent: number;
  timeoutMs: number;
  maxPayloadBytes: number;
  grantCount: number;
  lastExecutionAt: string | null;
}

export class RequestError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly details: unknown,
  ) {
    super(message);
  }
}

export const state: { me: Me | null; workspaces: Workspace[]; workspaceId: string } = {
  me: null,
  workspaces: [],
  workspaceId: '',
};

export const stored = {
  get(key: string): string | null {
    try {
      return localStorage.getItem(`toolmesh.${key}`);
    } catch {
      return null;
    }
  },
  set(key: string, value: string) {
    try {
      localStorage.setItem(`toolmesh.${key}`, value);
    } catch {
      return;
    }
  },
};

export const workspace = () => state.workspaces.find((w) => w.id === state.workspaceId);
const LEVEL = { viewer: 0, operator: 1, admin: 2 };
export const can = (role: Workspace['role']) => {
  const current = workspace();
  return current !== undefined && !current.archivedAt && LEVEL[current.role] >= LEVEL[role];
};
export const isOrgAdmin = () => state.me !== null && state.me.role !== 'member';

export async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`/api/v1${path}`, {
      method,
      headers: { 'x-toolmesh-request': '1', ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  } catch {
    throw new RequestError(0, 'NETWORK', 'The server is unreachable. Check your connection.', null);
  }
  const payload = (await response.json().catch(() => null)) as {
    error?: { code: string; message: string; details?: unknown };
  } | null;
  if (!response.ok) {
    if (response.status === 401 && state.me) window.dispatchEvent(new Event('toolmesh:signed-out'));
    const error = payload?.error;
    throw new RequestError(
      response.status,
      error?.code ?? 'UNKNOWN',
      error?.message ?? 'The request could not be completed.',
      error?.details ?? null,
    );
  }
  return payload as T;
}

export const get = async <T>(path: string) => (await request<{ data: T }>('GET', path)).data;
export const send = async <T>(method: string, path: string, body?: unknown) =>
  (await request<{ data: T }>(method, path, body)).data;
export const query = (values: Record<string, string | number | undefined | null>) => {
  const params = new URLSearchParams({ workspaceId: state.workspaceId });
  for (const [key, value] of Object.entries(values))
    if (value !== undefined && value !== null && value !== '') params.set(key, String(value));
  return `?${params}`;
};
