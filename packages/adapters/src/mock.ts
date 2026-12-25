import { setTimeout as sleep } from 'node:timers/promises';
import type { DiscoveredTool, JsonObject, Risk } from '@toolmesh/core';
import { AdapterError, type ProviderAdapter } from './types.ts';

type Handler = (input: JsonObject, context: { attempt: number; signal: AbortSignal }) => Promise<unknown> | unknown;

const object = (properties: JsonObject, required: string[] = []): JsonObject => ({
  type: 'object',
  properties,
  required,
  additionalProperties: false,
});

const DOCS = [
  { id: 'doc-1', title: 'Installation guide', body: 'Steps for a local install with Docker Compose.' },
  { id: 'doc-2', title: 'Policy model', body: 'Deny by default, grants and the approval flow.' },
  { id: 'doc-3', title: 'Connection security', body: 'SSRF protection and credential encryption.' },
];
const CONTACTS = [
  { email: 'alice@example.com', name: 'Alice Miller', company: 'Example Logistics' },
  { email: 'ben@example.com', name: 'Ben Carter', company: 'Example Energy' },
];

function define(
  name: string,
  description: string,
  category: string,
  suggestedRisk: Risk,
  inputSchema: JsonObject,
  handler: Handler,
): { tool: DiscoveredTool; handler: Handler } {
  return {
    tool: {
      key: name,
      name,
      description,
      category,
      tags: ['mock'],
      suggestedRisk,
      idempotent: suggestedRisk === 'read',
      inputSchema,
      outputSchema: null,
      providerSchema: { name },
    },
    handler,
  };
}

const definitions = [
  define(
    'docs.search',
    'Searches text in sample documents.',
    'Knowledge',
    'read',
    object({ query: { type: 'string', minLength: 1, maxLength: 200 } }, ['query']),
    ({ query }) => {
      const text = String(query).toLowerCase();
      const matches = DOCS.filter((d) => `${d.title} ${d.body}`.toLowerCase().includes(text));
      return { matches, total: matches.length };
    },
  ),
  define(
    'crm.lookup_contact',
    'Returns a sample contact by email address.',
    'CRM',
    'read',
    object({ email: { type: 'string', minLength: 3, maxLength: 200 } }, ['email']),
    ({ email }) => ({
      contact: CONTACTS.find((c) => c.email === email) ?? null,
      apiToken: 'demo-token-must-be-hidden',
    }),
  ),
  define(
    'tickets.create',
    'Opens a sample support ticket.',
    'Support',
    'write',
    object(
      {
        title: { type: 'string', minLength: 3, maxLength: 200 },
        priority: { type: 'string', enum: ['low', 'normal', 'high'] },
      },
      ['title'],
    ),
    ({ title, priority }) => ({
      ticketId: `TCK-${String(title).length + 1000}`,
      title,
      priority: priority ?? 'normal',
    }),
  ),
  define(
    'records.delete',
    'Permanently deletes a sample record. No real data is affected.',
    'Data',
    'destructive',
    object({ recordId: { type: 'string', minLength: 1, maxLength: 100 } }, ['recordId']),
    ({ recordId }) => ({ recordId, deleted: true }),
  ),
  define(
    'access.rotate_key',
    'Rotates a sample service key.',
    'Security',
    'privileged',
    object({ service: { type: 'string', minLength: 1, maxLength: 100 } }, ['service']),
    ({ service }) => ({ service, rotated: true, secret: 'demo-secret-must-be-hidden' }),
  ),
  define(
    'jobs.wait',
    'Waits for the given time. Useful for testing timeouts.',
    'Test',
    'read',
    object({ milliseconds: { type: 'integer', minimum: 0, maximum: 60000 } }, ['milliseconds']),
    async ({ milliseconds }, { signal }) => {
      await sleep(Number(milliseconds), undefined, { signal });
      return { waited: milliseconds };
    },
  ),
  define(
    'jobs.unstable',
    'Fails on purpose on the first attempts. Useful for testing retries.',
    'Test',
    'read',
    object({ failures: { type: 'integer', minimum: 0, maximum: 5 } }, ['failures']),
    ({ failures }, { attempt }) => {
      if (attempt <= Number(failures))
        throw new AdapterError('PROVIDER_UNREACHABLE', 'Simulated temporary error.', true);
      return { attempt, recovered: Number(failures) > 0 };
    },
  ),
];

export const mockAdapter: ProviderAdapter = {
  version: '1.0.0',
  validateConnection: () => [],
  async connect(context) {
    return {
      healthCheck: async () => ({ simulated: true, tools: definitions.length }),
      discoverTools: async () => definitions.map((d) => d.tool),
      getToolSchema: async (key) => definitions.find((d) => d.tool.key === key)?.tool.inputSchema ?? null,
      invokeTool: async (tool, input) => {
        const definition = definitions.find((d) => d.tool.key === tool.key);
        if (!definition) throw new AdapterError('TOOL_NOT_FOUND', 'The provider does not have this tool.');
        return definition.handler(input, context);
      },
      close: async () => undefined,
    };
  },
};
