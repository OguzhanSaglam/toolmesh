import type {
  ConnectionConfig,
  ConnectionStatus,
  Credential,
  Environment,
  JsonObject,
  ProviderType,
} from '@toolmesh/core';
import { h } from '../dom.ts';
import { navigate } from '../router.ts';
import { can, get, query, request, send, state, type Agent, type Tool, type ToolDetail } from '../state.ts';
import {
  ago,
  AUTH_LABEL,
  button,
  confirmAction,
  dateTime,
  dialog,
  empty,
  enabled,
  ENV_LABEL,
  field,
  form,
  heading,
  json,
  load,
  messageOf,
  panel,
  PROVIDER_LABEL,
  readForm,
  risk,
  RISK_LABEL,
  sampleInput,
  secretDialog,
  status,
  table,
  tag,
  toast,
  type Field,
  type Values,
} from '../ui.ts';
import { adminButton, editTool, executionTable, testTool, type ExecutionRow } from './common.ts';

export interface ConnectionRow {
  id: string;
  name: string;
  providerType: ProviderType;
  environment: Environment;
  config: ConnectionConfig;
  status: ConnectionStatus;
  statusDetail: string | null;
  simulated: boolean;
  credentialType: string | null;
  credentialRotatedAt: string | null;
  lastCheckedAt: string | null;
  toolCount: number;
  enabledCount: number;
}
interface Discovery {
  added: number;
  changed: number;
  unchanged: number;
  missing: number;
  rejected: string[];
}

const envField = (value = 'development'): Field => ({
  name: 'environment',
  label: 'Ortam',
  type: 'select',
  value,
  options: Object.entries(ENV_LABEL),
});
const discoveryText = (d: Discovery) =>
  `${d.added} yeni, ${d.changed} değişen, ${d.unchanged} aynı araç${d.missing ? `, ${d.missing} araç artık yok` : ''}${d.rejected.length ? `, ${d.rejected.length} araç şeması nedeniyle alınmadı` : ''}`;

export function catalog(params: URLSearchParams) {
  const results = h('div');
  const filters = h('form', { class: 'filters', 'aria-label': 'Filtreler' });
  let list = true;
  let timer = 0;
  const option = (value: string, label: string) => h('option', { value }, label);
  const category = h('select', { name: 'category', 'aria-label': 'Kategori' }, option('', 'Tüm kategoriler'));
  filters.append(
    h('input', {
      type: 'search',
      name: 'search',
      placeholder: 'Ad, açıklama, sağlayıcı veya etiket ara',
      'aria-label': 'Araç ara',
      value: params.get('search') ?? '',
    }),
    category,
    h(
      'select',
      { name: 'providerType', 'aria-label': 'Sağlayıcı türü' },
      option('', 'Tüm sağlayıcılar'),
      Object.entries(PROVIDER_LABEL).map(([v, l]) => option(v, l)),
    ),
    h(
      'select',
      { name: 'risk', 'aria-label': 'Risk' },
      option('', 'Tüm riskler'),
      Object.entries(RISK_LABEL).map(([v, l]) => option(v, l)),
    ),
    h(
      'select',
      { name: 'enabled', 'aria-label': 'Durum' },
      option('', 'Tüm durumlar'),
      option('true', 'Etkin'),
      h('option', { value: 'false', selected: params.get('enabled') === 'false' }, 'İnceleme bekleyen'),
    ),
  );
  const open = (tool: Tool) => () => void toolDialog(tool.id, render);
  const actions = (tool: Tool) =>
    h(
      'div',
      { class: 'row' },
      button('Ayrıntı', open(tool)),
      tool.enabled
        ? can('operator') && button('Sına', () => testTool(tool), { kind: 'ghost' })
        : adminButton('İncele ve etkinleştir', () => editTool(tool, render), 'primary'),
    );
  const render = () =>
    results.replaceChildren(
      load(async () => {
        const values = readForm(filters);
        const tools = await get<Tool[]>(`/catalog/tools${query(values as Record<string, string>)}`);
        if (category.options.length === 1)
          category.append(...[...new Set(tools.map((t) => t.category))].sort().map((c) => option(c, c)));
        const none = empty(
          'Eşleşen araç yok',
          'Filtreleri değiştirin veya bir bağlantıdan araç keşfedin.',
          h('a', { class: 'button', href: '/connections' }, 'Bağlantılara git'),
        );
        if (!tools.length) return none;
        if (list)
          return h(
            'div',
            {},
            [...new Set(tools.map((t) => t.connectionId))].map((id) => {
              const own = tools.filter((t) => t.connectionId === id);
              const first = own[0] as Tool;
              return h(
                'section',
                { class: 'group stack tight' },
                h(
                  'div',
                  { class: 'row between' },
                  h('div', { class: 'row' }, h('h2', {}, first.connectionName), status(first.connectionStatus)),
                  h(
                    'span',
                    { class: 'small muted' },
                    `${PROVIDER_LABEL[first.providerType]}, ${ENV_LABEL[first.environment].toLocaleLowerCase('tr')}${first.simulated ? ', simülasyon' : ''}, ${first.authType ? (AUTH_LABEL[first.authType] ?? '').toLocaleLowerCase('tr') : 'kimlik doğrulama yok'}`,
                  ),
                ),
                table(
                  own,
                  [
                    {
                      label: 'Araç',
                      nowrap: false,
                      cell: (t) =>
                        h(
                          'span',
                          {},
                          h('button', { class: 'link', type: 'button', onclick: open(t) }, t.name),
                          h('span', { class: 'hint', style: 'display:block' }, t.description),
                        ),
                    },
                    { label: 'Kategori', cell: (t) => t.category },
                    { label: 'Risk', cell: (t) => risk(t.risk) },
                    { label: 'Durum', cell: (t) => enabled(t.enabled) },
                    { label: '', cell: actions },
                  ],
                  none,
                ),
              );
            }),
          );
        return h(
          'div',
          { class: 'tiles' },
          tools.map((t) =>
            h(
              'article',
              { class: 'tile' },
              h('div', { class: 'row between' }, h('h3', { class: 'mono' }, t.name), enabled(t.enabled)),
              h('p', { class: 'muted' }, t.description || 'Açıklama yok.'),
              h(
                'div',
                { class: 'row' },
                risk(t.risk),
                tag(t.connectionName),
                tag(t.category),
                t.simulated && tag('Simülasyon'),
              ),
              h(
                'div',
                { class: 'small muted' },
                t.authType ? `Kimlik doğrulama: ${AUTH_LABEL[t.authType] ?? t.authType}` : 'Kimlik doğrulama yok',
              ),
              actions(t),
            ),
          ),
        );
      }),
    );
  filters.addEventListener('submit', (event) => event.preventDefault());
  filters.addEventListener('input', () => {
    clearTimeout(timer);
    timer = window.setTimeout(render, 250);
  });
  render();
  const toggle = h('button', { type: 'button' }, 'Kart görünümü');
  toggle.addEventListener('click', () => {
    list = !list;
    toggle.textContent = list ? 'Kart görünümü' : 'Liste görünümü';
    render();
  });
  return [
    heading('Araç kataloğu', 'Bağlantılardan keşfedilen tüm araçlar. Yeni araçlar incelenene kadar kapalıdır.', toggle),
    filters,
    results,
  ];
}

async function toolDialog(id: string, refresh: () => void) {
  const tool = await get<ToolDetail>(`/catalog/tools/${id}`);
  dialog(
    tool.name,
    (close) =>
      h(
        'div',
        { class: 'stack' },
        h('p', {}, tool.description || 'Açıklama yok.'),
        h(
          'div',
          { class: 'row' },
          enabled(tool.enabled),
          risk(tool.risk),
          tag(ENV_LABEL[tool.environment]),
          tool.simulated && tag('Simülasyon'),
          status(tool.connectionStatus),
        ),
        h(
          'dl',
          {},
          Object.entries({
            Bağlantı: `${tool.connectionName} (${PROVIDER_LABEL[tool.providerType]})`,
            'Kimlik doğrulama': tool.authType ? (AUTH_LABEL[tool.authType] ?? tool.authType) : 'Yok',
            Çağrı:
              tool.risk === 'destructive' || tool.risk === 'privileged'
                ? 'Her zaman insan onayı gerekir'
                : 'Yetki verilen agentlar çağırabilir',
            Tekrar: tool.idempotent ? 'Tekrar çalıştırmak güvenli' : 'Otomatik tekrar edilmez',
            Sürüm: `v${tool.version}, ${dateTime(tool.versions[0]?.discoveredAt)}`,
          }).flatMap(([label, value]) => [h('dt', {}, label), h('dd', {}, value)]),
        ),
        h('div', { class: 'stack tight' }, h('h3', {}, 'Örnek girdi'), json(sampleInput(tool.inputSchema))),
        h('details', {}, h('summary', {}, 'Girdi şeması'), json(tool.inputSchema)),
        h(
          'details',
          {},
          h('summary', {}, 'Çıktı şeması'),
          tool.outputSchema
            ? json(tool.outputSchema)
            : h('p', { class: 'muted' }, 'Sağlayıcı çıktı şeması bildirmedi.'),
        ),
        h(
          'div',
          { class: 'row' },
          can('operator') && tool.enabled && button('Aracı sına', () => testTool(tool), { kind: 'primary' }),
          adminButton(tool.enabled ? 'Ayarları düzenle' : 'İncele ve etkinleştir', () => {
            close();
            void editTool(tool, refresh);
          }),
        ),
      ),
    { wide: true },
  );
}

const credentialFields = (type: string): Field[] =>
  type === 'bearer'
    ? [{ name: 'token', label: 'Belirteç', type: 'password', required: true }]
    : type === 'header'
      ? [
          { name: 'headerName', label: 'Başlık adı', value: 'X-API-Key', required: true },
          { name: 'headerValue', label: 'Başlık değeri', type: 'password', required: true },
        ]
      : type === 'basic'
        ? [
            { name: 'username', label: 'Kullanıcı adı', required: true },
            { name: 'password', label: 'Parola', type: 'password', required: true },
          ]
        : [];
const readCredential = (v: Values): Credential | null =>
  v.authType === 'bearer'
    ? { type: 'bearer', token: String(v.token) }
    : v.authType === 'header'
      ? { type: 'header', name: String(v.headerName), value: String(v.headerValue) }
      : v.authType === 'basic'
        ? { type: 'basic', username: String(v.username), password: String(v.password) }
        : null;
function credentialEditor() {
  const box = h('div', { class: 'form' });
  const chooser = field({
    name: 'authType',
    label: 'Kimlik doğrulama',
    type: 'select',
    value: 'none',
    options: [['none', 'Yok'], ...Object.entries(AUTH_LABEL)],
  });
  chooser.addEventListener('change', (event) =>
    box.replaceChildren(...credentialFields((event.target as HTMLSelectElement).value).map(field)),
  );
  return h(
    'div',
    { class: 'form' },
    chooser,
    box,
    h('p', { class: 'hint' }, 'Kimlik bilgisi şifrelenerek saklanır ve bir daha gösterilmez.'),
  );
}

const STEPS = ['Tür', 'Adres', 'Kimlik', 'Sınama', 'Araçlar'];
function connectionWizard(done: () => void) {
  const draft: { type: ProviderType; name: string; environment: string; config: ConnectionConfig; id: string | null } =
    { type: 'mcp_http', name: '', environment: 'development', config: {}, id: null };
  const body = h('div');
  const show = (step: number, content: Node) =>
    body.replaceChildren(
      h(
        'ol',
        { class: 'steps' },
        STEPS.map((label, index) => h('li', { 'aria-current': index === step ? 'step' : undefined }, label)),
      ),
      content,
    );
  const back = (action: () => void) => [button('Geri', action, { kind: 'ghost' })];

  const typeStep = () => {
    const choice = (value: string, title: string, text: string, disabled = false) =>
      h(
        'label',
        { class: 'choice' },
        h('input', { type: 'radio', name: 'type', value, checked: value === draft.type, disabled }),
        h('span', {}, h('b', {}, title), h('span', { class: 'hint', style: 'display:block' }, text)),
      );
    show(
      0,
      form(
        [
          choice('mcp_http', 'MCP Streamable HTTP', 'Uzak MCP sunucusu.'),
          choice('openapi', 'REST / OpenAPI', 'OpenAPI 3.x belgesi olan bir API.'),
          choice('mock', 'Yerel mock', 'Ağ kullanmayan simülasyon araçları.'),
          choice('stdio', 'MCP stdio', 'Desteklenmiyor. Ayrı ve izole bir süreç gerektirir, yol haritasında.', true),
          choice('sse', 'MCP SSE (eski)', 'Desteklenmiyor. Sunucuyu Streamable HTTP ile yayınlayın.', true),
        ],
        'Devam',
        async (values) => {
          draft.type = values.type as ProviderType;
          addressStep();
        },
      ),
    );
  };
  const addressStep = () => {
    const fields: Field[] = [
      { name: 'name', label: 'Bağlantı adı', value: draft.name, required: true, minlength: 2 },
      ...(draft.id ? [] : [envField(draft.environment)]),
      ...(draft.type === 'openapi'
        ? [
            {
              name: 'specUrl',
              label: 'OpenAPI belge adresi',
              type: 'url' as const,
              value: draft.config.specUrl ?? '',
              required: true,
              hint: 'JSON veya YAML.',
            },
          ]
        : []),
      ...(draft.type === 'mock'
        ? []
        : [
            {
              name: 'endpoint',
              label: draft.type === 'openapi' ? 'Temel API adresi' : 'MCP uç noktası',
              type: 'url' as const,
              value: draft.config.endpoint ?? '',
              required: true,
              hint: 'İç ağ adresleri için yönetici OUTBOUND_ALLOWLIST tanımlamalıdır.',
            },
          ]),
    ];
    show(
      1,
      form(
        fields,
        'Devam',
        async (values) => {
          draft.name = String(values.name);
          draft.environment = String(values.environment ?? draft.environment);
          draft.config =
            draft.type === 'mock'
              ? {}
              : {
                  endpoint: String(values.endpoint),
                  ...(draft.type === 'openapi' ? { specUrl: String(values.specUrl) } : {}),
                };
          if (draft.type === 'mock') await save(null);
          else authStep();
        },
        draft.id ? [] : back(typeStep),
      ),
    );
  };
  const save = async (credential: Credential | null) => {
    if (draft.id) {
      await send('PATCH', `/connections/${draft.id}`, { name: draft.name, config: draft.config });
      if (credential) await send('PUT', `/connections/${draft.id}/credential`, { credential });
    } else {
      const row = await send<{ id: string }>('POST', '/connections', {
        workspaceId: state.workspaceId,
        name: draft.name,
        providerType: draft.type,
        environment: draft.environment,
        config: draft.config,
        credential,
      });
      draft.id = row.id;
    }
    testStep();
  };
  const authStep = () =>
    show(
      2,
      form([credentialEditor()], 'Kaydet ve sına', (values) => save(readCredential(values)), back(addressStep)),
    );
  const testStep = () =>
    show(
      3,
      load(async () => {
        const outcome = await send<{ ok: boolean; detail: string | null; info: JsonObject | null }>(
          'POST',
          `/connections/${draft.id}/test`,
        );
        done();
        if (outcome.ok)
          return h(
            'div',
            { class: 'stack' },
            h(
              'p',
              { class: 'notice ok' },
              `Bağlantı çalışıyor. ${outcome.info?.server ? `Sunucu: ${String(outcome.info.server)}` : ''}`,
            ),
            h(
              'div',
              {},
              button('Araçları keşfet', () => toolStep(), { kind: 'primary' }),
            ),
          );
        return h(
          'div',
          { class: 'stack' },
          h('p', { class: 'notice bad' }, h('b', {}, 'Bağlantı kurulamadı. '), outcome.detail ?? ''),
          h('p', { class: 'muted' }, 'Bağlantı kaydedildi ancak bağlanana kadar kullanılamaz.'),
          h(
            'div',
            { class: 'row' },
            button('Yeniden sına', testStep, { kind: 'primary' }),
            button('Adresi düzenle', addressStep),
          ),
        );
      }),
    );
  const toolStep = async () => {
    const discovery = await send<Discovery>('POST', `/connections/${draft.id}/discover`);
    const tools = await get<Tool[]>(`/catalog/tools${query({ connectionId: draft.id })}`);
    done();
    show(
      4,
      form(
        [
          h(
            'p',
            {},
            `${discoveryText(discovery)}. Etkinleştirmek istediklerinizi seçin. Risk seviyelerini daha sonra katalogdan değiştirebilirsiniz.`,
          ),
          ...tools.map((t) =>
            h(
              'label',
              { class: 'choice' },
              h('input', { type: 'checkbox', name: t.id, checked: t.risk === 'read' }),
              h(
                'span',
                { class: 'stack', style: 'gap:2px' },
                h('b', { class: 'mono' }, t.name),
                h('span', { class: 'hint' }, t.description),
                risk(t.risk),
              ),
            ),
          ),
        ],
        'Seçilenleri etkinleştir',
        async (values) => {
          const chosen = tools.filter((t) => values[t.id]);
          for (const tool of chosen) await send('PATCH', `/catalog/tools/${tool.id}`, { enabled: true });
          toast(`${chosen.length} araç etkinleştirildi`);
          modal.close();
          done();
        },
      ),
    );
  };
  typeStep();
  const modal = dialog('Bağlantı ekle', () => body);
}

export function connections(params: URLSearchParams) {
  const body = h('div');
  const act = async (task: () => Promise<string>) => {
    try {
      toast(await task());
    } catch (error) {
      toast(messageOf(error), 'bad');
    }
    render();
  };
  const manage = (c: ConnectionRow) =>
    dialog(c.name, (close) =>
      h(
        'div',
        { class: 'stack' },
        c.statusDetail && h('p', { class: 'notice bad' }, c.statusDetail),
        h(
          'dl',
          {},
          Object.entries({
            Tür: PROVIDER_LABEL[c.providerType],
            Ortam: ENV_LABEL[c.environment],
            Uç: c.config.endpoint ?? 'Ağ kullanmaz',
            ...(c.config.specUrl ? { Belge: c.config.specUrl } : {}),
            'Kimlik bilgisi': c.credentialType
              ? `${AUTH_LABEL[c.credentialType]}, ${dateTime(c.credentialRotatedAt)}`
              : 'Yok',
          }).flatMap(([label, value]) => [h('dt', {}, label), h('dd', {}, value)]),
        ),
        can('admin') &&
          h(
            'div',
            { class: 'stack' },
            c.providerType !== 'mock' && c.status !== 'disabled'
              ? h(
                  'details',
                  {},
                  h('summary', {}, 'Kimlik bilgisini yenile'),
                  h(
                    'div',
                    { style: 'margin-top:12px' },
                    form([credentialEditor()], 'Yenile', async (values) => {
                      await send('PUT', `/connections/${c.id}/credential`, { credential: readCredential(values) });
                      close();
                      toast('Kimlik bilgisi yenilendi');
                      render();
                    }),
                  ),
                )
              : null,
            c.providerType !== 'mock'
              ? h(
                  'details',
                  {},
                  h('summary', {}, 'Adresi değiştir'),
                  h(
                    'div',
                    { style: 'margin-top:12px' },
                    form(
                      [
                        h('p', { class: 'hint' }, 'Güvenlik için adres değişince kayıtlı kimlik bilgisi silinir.'),
                        ...(c.providerType === 'openapi'
                          ? [
                              {
                                name: 'specUrl',
                                label: 'OpenAPI belge adresi',
                                type: 'url' as const,
                                value: c.config.specUrl ?? '',
                                required: true,
                              },
                            ]
                          : []),
                        {
                          name: 'endpoint',
                          label: 'Uç nokta',
                          type: 'url',
                          value: c.config.endpoint ?? '',
                          required: true,
                        },
                      ],
                      'Adresi kaydet',
                      async (values) => {
                        await send('PATCH', `/connections/${c.id}`, { config: values });
                        close();
                        toast('Adres kaydedildi. Bağlantıyı yeniden sınayın.');
                        render();
                      },
                    ),
                  ),
                )
              : null,
            h(
              'div',
              {},
              c.status === 'disabled'
                ? button('Yeniden aç', async () => {
                    await send('PATCH', `/connections/${c.id}`, { disabled: false });
                    close();
                    render();
                  })
                : button(
                    'Devre dışı bırak',
                    () =>
                      confirmAction(
                        'Bağlantı devre dışı bırakılsın mı?',
                        `${c.enabledCount} etkin aracın tüm çağrıları reddedilir. Bağlantıyı sonra yeniden açabilirsiniz.`,
                        'Devre dışı bırak',
                        async () => {
                          await send('PATCH', `/connections/${c.id}`, { disabled: true });
                          close();
                          render();
                        },
                      ),
                    { kind: 'danger' },
                  ),
            ),
          ),
      ),
    );
  const render = () =>
    body.replaceChildren(
      load(async () =>
        table(
          await get<ConnectionRow[]>(`/connections${query({})}`),
          [
            {
              label: 'Bağlantı',
              cell: (c) =>
                h(
                  'span',
                  { class: 'row' },
                  h('button', { class: 'link', type: 'button', onclick: () => manage(c) }, c.name),
                  c.simulated && tag('Simülasyon'),
                ),
            },
            { label: 'Tür', cell: (c) => PROVIDER_LABEL[c.providerType] ?? c.providerType },
            { label: 'Ortam', cell: (c) => ENV_LABEL[c.environment] },
            { label: 'Durum', cell: (c) => status(c.status) },
            { label: 'Araç', cell: (c) => h('span', { class: 'num' }, `${c.enabledCount} / ${c.toolCount} etkin`) },
            { label: 'Son denetim', cell: (c) => ago(c.lastCheckedAt) },
            {
              label: '',
              cell: (c) =>
                h(
                  'div',
                  { class: 'row', style: 'flex-wrap:nowrap' },
                  c.status !== 'disabled' &&
                    can('operator') &&
                    button('Sına', () =>
                      act(async () => {
                        const r = await send<{ ok: boolean; detail: string }>('POST', `/connections/${c.id}/test`);
                        if (!r.ok) throw new Error(r.detail);
                        return `${c.name} çalışıyor`;
                      }),
                    ),
                  c.status !== 'disabled' &&
                    adminButton('Araçları keşfet', () =>
                      act(async () => discoveryText(await send<Discovery>('POST', `/connections/${c.id}/discover`))),
                    ),
                ),
            },
          ],
          empty(
            'Henüz bağlantı yok',
            'Bir MCP sunucusu, REST API veya yerel mock ekleyin.',
            adminButton('Bağlantı ekle', () => connectionWizard(render), 'primary'),
          ),
        ),
      ),
    );
  render();
  if (params.has('new') && can('admin')) connectionWizard(render);
  return [
    heading(
      'Bağlantılar',
      'Araç sağlayıcıları ve sağlık durumları.',
      adminButton('Bağlantı ekle', () => connectionWizard(render), 'primary'),
    ),
    body,
  ];
}

const limitFields = (agent?: AgentDetail): Field[] => [
  {
    name: 'ratePerMinute',
    label: 'Dakikada çağrı',
    type: 'number',
    value: agent?.ratePerMinute ?? 60,
    min: 1,
    max: 10000,
    required: true,
  },
  {
    name: 'maxConcurrent',
    label: 'Eşzamanlı çağrı',
    type: 'number',
    value: agent?.maxConcurrent ?? 5,
    min: 1,
    max: 100,
    required: true,
  },
  {
    name: 'timeoutMs',
    label: 'Süre sınırı (ms)',
    type: 'number',
    value: agent?.timeoutMs ?? 15000,
    min: 100,
    max: 60000,
    required: true,
  },
  {
    name: 'maxPayloadBytes',
    label: 'İstek boyutu (bayt)',
    type: 'number',
    value: agent?.maxPayloadBytes ?? 65536,
    min: 100,
    max: 1000000,
    required: true,
  },
];
async function agentDialog(agent?: AgentDetail, done?: () => void) {
  const projects = await get<{ id: string; name: string }[]>(`/workspaces/${state.workspaceId}/projects`);
  dialog(agent ? 'Agentı düzenle' : 'Agent oluştur', (close) =>
    form(
      [
        { name: 'name', label: 'Ad', value: agent?.name ?? '', required: true, minlength: 2 },
        { name: 'description', label: 'Açıklama', value: agent?.description ?? '' },
        {
          name: 'projectId',
          label: 'Proje',
          type: 'select',
          value: agent?.projectId ?? '',
          options: [['', 'Projesiz'], ...projects.map((p): [string, string] => [p.id, p.name])],
        },
        ...(agent
          ? []
          : [
              {
                ...envField(),
                hint: 'Agent yalnızca bu ortamdaki bağlantıların araçlarını kullanabilir. Sonradan değiştirilemez.',
              },
            ]),
        h('div', { class: 'form-grid' }, limitFields(agent).map(field)),
      ],
      agent ? 'Kaydet' : 'Agent oluştur',
      async (values) => {
        const body = { ...values, projectId: values.projectId || null };
        if (agent) {
          await send('PATCH', `/agents/${agent.id}`, body);
          close();
          done?.();
        } else {
          const row = await send<{ id: string }>('POST', '/agents', { ...body, workspaceId: state.workspaceId });
          close();
          toast('Agent oluşturuldu. Şimdi araç yetkisi verin.');
          navigate(`/agents/${row.id}`);
        }
      },
    ),
  );
}

export function agents(params: URLSearchParams) {
  if (params.has('new') && can('admin')) void agentDialog();
  return [
    heading(
      'Agentlar',
      'Araç çağırabilen kayıtlı kimlikler. Yetki verilmeyen her araç kapalıdır.',
      adminButton('Agent oluştur', () => agentDialog(), 'primary'),
    ),
    load(async () =>
      table(
        await get<Agent[]>(`/agents${query({})}`),
        [
          { label: 'Agent', cell: (a) => h('a', { href: `/agents/${a.id}` }, a.name) },
          { label: 'Proje', cell: (a) => a.projectName ?? 'Projesiz' },
          { label: 'Ortam', cell: (a) => ENV_LABEL[a.environment] },
          { label: 'Durum', cell: (a) => enabled(a.active) },
          { label: 'Yetkili araç', cell: (a) => h('span', { class: 'num' }, String(a.grantCount)) },
          { label: 'Son çağrı', cell: (a) => ago(a.lastExecutionAt) },
        ],
        empty(
          'Henüz agent yok',
          'Bir agent oluşturun, araç yetkisi verin ve API anahtarı üretin.',
          adminButton('Agent oluştur', () => agentDialog(), 'primary'),
        ),
      ),
    ),
  ];
}

interface AgentDetail extends Agent {
  grants: {
    toolId: string;
    name: string;
    toolRisk: Tool['risk'];
    grantedRisk: Tool['risk'];
    enabled: boolean;
    requireApproval: boolean;
    connectionName: string;
  }[];
  keys: {
    id: string;
    name: string;
    prefix: string;
    expiresAt: string;
    revokedAt: string | null;
    lastUsedAt: string | null;
  }[];
}
export const keyState = (key: { revokedAt: string | null; expiresAt: string }) =>
  key.revokedAt ? tag('İptal edildi') : new Date(key.expiresAt) < new Date() ? tag('Süresi doldu') : enabled(true);
export const revokeKey = (key: { id: string; prefix: string }, done: () => void) =>
  confirmAction(
    'Anahtar iptal edilsin mi?',
    `tm_${key.prefix} anahtarını kullanan tüm çağrılar hemen reddedilir. Bu işlem geri alınamaz.`,
    'Anahtarı iptal et',
    async () => {
      await send('DELETE', `/api-keys/${key.id}`);
      done();
    },
  );
export const createKey = (agentId: string, done: () => void) =>
  dialog('API anahtarı üret', (close) =>
    form(
      [
        { name: 'name', label: 'Anahtar adı', required: true, minlength: 2, hint: 'Nerede kullanılacağını yazın.' },
        {
          name: 'expiresInDays',
          label: 'Geçerlilik (gün)',
          type: 'number',
          value: 90,
          min: 1,
          max: 365,
          required: true,
        },
      ],
      'Anahtar üret',
      async (values) => {
        const created = await send<{ key: string }>('POST', `/agents/${agentId}/api-keys`, values);
        close();
        secretDialog(
          'API anahtarınız',
          created.key,
          'Bu anahtar yalnızca şimdi gösterilir. Güvenli bir yere kaydedin.',
          done,
        );
      },
    ),
  );

async function grantDialog(agent: AgentDetail, done: () => void) {
  const tools = (await get<Tool[]>(`/catalog/tools${query({})}`)).filter((t) => t.environment === agent.environment);
  const current = new Map(agent.grants.map((g) => [g.toolId, g.requireApproval]));
  dialog(
    'Araç yetkileri',
    (close) =>
      form(
        [
          h(
            'p',
            { class: 'muted' },
            `Yalnızca ${ENV_LABEL[agent.environment].toLocaleLowerCase('tr')} ortamındaki araçlar listelenir.`,
          ),
          tools.length
            ? table(
                tools,
                [
                  {
                    label: 'Araç',
                    cell: (t) =>
                      h(
                        'label',
                        { class: 'check' },
                        h('input', { type: 'checkbox', name: `grant:${t.id}`, checked: current.has(t.id) }),
                        h(
                          'span',
                          {},
                          h('b', { class: 'mono' }, t.name),
                          h('span', { class: 'hint', style: 'display:block' }, t.connectionName),
                        ),
                      ),
                  },
                  { label: 'Risk', cell: (t) => risk(t.risk) },
                  { label: 'Durum', cell: (t) => enabled(t.enabled) },
                  {
                    label: 'Her çağrıda onay',
                    cell: (t) =>
                      t.risk === 'destructive' || t.risk === 'privileged'
                        ? h('span', { class: 'small muted' }, 'Her zaman')
                        : h('input', {
                            type: 'checkbox',
                            name: `approval:${t.id}`,
                            checked: current.get(t.id) ?? false,
                            'aria-label': `${t.name} için onay iste`,
                          }),
                  },
                ],
                h('p'),
              )
            : empty('Bu ortamda araç yok', 'Önce bu ortam için bir bağlantı ekleyin.'),
        ],
        'Yetkileri kaydet',
        async (values) => {
          const grants = tools
            .filter((t) => values[`grant:${t.id}`])
            .map((t) => ({ toolId: t.id, requireApproval: values[`approval:${t.id}`] === true }));
          await send('PUT', `/agents/${agent.id}/tool-grants`, { grants });
          close();
          toast(`${grants.length} araç için yetki kaydedildi`);
          done();
        },
      ),
    { wide: true },
  );
}

export function agentDetail(id: string): HTMLElement {
  const box = h('div');
  const render = () =>
    box.replaceChildren(
      load(async () => {
        const [agent, recent] = await Promise.all([
          get<AgentDetail>(`/agents/${id}`),
          request<{ data: ExecutionRow[] }>('GET', `/executions${query({ agentId: id, limit: 8 })}`),
        ]);
        return [
          h('a', { href: '/agents' }, 'Agentlara dön'),
          heading(
            agent.name,
            h('span', { class: 'row' }, enabled(agent.active), tag(ENV_LABEL[agent.environment]), agent.description),
            adminButton('Düzenle', () => agentDialog(agent, render)),
            adminButton(
              agent.active ? 'Devre dışı bırak' : 'Etkinleştir',
              async () => {
                const change = async () => {
                  await send('PATCH', `/agents/${id}`, { active: !agent.active });
                  render();
                };
                if (agent.active)
                  confirmAction(
                    'Agent devre dışı bırakılsın mı?',
                    'Bu agentın tüm çağrıları reddedilir. Sonra yeniden etkinleştirebilirsiniz.',
                    'Devre dışı bırak',
                    change,
                  );
                else await change();
              },
              agent.active ? 'danger' : undefined,
            ),
          ),
          panel(
            h(
              'div',
              { class: 'row between' },
              h('h2', {}, 'Araç yetkileri'),
              adminButton(
                'Yetkileri düzenle',
                () => grantDialog(agent, render),
                agent.grants.length ? undefined : 'primary',
              ),
            ),
            table(
              agent.grants,
              [
                { label: 'Araç', cell: (g) => h('span', { class: 'mono' }, g.name) },
                { label: 'Bağlantı', cell: (g) => g.connectionName },
                { label: 'Risk', cell: (g) => risk(g.toolRisk) },
                {
                  label: 'Onay',
                  cell: (g) =>
                    g.requireApproval || g.toolRisk === 'destructive' || g.toolRisk === 'privileged'
                      ? 'Her çağrıda'
                      : 'Gerekmiyor',
                },
                { label: 'Durum', cell: (g) => enabled(g.enabled) },
              ],
              empty('Hiç yetki yok', 'Bu agent şu anda hiçbir aracı çağıramaz.'),
            ),
          ),
          panel(
            h(
              'div',
              { class: 'row between' },
              h('h2', {}, 'API anahtarları'),
              adminButton('Anahtar üret', () => createKey(id, render)),
            ),
            table(
              agent.keys,
              [
                { label: 'Ad', cell: (k) => k.name },
                { label: 'Önek', cell: (k) => h('code', {}, `tm_${k.prefix}`) },
                { label: 'Durum', cell: keyState },
                { label: 'Son kullanım', cell: (k) => ago(k.lastUsedAt) },
                { label: 'Bitiş', cell: (k) => dateTime(k.expiresAt) },
                {
                  label: '',
                  cell: (k) =>
                    !k.revokedAt && can('admin')
                      ? button('İptal et', () => revokeKey(k, render), { kind: 'danger' })
                      : '',
                },
              ],
              empty('Anahtar yok', 'Agentın gateway API’sini çağırması için anahtar üretin.'),
            ),
          ),
          panel(
            'Sınırlar',
            h(
              'dl',
              {},
              [
                ['Dakikada çağrı', agent.ratePerMinute],
                ['Eşzamanlı çağrı', agent.maxConcurrent],
                ['Süre sınırı', `${agent.timeoutMs} ms`],
                ['İstek boyutu', `${agent.maxPayloadBytes} bayt`],
              ].flatMap(([l, v]) => [h('dt', {}, l), h('dd', { class: 'num' }, v)]),
            ),
          ),
          h('div', { class: 'stack tight' }, h('h2', {}, 'Son çağrılar'), executionTable(recent.data)),
        ];
      }),
    );
  render();
  return box;
}
