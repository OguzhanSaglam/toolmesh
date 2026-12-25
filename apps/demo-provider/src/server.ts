import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import Fastify from 'fastify';
import { z } from 'zod';

const ITEMS = [
  { id: 'vm-01', name: 'web-01', state: 'running' },
  { id: 'vm-02', name: 'db-01', state: 'running' },
  { id: 'vm-03', name: 'batch-01', state: 'stopped' },
];

function createMcpServer() {
  const server = new McpServer({ name: 'toolmesh-demo-mcp', version: '1.0.0' });
  server.registerTool(
    'inventory.list',
    { description: 'Lists the demo server inventory.', annotations: { readOnlyHint: true }, inputSchema: {} },
    async () => ({ content: [{ type: 'text', text: JSON.stringify(ITEMS) }], structuredContent: { items: ITEMS } }),
  );
  server.registerTool(
    'text.count',
    {
      description: 'Counts the words in a text.',
      annotations: { readOnlyHint: true },
      inputSchema: { text: z.string().max(5000) },
    },
    async ({ text }) => {
      const words = text.trim().split(/\s+/).filter(Boolean).length;
      return { content: [{ type: 'text', text: String(words) }], structuredContent: { words } };
    },
  );
  return server;
}

const spec = (origin: string) => ({
  openapi: '3.1.0',
  info: { title: 'ToolMesh Demo REST', version: '1.0.0' },
  servers: [{ url: `${origin}/rest` }],
  paths: {
    '/servers': {
      get: {
        operationId: 'listServers',
        summary: 'Lists demo servers.',
        tags: ['Inventory'],
        parameters: [{ name: 'state', in: 'query', schema: { type: 'string', enum: ['running', 'stopped'] } }],
        responses: { 200: { description: 'OK', content: { 'application/json': { schema: { type: 'object' } } } } },
      },
    },
    '/servers/{serverId}': {
      parameters: [{ name: 'serverId', in: 'path', required: true, schema: { type: 'string' } }],
      get: {
        operationId: 'getServer',
        summary: 'Returns one demo server.',
        tags: ['Inventory'],
        responses: { 200: { description: 'OK' } },
      },
      delete: {
        operationId: 'deleteServer',
        summary: 'Demo delete operation. No data changes.',
        tags: ['Inventory'],
        responses: { 200: { description: 'OK' } },
      },
    },
    '/notes': {
      post: {
        operationId: 'createNote',
        summary: 'Creates a demo note.',
        tags: ['Notes'],
        requestBody: {
          required: true,
          content: { 'application/json': { schema: { $ref: '#/components/schemas/Note' } } },
        },
        responses: { 201: { description: 'Created' } },
      },
    },
  },
  components: {
    schemas: {
      Note: { type: 'object', required: ['text'], properties: { text: { type: 'string', minLength: 1 } } },
    },
  },
});

export function buildDemoProvider(options: { token: string }) {
  const app = Fastify({ bodyLimit: 256 * 1024 });
  app.get('/health', async () => ({ status: 'ok' }));
  app.get('/openapi.json', async (request) => spec(`http://${request.headers.host}`));
  app.get('/redirect', async (_request, reply) => reply.redirect('http://169.254.169.254/latest/meta-data'));

  app.register(async (scope) => {
    scope.addHook('onRequest', async (request, reply) => {
      if (request.headers.authorization !== `Bearer ${options.token}`)
        return reply.code(401).send({ message: 'The demo token is not valid' });
    });
    scope.get<{ Querystring: { state?: string } }>('/rest/servers', async (request) => ({
      items: ITEMS.filter((item) => !request.query.state || item.state === request.query.state),
      receivedAuthorization: request.headers.authorization,
    }));
    scope.get<{ Params: { id: string } }>('/rest/servers/:id', async (request, reply) => {
      const item = ITEMS.find((entry) => entry.id === request.params.id);
      return item ?? reply.code(404).send({ message: 'Server not found' });
    });
    scope.delete<{ Params: { id: string } }>('/rest/servers/:id', async (request) => ({
      id: request.params.id,
      simulated: true,
    }));
    scope.post('/rest/notes', async (request, reply) => reply.code(201).send({ id: 'note-1', note: request.body }));
  });

  app.post('/mcp', async (request, reply) => {
    const server = createMcpServer();
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
    reply.raw.on('close', () => void transport.close().then(() => server.close()));
    await server.connect(transport as Parameters<typeof server.connect>[0]);
    reply.hijack();
    await transport.handleRequest(request.raw, reply.raw, request.body);
  });
  app.get('/mcp', async (_request, reply) => reply.code(405).send());
  return app;
}
