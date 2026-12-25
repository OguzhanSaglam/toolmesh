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
  plural,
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
  label: 'Environment',
  type: 'select',
  value,
  options: Object.entries(ENV_LABEL),
});
const discoveryText = (d: Discovery) =>
  `${d.added} new, ${d.changed} changed, ${d.unchanged} unchanged tools${d.missing ? `, ${d.missing} no longer available` : ''}${d.rejected.length ? `, ${d.rejected.length} rejected because of their schema` : ''}`;

export function catalog(params: URLSearchParams) {
  const results = h('div');
  const filters = h('form', { class: 'filters', 'aria-label': 'Filters' });
  let list = true;
  let timer = 0;
  const option = (value: string, label: string) => h('option', { value }, label);
  const category = h('select', { name: 'category', 'aria-label': 'Category' }, option('', 'All categories'));
  filters.append(
    h('input', {
      type: 'search',
      name: 'search',
      placeholder: 'Search name, description, provider or tag',
      'aria-label': 'Search tools',
      value: params.get('search') ?? '',
    }),
    category,
    h(
      'select',
      { name: 'providerType', 'aria-label': 'Provider type' },
      option('', 'All providers'),
      Object.entries(PROVIDER_LABEL).map(([v, l]) => option(v, l)),
    ),
    h(
      'select',
      { name: 'risk', 'aria-label': 'Risk' },
      option('', 'All risk tiers'),
      Object.entries(RISK_LABEL).map(([v, l]) => option(v, l)),
    ),
    h(
      'select',
      { name: 'enabled', 'aria-label': 'Status' },
      option('', 'All statuses'),
      option('true', 'Enabled'),
      h('option', { value: 'false', selected: params.get('enabled') === 'false' }, 'Waiting for review'),
    ),
  );
  const open = (tool: Tool) => () => void toolDialog(tool.id, render);
  const actions = (tool: Tool) =>
    h(
      'div',
      { class: 'row' },
      button('Details', open(tool)),
      tool.enabled
        ? can('operator') && button('Test', () => testTool(tool), { kind: 'ghost' })
        : adminButton('Review and enable', () => editTool(tool, render), 'primary'),
    );
  const render = () =>
    results.replaceChildren(
      load(async () => {
        const values = readForm(filters);
        const tools = await get<Tool[]>(`/catalog/tools${query(values as Record<string, string>)}`);
        if (category.options.length === 1)
          category.append(...[...new Set(tools.map((t) => t.category))].sort().map((c) => option(c, c)));
        const none = empty(
          'No matching tools',
          'Change the filters or discover tools from a connection.',
          h('a', { class: 'button', href: '/connections' }, 'Go to connections'),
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
                    `${PROVIDER_LABEL[first.providerType]}, ${ENV_LABEL[first.environment].toLowerCase()}${first.simulated ? ', simulation' : ''}, ${first.authType ? (AUTH_LABEL[first.authType] ?? '').toLowerCase() : 'no authentication'}`,
                  ),
                ),
                table(
                  own,
                  [
                    {
                      label: 'Tool',
                      nowrap: false,
                      cell: (t) =>
                        h(
                          'span',
                          {},
                          h('button', { class: 'link', type: 'button', onclick: open(t) }, t.name),
                          h('span', { class: 'hint', style: 'display:block' }, t.description),
                        ),
                    },
                    { label: 'Category', cell: (t) => t.category },
                    { label: 'Risk', cell: (t) => risk(t.risk) },
                    { label: 'Status', cell: (t) => enabled(t.enabled) },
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
              h('p', { class: 'muted' }, t.description || 'No description.'),
              h(
                'div',
                { class: 'row' },
                risk(t.risk),
                tag(t.connectionName),
                tag(t.category),
                t.simulated && tag('Simulation'),
              ),
              h(
                'div',
                { class: 'small muted' },
                t.authType ? `Authentication: ${AUTH_LABEL[t.authType] ?? t.authType}` : 'No authentication',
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
  const toggle = h('button', { type: 'button' }, 'Card view');
  toggle.addEventListener('click', () => {
    list = !list;
    toggle.textContent = list ? 'Card view' : 'List view';
    render();
  });
  return [
    heading('Tool catalog', 'All tools discovered from your connections. New tools stay off until reviewed.', toggle),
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
        h('p', {}, tool.description || 'No description.'),
        h(
          'div',
          { class: 'row' },
          enabled(tool.enabled),
          risk(tool.risk),
          tag(ENV_LABEL[tool.environment]),
          tool.simulated && tag('Simulation'),
          status(tool.connectionStatus),
        ),
        h(
          'dl',
          {},
          Object.entries({
            Connection: `${tool.connectionName} (${PROVIDER_LABEL[tool.providerType]})`,
            Authentication: tool.authType ? (AUTH_LABEL[tool.authType] ?? tool.authType) : 'None',
            Execution:
              tool.risk === 'destructive' || tool.risk === 'privileged'
                ? 'Always needs human approval'
                : 'Agents with a grant can call it',
            Retries: tool.idempotent ? 'Safe to repeat' : 'Not retried automatically',
            Version: `v${tool.version}, ${dateTime(tool.versions[0]?.discoveredAt)}`,
          }).flatMap(([label, value]) => [h('dt', {}, label), h('dd', {}, value)]),
        ),
        h('div', { class: 'stack tight' }, h('h3', {}, 'Example input'), json(sampleInput(tool.inputSchema))),
        h('details', {}, h('summary', {}, 'Input schema'), json(tool.inputSchema)),
        h(
          'details',
          {},
          h('summary', {}, 'Output schema'),
          tool.outputSchema
            ? json(tool.outputSchema)
            : h('p', { class: 'muted' }, 'The provider did not publish an output schema.'),
        ),
        h(
          'div',
          { class: 'row' },
          can('operator') && tool.enabled && button('Test tool', () => testTool(tool), { kind: 'primary' }),
          adminButton(tool.enabled ? 'Edit settings' : 'Review and enable', () => {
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
    ? [{ name: 'token', label: 'Token', type: 'password', required: true }]
    : type === 'header'
      ? [
          { name: 'headerName', label: 'Header name', value: 'X-API-Key', required: true },
          { name: 'headerValue', label: 'Header value', type: 'password', required: true },
        ]
      : type === 'basic'
        ? [
            { name: 'username', label: 'Username', required: true },
            { name: 'password', label: 'Password', type: 'password', required: true },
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
    label: 'Authentication',
    type: 'select',
    value: 'none',
    options: [['none', 'None'], ...Object.entries(AUTH_LABEL)],
  });
  chooser.addEventListener('change', (event) =>
    box.replaceChildren(...credentialFields((event.target as HTMLSelectElement).value).map(field)),
  );
  return h(
    'div',
    { class: 'form' },
    chooser,
    box,
    h('p', { class: 'hint' }, 'Credentials are stored encrypted and never shown again.'),
  );
}

const STEPS = ['Type', 'Address', 'Identity', 'Test', 'Tools'];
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
  const back = (action: () => void) => [button('Back', action, { kind: 'ghost' })];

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
          choice('mcp_http', 'MCP Streamable HTTP', 'A remote MCP server.'),
          choice('openapi', 'REST / OpenAPI', 'An API with an OpenAPI 3.x document.'),
          choice('mock', 'Local mock', 'Simulated tools that do not use the network.'),
          choice(
            'stdio',
            'MCP stdio',
            'Not supported. It needs a separate isolated process and is on the roadmap.',
            true,
          ),
          choice('sse', 'MCP SSE (eski)', 'Not supported. Publish the server over Streamable HTTP.', true),
        ],
        'Continue',
        async (values) => {
          draft.type = values.type as ProviderType;
          addressStep();
        },
      ),
    );
  };
  const addressStep = () => {
    const fields: Field[] = [
      { name: 'name', label: 'Connection name', value: draft.name, required: true, minlength: 2 },
      ...(draft.id ? [] : [envField(draft.environment)]),
      ...(draft.type === 'openapi'
        ? [
            {
              name: 'specUrl',
              label: 'OpenAPI document address',
              type: 'url' as const,
              value: draft.config.specUrl ?? '',
              required: true,
              hint: 'JSON or YAML.',
            },
          ]
        : []),
      ...(draft.type === 'mock'
        ? []
        : [
            {
              name: 'endpoint',
              label: draft.type === 'openapi' ? 'Base API address' : 'MCP endpoint',
              type: 'url' as const,
              value: draft.config.endpoint ?? '',
              required: true,
              hint: 'Internal addresses must be added to OUTBOUND_ALLOWLIST by an administrator.',
            },
          ]),
    ];
    show(
      1,
      form(
        fields,
        'Continue',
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
      form([credentialEditor()], 'Save and test', (values) => save(readCredential(values)), back(addressStep)),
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
              `The connection works. ${outcome.info?.server ? `Server: ${String(outcome.info.server)}` : ''}`,
            ),
            h(
              'div',
              {},
              button('Discover tools', () => toolStep(), { kind: 'primary' }),
            ),
          );
        return h(
          'div',
          { class: 'stack' },
          h('p', { class: 'notice bad' }, h('b', {}, 'The connection failed. '), outcome.detail ?? ''),
          h('p', { class: 'muted' }, 'The connection was saved but cannot be used until it connects.'),
          h(
            'div',
            { class: 'row' },
            button('Test again', testStep, { kind: 'primary' }),
            button('Edit address', addressStep),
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
            `${discoveryText(discovery)}. Select the tools to enable. You can change risk tiers later in the catalog.`,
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
        'Enable selected',
        async (values) => {
          const chosen = tools.filter((t) => values[t.id]);
          for (const tool of chosen) await send('PATCH', `/catalog/tools/${tool.id}`, { enabled: true });
          toast(`${plural(chosen.length, 'tool')} enabled`);
          modal.close();
          done();
        },
      ),
    );
  };
  typeStep();
  const modal = dialog('Add connection', () => body);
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
            Type: PROVIDER_LABEL[c.providerType],
            Environment: ENV_LABEL[c.environment],
            Endpoint: c.config.endpoint ?? 'Does not use the network',
            ...(c.config.specUrl ? { Document: c.config.specUrl } : {}),
            Credential: c.credentialType
              ? `${AUTH_LABEL[c.credentialType]}, ${dateTime(c.credentialRotatedAt)}`
              : 'None',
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
                  h('summary', {}, 'Replace credential'),
                  h(
                    'div',
                    { style: 'margin-top:12px' },
                    form([credentialEditor()], 'Replace', async (values) => {
                      await send('PUT', `/connections/${c.id}/credential`, { credential: readCredential(values) });
                      close();
                      toast('Credential replaced');
                      render();
                    }),
                  ),
                )
              : null,
            c.providerType !== 'mock'
              ? h(
                  'details',
                  {},
                  h('summary', {}, 'Change address'),
                  h(
                    'div',
                    { style: 'margin-top:12px' },
                    form(
                      [
                        h('p', { class: 'hint' }, 'For safety, changing the address deletes the stored credential.'),
                        ...(c.providerType === 'openapi'
                          ? [
                              {
                                name: 'specUrl',
                                label: 'OpenAPI document address',
                                type: 'url' as const,
                                value: c.config.specUrl ?? '',
                                required: true,
                              },
                            ]
                          : []),
                        {
                          name: 'endpoint',
                          label: 'Endpoint',
                          type: 'url',
                          value: c.config.endpoint ?? '',
                          required: true,
                        },
                      ],
                      'Save address',
                      async (values) => {
                        await send('PATCH', `/connections/${c.id}`, { config: values });
                        close();
                        toast('Address saved. Test the connection again.');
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
                ? button('Enable again', async () => {
                    await send('PATCH', `/connections/${c.id}`, { disabled: false });
                    close();
                    render();
                  })
                : button(
                    'Disable',
                    () =>
                      confirmAction(
                        'Disable this connection?',
                        `${c.enabledCount} enabled tools stop working immediately. You can enable the connection again later.`,
                        'Disable',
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
              label: 'Connection',
              cell: (c) =>
                h(
                  'span',
                  { class: 'row' },
                  h('button', { class: 'link', type: 'button', onclick: () => manage(c) }, c.name),
                  c.simulated && tag('Simulation'),
                ),
            },
            { label: 'Type', cell: (c) => PROVIDER_LABEL[c.providerType] ?? c.providerType },
            { label: 'Environment', cell: (c) => ENV_LABEL[c.environment] },
            { label: 'Status', cell: (c) => status(c.status) },
            { label: 'Tool', cell: (c) => h('span', { class: 'num' }, `${c.enabledCount} / ${c.toolCount} enabled`) },
            { label: 'Last check', cell: (c) => ago(c.lastCheckedAt) },
            {
              label: '',
              cell: (c) =>
                h(
                  'div',
                  { class: 'row', style: 'flex-wrap:nowrap' },
                  c.status !== 'disabled' &&
                    can('operator') &&
                    button('Test', () =>
                      act(async () => {
                        const r = await send<{ ok: boolean; detail: string }>('POST', `/connections/${c.id}/test`);
                        if (!r.ok) throw new Error(r.detail);
                        return `${c.name} is working`;
                      }),
                    ),
                  c.status !== 'disabled' &&
                    adminButton('Discover tools', () =>
                      act(async () => discoveryText(await send<Discovery>('POST', `/connections/${c.id}/discover`))),
                    ),
                ),
            },
          ],
          empty(
            'No connections yet',
            'Add an MCP server, a REST API or the local mock.',
            adminButton('Add connection', () => connectionWizard(render), 'primary'),
          ),
        ),
      ),
    );
  render();
  if (params.has('new') && can('admin')) connectionWizard(render);
  return [
    heading(
      'Connections',
      'Tool providers and their health.',
      adminButton('Add connection', () => connectionWizard(render), 'primary'),
    ),
    body,
  ];
}

const limitFields = (agent?: AgentDetail): Field[] => [
  {
    name: 'ratePerMinute',
    label: 'Calls per minute',
    type: 'number',
    value: agent?.ratePerMinute ?? 60,
    min: 1,
    max: 10000,
    required: true,
  },
  {
    name: 'maxConcurrent',
    label: 'Concurrent calls',
    type: 'number',
    value: agent?.maxConcurrent ?? 5,
    min: 1,
    max: 100,
    required: true,
  },
  {
    name: 'timeoutMs',
    label: 'Timeout (ms)',
    type: 'number',
    value: agent?.timeoutMs ?? 15000,
    min: 100,
    max: 60000,
    required: true,
  },
  {
    name: 'maxPayloadBytes',
    label: 'Request size (bytes)',
    type: 'number',
    value: agent?.maxPayloadBytes ?? 65536,
    min: 100,
    max: 1000000,
    required: true,
  },
];
async function agentDialog(agent?: AgentDetail, done?: () => void) {
  const projects = await get<{ id: string; name: string }[]>(`/workspaces/${state.workspaceId}/projects`);
  dialog(agent ? 'Edit agent' : 'Create agent', (close) =>
    form(
      [
        { name: 'name', label: 'Name', value: agent?.name ?? '', required: true, minlength: 2 },
        { name: 'description', label: 'Description', value: agent?.description ?? '' },
        {
          name: 'projectId',
          label: 'Project',
          type: 'select',
          value: agent?.projectId ?? '',
          options: [['', 'No project'], ...projects.map((p): [string, string] => [p.id, p.name])],
        },
        ...(agent
          ? []
          : [
              {
                ...envField(),
                hint: 'The agent can only use tools from connections in this environment. This cannot be changed later.',
              },
            ]),
        h('div', { class: 'form-grid' }, limitFields(agent).map(field)),
      ],
      agent ? 'Save' : 'Create agent',
      async (values) => {
        const body = { ...values, projectId: values.projectId || null };
        if (agent) {
          await send('PATCH', `/agents/${agent.id}`, body);
          close();
          done?.();
        } else {
          const row = await send<{ id: string }>('POST', '/agents', { ...body, workspaceId: state.workspaceId });
          close();
          toast('Agent created. Now grant it some tools.');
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
      'Agents',
      'Registered identities that can call tools. Every tool is off until you grant it.',
      adminButton('Create agent', () => agentDialog(), 'primary'),
    ),
    load(async () =>
      table(
        await get<Agent[]>(`/agents${query({})}`),
        [
          { label: 'Agent', cell: (a) => h('a', { href: `/agents/${a.id}` }, a.name) },
          { label: 'Project', cell: (a) => a.projectName ?? 'No project' },
          { label: 'Environment', cell: (a) => ENV_LABEL[a.environment] },
          { label: 'Status', cell: (a) => enabled(a.active) },
          { label: 'Granted tools', cell: (a) => h('span', { class: 'num' }, String(a.grantCount)) },
          { label: 'Last execution', cell: (a) => ago(a.lastExecutionAt) },
        ],
        empty(
          'No agents yet',
          'Create an agent, grant it tools and create an API key.',
          adminButton('Create agent', () => agentDialog(), 'primary'),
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
  key.revokedAt ? tag('Cancelled') : new Date(key.expiresAt) < new Date() ? tag('Expired') : enabled(true);
export const revokeKey = (key: { id: string; prefix: string }, done: () => void) =>
  confirmAction(
    'Revoke this key?',
    `tm_${key.prefix}: every call using this key is denied immediately. This cannot be undone.`,
    'Revoke key',
    async () => {
      await send('DELETE', `/api-keys/${key.id}`);
      done();
    },
  );
export const createKey = (agentId: string, done: () => void) =>
  dialog('Create API key', (close) =>
    form(
      [
        { name: 'name', label: 'Key name', required: true, minlength: 2, hint: 'Say where it will be used.' },
        {
          name: 'expiresInDays',
          label: 'Valid for (days)',
          type: 'number',
          value: 90,
          min: 1,
          max: 365,
          required: true,
        },
      ],
      'Create key',
      async (values) => {
        const created = await send<{ key: string }>('POST', `/agents/${agentId}/api-keys`, values);
        close();
        secretDialog('Your API key', created.key, 'This key is only shown now. Store it somewhere safe.', done);
      },
    ),
  );

async function grantDialog(agent: AgentDetail, done: () => void) {
  const tools = (await get<Tool[]>(`/catalog/tools${query({})}`)).filter((t) => t.environment === agent.environment);
  const current = new Map(agent.grants.map((g) => [g.toolId, g.requireApproval]));
  dialog(
    'Tool grants',
    (close) =>
      form(
        [
          h(
            'p',
            { class: 'muted' },
            `Only tools in the ${ENV_LABEL[agent.environment].toLowerCase()} environment are listed.`,
          ),
          tools.length
            ? table(
                tools,
                [
                  {
                    label: 'Tool',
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
                  { label: 'Status', cell: (t) => enabled(t.enabled) },
                  {
                    label: 'Approval for every call',
                    cell: (t) =>
                      t.risk === 'destructive' || t.risk === 'privileged'
                        ? h('span', { class: 'small muted' }, 'Always')
                        : h('input', {
                            type: 'checkbox',
                            name: `approval:${t.id}`,
                            checked: current.get(t.id) ?? false,
                            'aria-label': `${t.name}: require approval`,
                          }),
                  },
                ],
                h('p'),
              )
            : empty('No tools in this environment', 'Add a connection for this environment first.'),
        ],
        'Yetkileri kaydet',
        async (values) => {
          const grants = tools
            .filter((t) => values[`grant:${t.id}`])
            .map((t) => ({ toolId: t.id, requireApproval: values[`approval:${t.id}`] === true }));
          await send('PUT', `/agents/${agent.id}/tool-grants`, { grants });
          close();
          toast(`${plural(grants.length, 'tool')} granted`);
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
          h('a', { href: '/agents' }, 'Back to agents'),
          heading(
            agent.name,
            h('span', { class: 'row' }, enabled(agent.active), tag(ENV_LABEL[agent.environment]), agent.description),
            adminButton('Edit', () => agentDialog(agent, render)),
            adminButton(
              agent.active ? 'Disable' : 'Enable',
              async () => {
                const change = async () => {
                  await send('PATCH', `/agents/${id}`, { active: !agent.active });
                  render();
                };
                if (agent.active)
                  confirmAction(
                    'Disable this agent?',
                    'All calls from this agent will be denied. You can enable it again later.',
                    'Disable',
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
              h('h2', {}, 'Tool grants'),
              adminButton('Edit grants', () => grantDialog(agent, render), agent.grants.length ? undefined : 'primary'),
            ),
            table(
              agent.grants,
              [
                { label: 'Tool', cell: (g) => h('span', { class: 'mono' }, g.name) },
                { label: 'Connection', cell: (g) => g.connectionName },
                { label: 'Risk', cell: (g) => risk(g.toolRisk) },
                {
                  label: 'Approval',
                  cell: (g) =>
                    g.requireApproval || g.toolRisk === 'destructive' || g.toolRisk === 'privileged'
                      ? 'For every call'
                      : 'Not required',
                },
                { label: 'Status', cell: (g) => enabled(g.enabled) },
              ],
              empty('No grants', 'This agent cannot call any tool right now.'),
            ),
          ),
          panel(
            h(
              'div',
              { class: 'row between' },
              h('h2', {}, 'API keys'),
              adminButton('Create key', () => createKey(id, render)),
            ),
            table(
              agent.keys,
              [
                { label: 'Name', cell: (k) => k.name },
                { label: 'Prefix', cell: (k) => h('code', {}, `tm_${k.prefix}`) },
                { label: 'Status', cell: keyState },
                { label: 'Last used', cell: (k) => ago(k.lastUsedAt) },
                { label: 'Expires', cell: (k) => dateTime(k.expiresAt) },
                {
                  label: '',
                  cell: (k) =>
                    !k.revokedAt && can('admin')
                      ? button('Revoke', () => revokeKey(k, render), { kind: 'danger' })
                      : '',
                },
              ],
              empty('No keys', 'Create a key so the agent can call the gateway API.'),
            ),
          ),
          panel(
            'Limits',
            h(
              'dl',
              {},
              [
                ['Calls per minute', agent.ratePerMinute],
                ['Concurrent calls', agent.maxConcurrent],
                ['Timeout', `${agent.timeoutMs} ms`],
                ['Request size', `${agent.maxPayloadBytes} bytes`],
              ].flatMap(([l, v]) => [h('dt', {}, l), h('dd', { class: 'num' }, v)]),
            ),
          ),
          h('div', { class: 'stack tight' }, h('h2', {}, 'Recent executions'), executionTable(recent.data)),
        ];
      }),
    );
  render();
  return box;
}
