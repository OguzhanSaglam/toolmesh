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
  { id: 'doc-1', title: 'Kurulum rehberi', body: 'Docker Compose ile yerel kurulum adımları.' },
  { id: 'doc-2', title: 'Politika modeli', body: 'Varsayılan ret, yetkiler ve onay akışı.' },
  { id: 'doc-3', title: 'Bağlantı güvenliği', body: 'SSRF koruması ve kimlik bilgisi şifreleme.' },
];
const CONTACTS = [
  { email: 'ayse@example.com', name: 'Ayşe Demir', company: 'Örnek Lojistik' },
  { email: 'mert@example.com', name: 'Mert Kaya', company: 'Örnek Enerji' },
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
    'Örnek belgelerde metin arar.',
    'Bilgi',
    'read',
    object({ query: { type: 'string', minLength: 1, maxLength: 200 } }, ['query']),
    ({ query }) => {
      const text = String(query).toLocaleLowerCase('tr');
      const matches = DOCS.filter((d) => `${d.title} ${d.body}`.toLocaleLowerCase('tr').includes(text));
      return { matches, total: matches.length };
    },
  ),
  define(
    'crm.lookup_contact',
    'E-posta adresine göre örnek kişi kaydı getirir.',
    'CRM',
    'read',
    object({ email: { type: 'string', minLength: 3, maxLength: 200 } }, ['email']),
    ({ email }) => ({ contact: CONTACTS.find((c) => c.email === email) ?? null, apiToken: 'demo-token-gizlenmeli' }),
  ),
  define(
    'tickets.create',
    'Örnek destek kaydı açar.',
    'Destek',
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
    'Örnek kaydı kalıcı olarak siler. Gerçek veri etkilenmez.',
    'Veri',
    'destructive',
    object({ recordId: { type: 'string', minLength: 1, maxLength: 100 } }, ['recordId']),
    ({ recordId }) => ({ recordId, deleted: true }),
  ),
  define(
    'access.rotate_key',
    'Örnek servis anahtarını yeniler.',
    'Güvenlik',
    'privileged',
    object({ service: { type: 'string', minLength: 1, maxLength: 100 } }, ['service']),
    ({ service }) => ({ service, rotated: true, secret: 'demo-secret-gizlenmeli' }),
  ),
  define(
    'jobs.wait',
    'Belirtilen süre kadar bekler. Zaman aşımı denemeleri içindir.',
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
    'İlk denemelerde bilerek hata verir. Yeniden deneme testleri içindir.',
    'Test',
    'read',
    object({ failures: { type: 'integer', minimum: 0, maximum: 5 } }, ['failures']),
    ({ failures }, { attempt }) => {
      if (attempt <= Number(failures))
        throw new AdapterError('PROVIDER_UNREACHABLE', 'Simüle edilmiş geçici hata.', true);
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
        if (!definition) throw new AdapterError('TOOL_NOT_FOUND', 'Araç sağlayıcıda bulunamadı.');
        return definition.handler(input, context);
      },
      close: async () => undefined,
    };
  },
};
