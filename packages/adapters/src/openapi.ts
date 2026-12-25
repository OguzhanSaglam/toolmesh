import type { DiscoveredTool, JsonObject, Risk } from '@toolmesh/core';
import { parse as parseYaml } from 'yaml';
import { z } from 'zod';
import { AdapterError, credentialHeaders, type AdapterContext, type ProviderAdapter } from './types.ts';

const METHODS = ['get', 'post', 'put', 'patch', 'delete'] as const;
const MAX_OPERATIONS = 500;
const FORBIDDEN_HEADERS = new Set(['host', 'authorization', 'cookie', 'content-length', 'connection']);

const operationSchema = z.object({
  method: z.enum(METHODS),
  path: z.string().startsWith('/'),
  baseUrl: z.string(),
  parameters: z.array(z.object({ name: z.string(), in: z.enum(['path', 'query', 'header']) })),
  hasBody: z.boolean(),
});

const isObject = (value: unknown): value is JsonObject =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

export function createResolver(document: JsonObject) {
  let budget = 50_000;
  const lookup = (reference: string): unknown => {
    if (!reference.startsWith('#/'))
      throw new AdapterError('INVALID_SPEC', `External references are not supported: ${reference}`);
    return reference
      .slice(2)
      .split('/')
      .map((part) => part.replace(/~1/g, '/').replace(/~0/g, '~'))
      .reduce<unknown>(
        (node, part) => (isObject(node) && Object.hasOwn(node, part) ? node[part] : undefined),
        document,
      );
  };
  const resolve = (node: unknown, stack: string[] = []): unknown => {
    budget -= 1;
    if (budget < 0) throw new AdapterError('INVALID_SPEC', 'The OpenAPI document is too complex.');
    if (Array.isArray(node)) return node.map((item) => resolve(item, stack));
    if (!isObject(node)) return node;
    if (typeof node.$ref === 'string') {
      if (stack.includes(node.$ref) || stack.length > 12) return {};
      return resolve(lookup(node.$ref), [...stack, node.$ref]);
    }
    return Object.fromEntries(Object.entries(node).map(([key, value]) => [key, resolve(value, stack)]));
  };
  return resolve;
}

const riskFor = (method: string): Risk => (method === 'get' ? 'read' : method === 'delete' ? 'destructive' : 'write');

export function importOperations(document: JsonObject, baseUrl: string): DiscoveredTool[] {
  if (typeof document.openapi !== 'string' || !document.openapi.startsWith('3.'))
    throw new AdapterError('INVALID_SPEC', 'Only OpenAPI 3.x documents are supported.');
  const resolve = createResolver(document);
  const tools: DiscoveredTool[] = [];
  for (const [path, rawItem] of Object.entries(isObject(document.paths) ? document.paths : {})) {
    if (!isObject(rawItem)) continue;
    for (const method of METHODS) {
      if (!isObject(rawItem[method])) continue;
      if (tools.length >= MAX_OPERATIONS) return tools;
      const operation = resolve(rawItem[method]) as JsonObject;
      const shared = resolve(rawItem.parameters ?? []) as unknown[];
      const own = Array.isArray(operation.parameters) ? operation.parameters : [];
      const merged = new Map<string, JsonObject>();
      for (const parameter of [...shared, ...own])
        if (isObject(parameter) && typeof parameter.name === 'string')
          merged.set(`${parameter.in}:${parameter.name}`, parameter);

      const properties: JsonObject = {};
      const required: string[] = [];
      const parameters: { name: string; in: string }[] = [];
      for (const parameter of merged.values()) {
        const name = String(parameter.name);
        if (!['path', 'query', 'header'].includes(String(parameter.in))) continue;
        if (parameter.in === 'header' && FORBIDDEN_HEADERS.has(name.toLowerCase())) continue;
        const schema = isObject(parameter.schema) ? parameter.schema : { type: 'string' };
        properties[name] = parameter.description ? { ...schema, description: parameter.description } : schema;
        if (parameter.required === true || parameter.in === 'path') required.push(name);
        parameters.push({ name, in: String(parameter.in) });
      }
      const requestBody = isObject(operation.requestBody) ? operation.requestBody : null;
      const content = isObject(requestBody?.content) ? requestBody.content : {};
      const jsonBody = content['application/json'];
      if (requestBody && !isObject(jsonBody)) continue;
      if (isObject(jsonBody)) {
        properties.body = isObject(jsonBody.schema) ? jsonBody.schema : { type: 'object' };
        if (requestBody?.required === true) required.push('body');
      }
      const responses = isObject(operation.responses) ? operation.responses : {};
      const success = Object.entries(responses).find(([status]) => /^2/.test(status))?.[1];
      const responseContent =
        isObject(success) && isObject(success.content) ? success.content['application/json'] : null;
      const tags = Array.isArray(operation.tags) ? operation.tags.map(String).slice(0, 5) : [];
      tools.push({
        key: `${method.toUpperCase()} ${path}`,
        name: String(operation.operationId ?? `${method}_${path.replace(/[^A-Za-z0-9]+/g, '_')}`).slice(0, 120),
        description: String(operation.summary ?? operation.description ?? '').slice(0, 2000),
        category: tags[0] ?? 'REST',
        tags: ['rest', ...tags],
        suggestedRisk: riskFor(method),
        idempotent: method === 'get',
        inputSchema: { type: 'object', properties, required, additionalProperties: false },
        outputSchema: isObject(responseContent) && isObject(responseContent.schema) ? responseContent.schema : null,
        providerSchema: { method, path, baseUrl, parameters, hasBody: isObject(jsonBody) },
      });
    }
  }
  return tools;
}

export function buildRequest(operation: z.infer<typeof operationSchema>, input: JsonObject) {
  const base = new URL(operation.baseUrl);
  let path = operation.path;
  const query = new URLSearchParams();
  const headers: Record<string, string> = {};
  for (const parameter of operation.parameters) {
    const value = input[parameter.name];
    if (value === undefined || value === null) continue;
    if (parameter.in === 'path') {
      const text = String(value);
      if (text === '' || text === '.' || text === '..')
        throw new AdapterError('INVALID_INPUT', `Invalid path parameter: ${parameter.name}`);
      path = path.replaceAll(`{${parameter.name}}`, () => encodeURIComponent(text));
    } else if (parameter.in === 'query') {
      for (const item of Array.isArray(value) ? value : [value])
        query.append(parameter.name, typeof item === 'object' ? JSON.stringify(item) : String(item));
    } else headers[parameter.name] = String(value).replace(/[\r\n]/g, ' ');
  }
  const url = new URL(base.origin + base.pathname.replace(/\/$/, '') + path);
  if (url.origin !== base.origin)
    throw new AdapterError('INVALID_INPUT', 'The request address leaves the origin of the connection.');
  url.search = query.toString();
  return { url, headers };
}

async function loadDocument(context: AdapterContext): Promise<JsonObject> {
  const specUrl = context.config.specUrl;
  if (!specUrl) throw new AdapterError('INVALID_SPEC', 'The OpenAPI document address is missing.');
  const sameOrigin = new URL(specUrl).origin === new URL(context.config.endpoint ?? specUrl).origin;
  const response = await context.fetch(specUrl, {
    signal: context.signal,
    headers: {
      accept: 'application/json, application/yaml',
      ...(sameOrigin ? credentialHeaders(context.credential) : {}),
    },
  });
  if (!response.ok)
    throw new AdapterError('INVALID_SPEC', `The OpenAPI document could not be fetched (HTTP ${response.status}).`);
  const text = await response.text();
  let document: unknown;
  try {
    document = text.trimStart().startsWith('{') ? JSON.parse(text) : parseYaml(text, { maxAliasCount: 50 });
  } catch {
    throw new AdapterError('INVALID_SPEC', 'The OpenAPI document could not be read; it must be JSON or YAML.');
  }
  if (!isObject(document)) throw new AdapterError('INVALID_SPEC', 'The OpenAPI document is not valid.');
  return document;
}

export const openApiAdapter: ProviderAdapter = {
  version: '1.0.0',
  validateConnection: (config) => [
    ...(config.specUrl ? [] : ['A REST connection needs an OpenAPI document address.']),
    ...(config.endpoint ? [] : ['A REST connection needs a base API address.']),
  ],
  async connect(context) {
    const baseUrl = context.config.endpoint;
    if (!baseUrl) throw new AdapterError('INVALID_ENDPOINT', 'The base API address is missing.');
    const discoverTools = async () => importOperations(await loadDocument(context), baseUrl);
    return {
      healthCheck: async () => {
        const document = await loadDocument(context);
        const info = isObject(document.info) ? document.info : {};
        return { server: info.title ?? 'REST API', serverVersion: info.version ?? null };
      },
      discoverTools,
      getToolSchema: async (key) => (await discoverTools()).find((t) => t.key === key)?.inputSchema ?? null,
      invokeTool: async (tool, input) => {
        const operation = operationSchema.parse({ ...tool.providerSchema, baseUrl });
        const { url, headers } = buildRequest(operation, input);
        const withBody = operation.hasBody && input.body !== undefined;
        const response = await context.fetch(url, {
          method: operation.method.toUpperCase(),
          signal: context.signal,
          headers: {
            accept: 'application/json',
            ...headers,
            ...(withBody ? { 'content-type': 'application/json' } : {}),
            ...credentialHeaders(context.credential),
          },
          ...(withBody ? { body: JSON.stringify(input.body) } : {}),
        });
        const text = await response.text();
        if (!response.ok)
          throw new AdapterError(
            'PROVIDER_HTTP_ERROR',
            `The provider returned HTTP ${response.status}: ${text.slice(0, 300)}`,
            [408, 429, 502, 503, 504].includes(response.status),
          );
        if (!text) return { status: response.status };
        try {
          return JSON.parse(text) as unknown;
        } catch {
          return { text };
        }
      },
      close: async () => undefined,
    };
  },
};
