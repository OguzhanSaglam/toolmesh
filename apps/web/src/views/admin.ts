import type { PolicyRuleInput, WEBHOOK_EVENTS } from '@toolmesh/core';
import { h } from '../dom.ts';
import { navigate } from '../router.ts';
import {
  can,
  get,
  isOrgAdmin,
  query,
  request,
  send,
  state,
  stored,
  workspace,
  type Agent,
  type Tool,
  type ToolDetail,
  type Workspace,
} from '../state.ts';
import {
  ago,
  button,
  code,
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
  panel,
  readForm,
  RISK_LABEL,
  sampleInput,
  secretDialog,
  table,
  tag,
  toast,
} from '../ui.ts';
import { adminButton, toolRunner } from './common.ts';
import { createKey, keyState, revokeKey } from './registry.ts';

type Rule = Omit<PolicyRuleInput, 'policyName' | 'id'>;
interface Policy {
  id: string;
  name: string;
  description: string;
  enabled: boolean;
  rules: Rule[];
}
const EFFECT_LABEL = { allow: 'Allow', deny: 'Block', require_approval: 'Require approval', limit: 'Limit' } as const;

function ruleText(rule: Rule, agents: Agent[]) {
  const scope = [
    rule.agentId ? `agent ${agents.find((a) => a.id === rule.agentId)?.name ?? 'unknown'}` : null,
    rule.toolPattern ? `tool ${rule.toolPattern}` : null,
    rule.risk ? `risk ${RISK_LABEL[rule.risk].toLowerCase()}` : null,
    rule.environment ? `environment ${ENV_LABEL[rule.environment].toLowerCase()}` : null,
  ].filter(Boolean);
  const limits = [
    rule.ratePerMinute && `${rule.ratePerMinute} per minute`,
    rule.timeoutMs && `${rule.timeoutMs} ms`,
    rule.maxPayloadBytes && `${rule.maxPayloadBytes} bytes`,
  ].filter(Boolean);
  return h(
    'li',
    {},
    h('b', {}, EFFECT_LABEL[rule.effect]),
    `: ${scope.join(', ') || 'all executions'}${limits.length ? ` (at most ${limits.join(', ')})` : ''}`,
  );
}

function policyDialog(agents: Agent[], done: () => void, policy?: Policy) {
  const rules = h('div', { class: 'stack' });
  const add = (rule?: Rule) => {
    const node = h('fieldset', { class: 'panel form', style: 'margin:0' }, h('legend', {}, 'Rule'));
    const any = (label: string, entries: [string, string][]): [string, string][] => [['', label], ...entries];
    node.append(
      h('div', { class: 'form-grid' }, [
        field({
          name: 'effect',
          label: 'Effect',
          type: 'select',
          value: rule?.effect ?? 'deny',
          options: Object.entries(EFFECT_LABEL),
        }),
        field({
          name: 'agentId',
          label: 'Agent',
          type: 'select',
          value: rule?.agentId ?? '',
          options: any(
            'All',
            agents.map((a) => [a.id, a.name]),
          ),
        }),
        field({ name: 'toolPattern', label: 'Tool pattern', value: rule?.toolPattern ?? '', hint: 'Example: docs.*' }),
        field({
          name: 'risk',
          label: 'Risk',
          type: 'select',
          value: rule?.risk ?? '',
          options: any('All', Object.entries(RISK_LABEL)),
        }),
        field({
          name: 'environment',
          label: 'Environment',
          type: 'select',
          value: rule?.environment ?? '',
          options: any('All', Object.entries(ENV_LABEL)),
        }),
        field({
          name: 'ratePerMinute',
          label: 'Maximum per minute',
          type: 'number',
          value: rule?.ratePerMinute ?? null,
          min: 1,
          max: 10000,
        }),
        field({
          name: 'timeoutMs',
          label: 'Timeout (ms)',
          type: 'number',
          value: rule?.timeoutMs ?? null,
          min: 100,
          max: 60000,
        }),
        field({
          name: 'maxPayloadBytes',
          label: 'Request size (bytes)',
          type: 'number',
          value: rule?.maxPayloadBytes ?? null,
          min: 100,
          max: 1000000,
        }),
      ]),
      h(
        'div',
        {},
        button('Remove rule', () => node.remove(), { kind: 'danger' }),
      ),
    );
    rules.append(node);
  };
  if (policy) policy.rules.forEach(add);
  else add();
  const collect = () =>
    [...rules.querySelectorAll('fieldset')].map((set) => {
      const holder = { elements: set.elements } as unknown as HTMLFormElement;
      return Object.fromEntries(
        Object.entries(readForm(holder)).map(([key, value]) => [key, value === '' ? null : value]),
      );
    });
  dialog(
    policy ? 'Edit policy' : 'Create policy',
    (close) =>
      form(
        [
          { name: 'name', label: 'Policy name', value: policy?.name ?? '', required: true, minlength: 2 },
          { name: 'description', label: 'Description', value: policy?.description ?? '' },
          { name: 'enabled', label: 'Enabled', type: 'checkbox', value: policy?.enabled ?? true },
          rules,
          h(
            'div',
            {},
            button('Add rule', () => add()),
          ),
        ],
        'Save',
        async (values) => {
          const body = {
            name: values.name,
            description: values.description,
            enabled: values.enabled,
            rules: collect(),
          };
          if (!body.rules.length) throw new Error('Add at least one rule.');
          if (policy) await send('PUT', `/policies/${policy.id}`, body);
          else await send('POST', '/policies', { ...body, workspaceId: state.workspaceId });
          close();
          toast('Policy saved');
          done();
        },
      ),
    { wide: true },
  );
}

export function policies() {
  const body = h('div');
  const render = () =>
    body.replaceChildren(
      load(async () => {
        const [rows, agents] = await Promise.all([
          get<Policy[]>(`/policies${query({})}`),
          get<Agent[]>(`/agents${query({})}`),
        ]);
        create.onclick = () => policyDialog(agents, render);
        return rows.length
          ? h(
              'div',
              { class: 'stack' },
              rows.map((p) =>
                h(
                  'section',
                  { class: 'panel stack tight' },
                  h(
                    'div',
                    { class: 'row between' },
                    h('div', { class: 'row' }, h('h2', {}, p.name), enabled(p.enabled)),
                    h(
                      'div',
                      { class: 'row' },
                      adminButton('Edit', () => policyDialog(agents, render, p)),
                      adminButton(
                        'Delete',
                        () =>
                          confirmAction(
                            'Delete this policy?',
                            `${p.name}: ${p.rules.length} rules stop applying immediately. This cannot be undone.`,
                            'Delete policy',
                            async () => {
                              await send('DELETE', `/policies/${p.id}`);
                              render();
                            },
                          ),
                        'danger',
                      ),
                    ),
                  ),
                  p.description && h('p', { class: 'muted' }, p.description),
                  h(
                    'ul',
                    { style: 'margin:0;padding-left:18px' },
                    p.rules.map((r) => ruleText(r, agents)),
                  ),
                ),
              ),
            )
          : h(
              'div',
              { class: 'panel' },
              empty(
                'No policies',
                'Calls without a grant are already denied. Add a policy for extra blocks, approvals or limits.',
              ),
            );
      }),
    );
  const create = h('button', { type: 'button', class: 'primary', disabled: !can('admin') }, 'Create policy');
  render();
  return [
    heading('Policies', 'Everything is denied by default. A block rule always beats an allow rule.', create),
    h(
      'div',
      { class: 'split' },
      body,
      panel(
        'Policy simulator',
        h('p', { class: 'muted' }, 'Shows the reason for a decision without running the tool.'),
        load(() => toolRunner({ mode: 'simulate' })),
      ),
    ),
  ];
}

export function workspaces(reload: () => Promise<void>) {
  const box = h('div', { class: 'stack' });
  const refresh = async () => {
    await reload();
    navigate('/workspaces', true);
  };
  const create = () =>
    dialog('Create workspace', (close) =>
      form([{ name: 'name', label: 'Name', required: true, minlength: 2 }], 'Create', async (values) => {
        await send('POST', '/workspaces', values);
        close();
        await refresh();
      }),
    );
  const edit = (w: Workspace) =>
    dialog('Edit workspace', (close) =>
      form(
        [
          { name: 'name', label: 'Name', value: w.name, required: true, minlength: 2 },
          {
            name: 'retainPayloads',
            label: 'Store request and response content',
            type: 'checkbox',
            value: w.retainPayloads,
            hint: 'When off, only size and status are kept, and executions cannot be replayed.',
          },
          {
            name: 'redactKeys',
            label: 'Extra sensitive field names',
            value: w.redactKeys.join(', '),
            hint: 'Separate with commas. Example: nationalId, phone',
          },
        ],
        'Save',
        async (values) => {
          await send('PATCH', `/workspaces/${w.id}`, {
            ...values,
            redactKeys: String(values.redactKeys)
              .split(',')
              .map((k) => k.trim())
              .filter(Boolean),
          });
          close();
          await refresh();
        },
      ),
    );
  box.append(
    heading(
      'Workspaces',
      'Keep connections, agents and policies apart from each other.',
      isOrgAdmin() && button('Create workspace', create, { kind: 'primary' }),
    ),
    table(
      state.workspaces,
      [
        { label: 'Name', cell: (w) => w.name },
        { label: 'Your role', cell: (w) => ({ admin: 'Admin', operator: 'Operator', viewer: 'Viewer' })[w.role] },
        { label: 'Content storage', cell: (w) => (w.retainPayloads ? 'On' : 'Off') },
        {
          label: 'Status',
          cell: (w) => (w.archivedAt ? tag('Archived') : w.id === state.workspaceId ? tag('Selected') : ''),
        },
        {
          label: '',
          cell: (w) =>
            h(
              'div',
              { class: 'row' },
              w.role === 'admin' && !w.archivedAt && button('Edit', () => void edit(w)),
              isOrgAdmin() &&
                (w.archivedAt
                  ? button('Restore', async () => {
                      await send('PATCH', `/workspaces/${w.id}`, { archived: false });
                      await refresh();
                    })
                  : button(
                      'Archive',
                      () =>
                        confirmAction(
                          'Archive this workspace?',
                          `${w.name}: all agent calls will be denied. Records are kept and you can restore it later.`,
                          'Archive',
                          async () => {
                            await send('PATCH', `/workspaces/${w.id}`, { archived: true });
                            await refresh();
                          },
                        ),
                      { kind: 'danger' },
                    )),
            ),
        },
      ],
      empty('You have no workspace access', 'Ask an administrator to add you.'),
    ),
  );
  const current = workspace();
  if (!current) return box;
  const details = h('div');
  const render = () =>
    details.replaceChildren(
      load(async () => {
        const [projects, members, users] = await Promise.all([
          get<{ id: string; name: string; createdAt: string }[]>(`/workspaces/${current.id}/projects`),
          get<{ userId: string; name: string; username: string; role: string }[]>(`/workspaces/${current.id}/members`),
          isOrgAdmin() ? get<{ id: string; name: string; role: string }[]>('/users') : Promise.resolve([]),
        ]);
        const setRole = async (userId: string, role: string | null) => {
          await send('PUT', `/workspaces/${current.id}/members/${userId}`, { role });
          render();
        };
        const candidates = users.filter((u) => u.role === 'member' && !members.some((m) => m.userId === u.id));
        const roles: [string, string][] = [
          ['viewer', 'Viewer'],
          ['operator', 'Operator'],
          ['admin', 'Admin'],
        ];
        return h(
          'div',
          { class: 'split', style: 'grid-template-columns:repeat(auto-fit,minmax(300px,1fr))' },
          panel(
            `${current.name}: projects`,
            table(
              projects,
              [
                { label: 'Project', cell: (p) => p.name },
                { label: 'Created', cell: (p) => dateTime(p.createdAt) },
              ],
              h('p', { class: 'muted' }, 'No projects yet.'),
            ),
            can('operator') &&
              form(
                [{ name: 'name', label: 'New project', required: true, minlength: 2 }],
                'Add project',
                async (values) => {
                  await send('POST', `/workspaces/${current.id}/projects`, values);
                  render();
                },
              ),
          ),
          panel(
            `${current.name}: members`,
            h('p', { class: 'muted small' }, 'Organization admins can access every workspace and are not listed here.'),
            table(
              members,
              [
                {
                  label: 'Member',
                  cell: (m) => h('span', {}, m.name, h('span', { class: 'hint', style: 'display:block' }, m.username)),
                },
                {
                  label: 'Role',
                  cell: (m) => {
                    if (!isOrgAdmin()) return roles.find(([r]) => r === m.role)?.[1] ?? m.role;
                    const control = h(
                      'select',
                      { 'aria-label': `${m.name} role` },
                      roles.map(([value, label]) => h('option', { value, selected: value === m.role }, label)),
                    );
                    control.addEventListener('change', () => void setRole(m.userId, control.value));
                    return control;
                  },
                },
                {
                  label: '',
                  cell: (m) =>
                    isOrgAdmin() ? button('Remove', () => setRole(m.userId, null), { kind: 'danger' }) : '',
                },
              ],
              h('p', { class: 'muted' }, 'No members yet.'),
            ),
            isOrgAdmin() &&
              candidates.length > 0 &&
              form(
                [
                  {
                    name: 'userId',
                    label: 'User',
                    type: 'select',
                    options: candidates.map((u) => [u.id, u.name]),
                  },
                  { name: 'role', label: 'Role', type: 'select', options: roles },
                ],
                'Add member',
                (values) => setRole(String(values.userId), String(values.role)),
              ),
          ),
        );
      }),
    );
  render();
  box.append(details);
  return box;
}

interface OpenApi {
  paths: Record<
    string,
    Record<
      string,
      {
        summary?: string;
        tags?: string[];
        requestBody?: { content?: Record<string, { schema?: unknown }> };
        parameters?: { name: string; in: string; required?: boolean }[];
      }
    >
  >;
}
const EVENT_LABEL: Record<(typeof WEBHOOK_EVENTS)[number], string> = {
  'execution.finished': 'Execution finished',
  'approval.requested': 'Approval requested',
};

export function developer() {
  const box = h('div', { class: 'stack' });
  const render = () =>
    box.replaceChildren(
      load(async () => {
        const [keys, agents, tools, hooks, spec] = await Promise.all([
          get<
            {
              id: string;
              name: string;
              prefix: string;
              agentId: string;
              agentName: string;
              expiresAt: string;
              revokedAt: string | null;
              lastUsedAt: string | null;
            }[]
          >(`/api-keys${query({})}`),
          get<Agent[]>(`/agents${query({})}`),
          get<Tool[]>(`/catalog/tools${query({ enabled: 'true' })}`),
          get<
            {
              id: string;
              url: string;
              events: (keyof typeof EVENT_LABEL)[];
              lastStatus: string | null;
              lastDeliveredAt: string | null;
            }[]
          >(`/webhooks${query({})}`),
          request<OpenApi>('GET', '/openapi.json'),
        ]);
        const sample = tools.find((t) => t.risk === 'read');
        const input = sample ? sampleInput((await get<ToolDetail>(`/catalog/tools/${sample.id}`)).inputSchema) : {};
        const url = `${location.origin}/api/v1/tools/${sample?.id ?? '<tool-id>'}/invoke`;
        const curl = `curl -X POST '${url}' \\\n  -H "Authorization: Bearer $TOOLMESH_API_KEY" \\\n  -H 'Content-Type: application/json' \\\n  -d '${JSON.stringify({ input })}'`;
        const typescript = `const response = await fetch('${url}', {\n  method: 'POST',\n  headers: {\n    authorization: \`Bearer \${process.env.TOOLMESH_API_KEY}\`,\n    'content-type': 'application/json',\n  },\n  body: JSON.stringify({ input: ${JSON.stringify(input)}, idempotencyKey: crypto.randomUUID() }),\n});\nconst execution = await response.json();\nif (!response.ok) throw new Error(execution.error.message);`;
        const pick = () =>
          dialog('Which agent?', (close) =>
            form(
              [{ name: 'agentId', label: 'Agent', type: 'select', options: agents.map((a) => [a.id, a.name]) }],
              'Continue',
              async (values) => {
                close();
                createKey(String(values.agentId), render);
              },
            ),
          );
        const addHook = () =>
          dialog('Add webhook', (close) =>
            form(
              [
                { name: 'url', label: 'Address', type: 'url', required: true },
                ...Object.entries(EVENT_LABEL).map(([name, label]) => ({
                  name,
                  label,
                  type: 'checkbox' as const,
                  value: true,
                })),
              ],
              'Add webhook',
              async (values) => {
                const events = Object.keys(EVENT_LABEL).filter((e) => values[e]);
                if (!events.length) throw new Error('Select at least one event.');
                const created = await send<{ secret: string }>('POST', '/webhooks', {
                  workspaceId: state.workspaceId,
                  url: values.url,
                  events,
                });
                close();
                secretDialog(
                  'Signing secret',
                  created.secret,
                  'Use it to verify the X-ToolMesh-Signature header. It is only shown now.',
                  render,
                );
              },
            ),
          );
        const groups = new Map<string, HTMLElement[]>();
        for (const [path, methods] of Object.entries(spec.paths))
          for (const [method, operation] of Object.entries(methods)) {
            const group = operation.tags?.[0] ?? 'Other';
            const schema = operation.requestBody?.content?.['application/json']?.schema;
            groups.set(group, [
              ...(groups.get(group) ?? []),
              h(
                'details',
                {},
                h(
                  'summary',
                  {},
                  h('code', {}, `${method.toUpperCase()} ${path}`),
                  ' ',
                  h('span', { class: 'muted' }, operation.summary ?? ''),
                ),
                h(
                  'div',
                  { class: 'stack tight', style: 'padding:10px 0' },
                  operation.parameters &&
                    h(
                      'p',
                      { class: 'small' },
                      'Parameters: ',
                      operation.parameters.map((p) => `${p.name}${p.required ? ' (required)' : ''}`).join(', '),
                    ),
                  schema ? json(schema) : h('p', { class: 'small muted' }, 'No request body.'),
                ),
              ),
            ]);
          }
        return [
          panel(
            'Endpoint',
            code(`${location.origin}/api/v1`),
            h(
              'p',
              { class: 'muted' },
              sample ? `The examples use ${sample.name}.` : 'Enable a read tool to get working examples.',
            ),
          ),
          h(
            'div',
            { class: 'split', style: 'grid-template-columns:repeat(auto-fit,minmax(300px,1fr))' },
            panel('curl', code(curl)),
            panel('TypeScript', code(typescript)),
          ),
          panel(
            h(
              'div',
              { class: 'row between' },
              h('h2', {}, 'API keys'),
              agents.length > 0 && adminButton('Create key', pick),
            ),
            table(
              keys,
              [
                { label: 'Name', cell: (k) => k.name },
                { label: 'Agent', cell: (k) => h('a', { href: `/agents/${k.agentId}` }, k.agentName) },
                { label: 'Prefix', cell: (k) => h('code', {}, `tm_${k.prefix}`) },
                { label: 'Status', cell: keyState },
                { label: 'Last used', cell: (k) => ago(k.lastUsedAt) },
                {
                  label: '',
                  cell: (k) =>
                    !k.revokedAt && can('admin')
                      ? button('Revoke', () => revokeKey(k, render), { kind: 'danger' })
                      : '',
                },
              ],
              empty('No keys', "Each key belongs to one agent and carries only that agent's permissions."),
            ),
          ),
          panel(
            h('div', { class: 'row between' }, h('h2', {}, 'Webhooks'), adminButton('Add webhook', addHook)),
            table(
              hooks,
              [
                { label: 'Address', cell: (w) => w.url },
                { label: 'Events', cell: (w) => w.events.map((e) => EVENT_LABEL[e]).join(', ') },
                {
                  label: 'Last delivery',
                  cell: (w) => (w.lastStatus ? h('span', {}, `${w.lastStatus}, `, ago(w.lastDeliveredAt)) : 'None'),
                },
                {
                  label: '',
                  cell: (w) =>
                    can('admin')
                      ? h(
                          'div',
                          { class: 'row' },
                          button('Send test', async () => {
                            const r = await send<{ delivered: boolean; detail: string }>(
                              'POST',
                              `/webhooks/${w.id}/test`,
                            );
                            toast(
                              r.delivered ? `Delivered: ${r.detail}` : `Not delivered: ${r.detail}`,
                              r.delivered ? 'ok' : 'bad',
                            );
                            render();
                          }),
                          button(
                            'Delete',
                            () =>
                              confirmAction(
                                'Delete this webhook?',
                                `${w.url} will no longer receive events. This cannot be undone.`,
                                'Delete webhook',
                                async () => {
                                  await send('DELETE', `/webhooks/${w.id}`);
                                  render();
                                },
                              ),
                            { kind: 'danger' },
                          ),
                        )
                      : '',
                },
              ],
              empty('No webhooks', 'Send finished executions and approval requests to your own system.'),
            ),
          ),
          panel(
            h(
              'div',
              { class: 'row between' },
              h('h2', {}, 'API reference'),
              h('a', { href: '/api/v1/openapi.json', target: '_blank' }, 'OpenAPI document'),
            ),
            [...groups].map(([group, items]) => h('div', { class: 'stack tight' }, h('h3', {}, group), items)),
          ),
        ];
      }),
    );
  render();
  return [heading('Developer', 'Connect your agents to the gateway API.'), box];
}

const ACTION_LABEL: Record<string, string> = {
  'auth.login': 'Signed in',
  'auth.failed': 'Sign-in failed',
  'execution.created': 'Started execution',
  'execution.finished': 'Execution finished',
  'execution.denied': 'Execution denied',
  'approval.requested': 'Approval requested',
  'approval.approved': 'Approved request',
  'approval.rejected': 'Rejected request',
  'connection.created': 'Added connection',
  'connection.updated': 'Updated connection',
  'connection.disabled': 'Disabled connection',
  'connection.tested': 'Tested connection',
  'connection.discovered': 'Discovered tools',
  'credential.rotated': 'Replaced credential',
  'credential.removed': 'Removed credential',
  'tool.updated': 'Updated tool',
  'agent.created': 'Created agent',
  'agent.updated': 'Updated agent',
  'agent.grants_changed': 'Changed grants',
  'api_key.created': 'Created API key',
  'api_key.revoked': 'Revoked API key',
  'policy.created': 'Created policy',
  'policy.updated': 'Updated policy',
  'policy.deleted': 'Deleted policy',
  'webhook.created': 'Added webhook',
  'webhook.deleted': 'Deleted webhook',
  'user.created': 'Created user',
  'user.updated': 'Updated user',
  'user.password_changed': 'Changed password',
  'workspace.created': 'Created workspace',
  'workspace.updated': 'Updated workspace',
  'workspace.archived': 'Archived workspace',
  'workspace.restored': 'Restored workspace',
  'project.created': 'Created project',
  'member.updated': 'Changed member role',
  'member.removed': 'Removed member',
  'system.seeded': 'Loaded demo data',
};
interface AuditRow {
  id: string;
  action: string;
  actorName: string;
  targetType: string;
  targetId: string | null;
  detail: Record<string, unknown>;
  createdAt: string;
}

function profileTab(reload: () => Promise<void>) {
  const me = state.me;
  if (!me) return h('div');
  const theme = h(
    'select',
    { 'aria-label': 'Theme' },
    (
      [
        ['dark', 'Dark'],
        ['light', 'On'],
      ] as const
    ).map(([v, l]) => h('option', { value: v, selected: document.documentElement.dataset.theme === v }, l)),
  );
  theme.addEventListener('change', () => {
    document.documentElement.dataset.theme = theme.value;
    stored.set('theme', theme.value);
  });
  const badge = h('input', { type: 'checkbox', checked: stored.get('badge') !== 'off' });
  badge.addEventListener('change', () => {
    stored.set('badge', badge.checked ? 'on' : 'off');
    window.dispatchEvent(new Event('toolmesh:approvals'));
  });
  const local = me.authSource === 'local';
  return h(
    'div',
    { class: 'split', style: 'grid-template-columns:repeat(auto-fit,minmax(300px,1fr))' },
    panel(
      'Appearance and notifications',
      h('label', { class: 'field' }, 'Theme', theme),
      h(
        'label',
        { class: 'check' },
        badge,
        h(
          'span',
          {},
          'Show the number of pending approvals',
          h('span', { class: 'hint', style: 'display:block' }, 'These preferences are stored in this browser only.'),
        ),
      ),
    ),
    panel(
      'Profile',
      h('p', { class: 'muted' }, me.username),
      local
        ? form(
            [{ name: 'name', label: 'Name', value: me.name, required: true, minlength: 2 }],
            'Save name',
            async (values) => {
              await send('PATCH', '/me', values);
              toast('Name saved');
              await reload();
              navigate('/settings', true);
            },
          )
        : h('p', {}, 'This account is managed by the LDAP directory.'),
    ),
    local
      ? panel(
          'Password',
          form(
            [
              {
                name: 'currentPassword',
                label: 'Current password',
                type: 'password',
                required: true,
                autocomplete: 'current-password',
              },
              {
                name: 'newPassword',
                label: 'New password',
                type: 'password',
                required: true,
                minlength: 12,
                hint: 'At least 12 characters. Other sessions will be signed out.',
              },
            ],
            'Change password',
            async (values) => {
              await send('PATCH', '/me', values);
              toast('Password changed');
              navigate('/settings', true);
            },
          ),
        )
      : h('span'),
  );
}

function usersTab() {
  const box = h('div', { class: 'stack' });
  const render = () =>
    box.replaceChildren(
      load(async () => {
        const users =
          await get<
            { id: string; name: string; username: string; role: string; active: boolean; authSource: string }[]
          >('/users');
        const roleLabel: Record<string, string> = { owner: 'Owner', admin: 'Admin', member: 'Member' };
        const create = () =>
          dialog('Create user', (close) =>
            form(
              [
                { name: 'name', label: 'Name', required: true, minlength: 2 },
                { name: 'username', label: 'Username or email', required: true, minlength: 3 },
                {
                  name: 'password',
                  label: 'Initial password',
                  type: 'password',
                  required: true,
                  minlength: 12,
                  hint: 'At least 12 characters.',
                },
                {
                  name: 'role',
                  label: 'Role',
                  type: 'select',
                  options: [
                    ['member', 'Member'],
                    ['admin', 'Admin'],
                  ],
                },
              ],
              'Create user',
              async (values) => {
                await send('POST', '/users', values);
                close();
                render();
              },
            ),
          );
        return [
          h(
            'div',
            { class: 'row between' },
            h('p', { class: 'muted' }, 'Give members workspace access on the Workspaces page.'),
            button('Create user', () => void create(), { kind: 'primary' }),
          ),
          table(
            users,
            [
              {
                label: 'User',
                cell: (u) => h('span', {}, u.name, h('span', { class: 'hint', style: 'display:block' }, u.username)),
              },
              { label: 'Source', cell: (u) => (u.authSource === 'ldap' ? 'LDAP' : 'Local') },
              { label: 'Role', cell: (u) => roleLabel[u.role] ?? u.role },
              { label: 'Status', cell: (u) => enabled(u.active) },
              {
                label: '',
                cell: (u) => {
                  if (u.role === 'owner' || u.id === state.me?.id) return '';
                  const patch = async (body: object) => {
                    await send('PATCH', `/users/${u.id}`, body);
                    render();
                  };
                  return h(
                    'div',
                    { class: 'row' },
                    u.authSource === 'local' &&
                      button(u.role === 'admin' ? 'Make member' : 'Make admin', () =>
                        patch({ role: u.role === 'admin' ? 'member' : 'admin' }),
                      ),
                    u.active
                      ? button(
                          'Close',
                          () =>
                            confirmAction(
                              'Close this account?',
                              `${u.name} is signed out immediately. You can reopen the account later.`,
                              'Close account',
                              () => patch({ active: false }),
                            ),
                          { kind: 'danger' },
                        )
                      : button('Open', () => patch({ active: true })),
                  );
                },
              },
            ],
            empty('No users', ''),
          ),
        ];
      }),
    );
  render();
  return box;
}

function auditTab() {
  const list = h('div', { class: 'stack' });
  const rows: AuditRow[] = [];
  const next = async (cursor?: string): Promise<Node[]> => {
    const page = await request<{ data: AuditRow[]; nextCursor: string | null }>(
      'GET',
      `/audit-events?limit=30${cursor ? `&cursor=${cursor}` : ''}`,
    );
    rows.push(...page.data);
    const more = page.nextCursor;
    return [
      table(
        rows,
        [
          { label: 'Time', cell: (r) => dateTime(r.createdAt) },
          { label: 'Who', cell: (r) => r.actorName },
          { label: 'Action', cell: (r) => ACTION_LABEL[r.action] ?? r.action },
          {
            label: 'Target',
            cell: (r) =>
              r.targetType === 'execution' && r.targetId
                ? h('a', { href: `/executions/${r.targetId}` }, 'Open execution')
                : String(r.detail.name ?? r.detail.username ?? r.detail.tool ?? r.detail.prefix ?? 'None'),
          },
          {
            label: '',
            cell: (r) =>
              button('Details', () => void dialog(ACTION_LABEL[r.action] ?? r.action, () => json(r)), {
                kind: 'ghost',
              }),
          },
        ],
        empty('No events', 'Security-related actions appear here.'),
      ),
      ...(more ? [button('Show more', async () => list.replaceChildren(...(await next(more))))] : []),
    ];
  };
  return load(async () => {
    list.replaceChildren(...(await next()));
    return list;
  });
}

const systemTab = () =>
  load(async () => {
    const system = await get<{
      version: string;
      database: boolean;
      worker: boolean;
      ldap: boolean;
      providers: { name: string; adapterVersion: string; simulated: boolean }[];
    }>('/system');
    const row = (label: string, value: Node | string) => [h('dt', {}, label), h('dd', {}, value)];
    return [
      panel(
        'System',
        h(
          'dl',
          {},
          row('Version', system.version),
          row('Database', enabled(system.database)),
          row('Execution worker', system.worker ? enabled(true) : h('span', { class: 'chip bad' }, '✕ Unreachable')),
          row('LDAP sign-in', enabled(system.ldap)),
        ),
      ),
      table(
        system.providers,
        [
          { label: 'Adapter', cell: (p) => p.name },
          { label: 'Version', cell: (p) => p.adapterVersion },
          { label: '', cell: (p) => (p.simulated ? tag('Simulation') : '') },
        ],
        h('p'),
      ),
    ];
  });

export function settings(tab: string, reload: () => Promise<void>) {
  const tabs: [string, string, boolean][] = [
    ['profile', 'Profile', true],
    ['users', 'Users', isOrgAdmin()],
    ['audit', 'Audit log', isOrgAdmin()],
    ['system', 'System', true],
  ];
  const active = tabs.find(([key, , visible]) => key === tab && visible)?.[0] ?? 'profile';
  const content = { profile: () => profileTab(reload), users: usersTab, audit: auditTab, system: systemTab }[
    active
  ] as () => HTMLElement;
  return [
    heading('Settings', state.me?.organization.name ?? ''),
    h(
      'nav',
      { class: 'tabs', 'aria-label': 'Settings sections' },
      tabs
        .filter(([, , v]) => v)
        .map(([key, label]) =>
          h('a', { href: `/settings/${key}`, 'aria-current': key === active ? 'page' : undefined }, label),
        ),
    ),
    content(),
  ];
}
