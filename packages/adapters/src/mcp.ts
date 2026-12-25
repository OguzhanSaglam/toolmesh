import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import type { DiscoveredTool, JsonObject, Risk } from '@toolmesh/core';
import { AdapterError, credentialHeaders, type ProviderAdapter } from './types.ts';

const MAX_TOOLS = 1000;

function suggestRisk(annotations: { readOnlyHint?: boolean; destructiveHint?: boolean } | undefined): Risk {
  if (annotations?.readOnlyHint) return 'read';
  return annotations?.destructiveHint ? 'destructive' : 'write';
}

export const mcpAdapter: ProviderAdapter = {
  version: '1.0.0',
  validateConnection: (config) => (config.endpoint ? [] : ['An MCP connection needs an endpoint address.']),
  async connect(context) {
    const endpoint = context.config.endpoint;
    if (!endpoint) throw new AdapterError('INVALID_ENDPOINT', 'The MCP endpoint address is missing.');
    const client = new Client({ name: 'toolmesh', version: '0.1.0' });
    const transport = new StreamableHTTPClientTransport(new URL(endpoint), {
      fetch: context.fetch,
      requestInit: { headers: credentialHeaders(context.credential) },
    });
    const options = { signal: context.signal, timeout: context.timeoutMs };
    await client.connect(transport, options);

    const discoverTools = async (): Promise<DiscoveredTool[]> => {
      const tools: DiscoveredTool[] = [];
      let cursor: string | undefined;
      do {
        const page = await client.listTools(cursor ? { cursor } : {}, options);
        for (const tool of page.tools) {
          tools.push({
            key: tool.name,
            name: tool.name,
            description: (tool.description ?? '').slice(0, 2000),
            category: 'MCP',
            tags: ['mcp'],
            suggestedRisk: suggestRisk(tool.annotations),
            idempotent: tool.annotations?.readOnlyHint === true || tool.annotations?.idempotentHint === true,
            inputSchema: tool.inputSchema as JsonObject,
            outputSchema: (tool.outputSchema as JsonObject | undefined) ?? null,
            providerSchema: { name: tool.name },
          });
        }
        cursor = page.nextCursor;
      } while (cursor && tools.length < MAX_TOOLS);
      return tools.slice(0, MAX_TOOLS);
    };

    return {
      healthCheck: async () => {
        await client.ping(options);
        const server = client.getServerVersion();
        return { server: server?.name ?? 'unknown', serverVersion: server?.version ?? null };
      },
      discoverTools,
      getToolSchema: async (key) => (await discoverTools()).find((t) => t.key === key)?.inputSchema ?? null,
      invokeTool: async (tool, input) => {
        const result = await client.callTool({ name: tool.key, arguments: input }, undefined, options);
        const content = Array.isArray(result.content) ? (result.content as { type: string; text?: string }[]) : [];
        if (result.isError) {
          const text = content.find((c) => c.type === 'text')?.text;
          throw new AdapterError('PROVIDER_TOOL_ERROR', text?.slice(0, 500) || 'The MCP tool returned an error.');
        }
        return result.structuredContent ?? { content };
      },
      close: () => client.close(),
    };
  },
};
