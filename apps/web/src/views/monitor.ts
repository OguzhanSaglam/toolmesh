import type { Environment, GateResult, JsonObject, Risk } from '@toolmesh/core';
import { h } from '../dom.ts';
import { can, get, query, request, state, type Agent, type Tool } from '../state.ts';
import {
  ago,
  barList,
  button,
  code,
  dateTime,
  demoTag,
  dialog,
  duration,
  empty,
  ENV_LABEL,
  form,
  gates,
  heading,
  json,
  load,
  number,
  panel,
  plural,
  preciseTime,
  readForm,
  RISK_LABEL,
  risk,
  status,
  STATUS_LABEL,
  table,
  tag,
  toast,
  volumeChart,
  type Point,
} from '../ui.ts';
import { flowMap, type FlowData } from '../flow.ts';
import { navigate } from '../router.ts';
import { executionTable, resultView, type ExecutionRow, type InvokeResult } from './common.ts';
import type { ConnectionRow } from './registry.ts';

interface Overview {
  unit: 'hour' | 'day';
  totals: {
    total: number;
    succeeded: number;
    failed: number;
    denied: number;
    demo: number;
    failureRate: number | null;
    p50: number | null;
    p95: number | null;
    p99: number | null;
  };
  series: Point[];
  topTools: { id: string; name: string; count: number }[];
  topAgents: { id: string; name: string; count: number }[];
  flow: FlowData;
  inventory: { connected: number; connections: number; tools: number };
}
const RANGES: [string, string][] = [
  ['1', 'Last 24 hours'],
  ['7', 'Last 7 days'],
  ['14', 'Last 14 days'],
  ['30', 'Last 30 days'],
  ['90', 'Last 90 days'],
];
const percent = (value: number | null) =>
  value === null ? 'None' : value.toLocaleString('en-GB', { style: 'percent', maximumFractionDigits: 1 });
const kpis = (items: [string, string][]) =>
  h(
    'section',
    { class: 'kpis' },
    items.map(([label, value]) =>
      h('div', {}, h('span', { class: 'muted small' }, label), h('strong', { class: 'num' }, value)),
    ),
  );
const provenance = (totals: Overview['totals']) =>
  totals.demo > 0
    ? h(
        'span',
        { class: 'row small muted' },
        demoTag(),
        `${number(totals.total)} executions, ${number(totals.demo)} of them sample data`,
      )
    : h('span', { class: 'small muted' }, 'All real executions');
const select = (name: string, label: string, options: [string, string][], value = '') =>
  h(
    'select',
    { name, 'aria-label': label },
    options.map(([v, text]) => h('option', { value: v, selected: v === value }, text)),
  );

interface Todo {
  text: string;
  href: string;
  action: string;
  tone: string;
}

export function overview() {
  const body = h('div', { class: 'stack', style: 'gap:36px' });
  const range = select('days', 'Time range', RANGES, '7');
  const render = () =>
    body.replaceChildren(
      load(async () => {
        const [data, recent, connections, pending, waiting] = await Promise.all([
          get<Overview>(`/analytics/overview${query({ days: range.value })}`),
          get<ExecutionRow[]>(`/executions${query({ limit: 6 })}`),
          get<ConnectionRow[]>(`/connections${query({})}`),
          pendingCount(),
          get<Tool[]>(`/catalog/tools${query({ enabled: 'false' })}`),
        ]);
        const t = data.totals;
        const todos: Todo[] = [
          ...(pending
            ? [
                {
                  text: `${plural(pending, 'execution')} waiting for your approval`,
                  href: '/approvals',
                  action: 'Go to approvals',
                  tone: 'warn',
                },
              ]
            : []),
          ...connections
            .filter((c) => ['failed', 'degraded'].includes(c.status))
            .map((c) => ({
              text: `${c.name} has a problem`,
              href: '/connections',
              action: 'Check connection',
              tone: 'bad',
            })),
          ...connections
            .filter((c) => c.status === 'draft')
            .map((c) => ({
              text: `${c.name} has not been tested yet`,
              href: '/connections',
              action: 'Test connection',
              tone: 'info',
            })),
          ...(waiting.length
            ? [
                {
                  text: `${plural(waiting.length, 'tool')} waiting for review`,
                  href: '/catalog?enabled=false',
                  action: 'Review tools',
                  tone: 'info',
                },
              ]
            : []),
        ];
        return h(
          'div',
          { class: 'stack', style: 'gap:36px' },
          h('section', { class: 'stack tight', 'aria-label': 'Execution flow' }, provenance(t), flowMap(data.flow)),
          h(
            'div',
            { class: 'split', style: 'gap:36px' },
            panel(
              'Execution volume',
              kpis([
                ['Total executions', number(t.total)],
                ['Stopped', number(t.denied)],
                ['Failure rate', percent(t.failureRate)],
                ['Typical duration', duration(t.p50)],
              ]),
              volumeChart(data.series, data.unit),
            ),
            panel(
              'To do',
              todos.length
                ? h(
                    'ul',
                    { class: 'todo' },
                    todos
                      .slice(0, 6)
                      .map((todo) =>
                        h(
                          'li',
                          {},
                          h(
                            'span',
                            { class: `chip ${todo.tone}`, style: 'font-size:15px;white-space:normal' },
                            todo.text,
                          ),
                          h('a', { href: todo.href, style: 'flex:none' }, todo.action),
                        ),
                      ),
                  )
                : h('p', { class: 'muted' }, 'Nothing is waiting. All connections are working.'),
            ),
          ),
          panel(
            h(
              'div',
              { class: 'row between' },
              h('h2', {}, 'Recent executions'),
              h('a', { href: '/executions' }, 'View all'),
            ),
            executionTable(recent),
          ),
        );
      }),
    );
  range.addEventListener('change', render);
  render();
  return [
    heading(
      'Overview',
      'Calls enter on the left, pass the policy gate and fan out to providers.',
      range,
      can('admin') && h('a', { class: 'button', href: '/agents?new=1' }, 'Create agent'),
      can('admin') && h('a', { class: 'button primary', href: '/connections?new=1' }, 'Add connection'),
    ),
    body,
  ];
}

export function executions(params: URLSearchParams) {
  const results = h('div', { class: 'stack' });
  const filters = h('form', { class: 'filters', 'aria-label': 'Filters' });
  const run = () => {
    const values = readForm(filters);
    const list = h('div', { class: 'stack' });
    const rows: ExecutionRow[] = [];
    const next = async (cursor?: string): Promise<Node[]> => {
      const page = await request<{ data: ExecutionRow[]; nextCursor: string | null }>(
        'GET',
        `/executions${query({
          ...{
            status: String(values.status),
            agentId: String(values.agentId),
            toolId: String(values.toolId),
            risk: String(values.risk),
            cursor,
          },
          from: values.from ? new Date(`${values.from}T00:00:00`).toISOString() : undefined,
          to: values.to ? new Date(new Date(`${values.to}T00:00:00`).getTime() + 86_400_000).toISOString() : undefined,
        })}`,
      );
      rows.push(...page.data);
      const more = page.nextCursor;
      return [
        executionTable(rows, empty('No matching executions', 'Change the filters and try again.')),
        ...(more ? [button('Show more', async () => list.replaceChildren(...(await next(more))))] : []),
      ];
    };
    results.replaceChildren(
      load(async () => {
        list.replaceChildren(...(await next()));
        return list;
      }),
    );
  };
  void Promise.all([get<Agent[]>(`/agents${query({})}`), get<Tool[]>(`/catalog/tools${query({})}`)])
    .then(([agents, tools]) => {
      filters.append(
        select(
          'status',
          'Status',
          [
            ['', 'All statuses'],
            ...['succeeded', 'failed', 'timed_out', 'denied', 'awaiting_approval', 'running'].map(
              (v): [string, string] => [v, STATUS_LABEL[v] ?? v],
            ),
          ],
          params.get('status') ?? '',
        ),
        select(
          'agentId',
          'Agent',
          [['', 'All agents'], ...agents.map((a): [string, string] => [a.id, a.name])],
          params.get('agentId') ?? '',
        ),
        select(
          'toolId',
          'Tool',
          [['', 'All tools'], ...tools.map((t): [string, string] => [t.id, t.name])],
          params.get('toolId') ?? '',
        ),
        select('risk', 'Risk', [['', 'All risk tiers'], ...Object.entries(RISK_LABEL)]),
        h('input', { type: 'date', name: 'from', 'aria-label': 'Start date' }),
        h('input', { type: 'date', name: 'to', 'aria-label': 'End date' }),
      );
      filters.addEventListener('change', run);
      run();
    })
    .catch(run);
  return [heading('Executions', 'The decision, attempts and result of every call.'), filters, results];
}

interface ExecutionDetail extends ExecutionRow {
  traceId: string;
  toolId: string;
  toolVersion: number;
  adapterVersion: string;
  connectionName: string;
  decision: { outcome: string; reasonCode: string; explanation: string; trace: GateResult[] } | null;
  input: JsonObject | null;
  result: unknown;
  requestBytes: number;
  responseBytes: number | null;
  errorMessage: string | null;
  startedAt: string | null;
  finishedAt: string | null;
  replayOf: string | null;
  attempts: {
    number: number;
    ok: boolean;
    durationMs: number;
    errorCode: string | null;
    errorMessage: string | null;
    createdAt: string;
  }[];
  approval: { id: string; status: string; decisionNote: string | null; decidedAt: string | null } | null;
  replay: { allowed: boolean; reason: string | null };
}

export function executionDetail(id: string) {
  return load(async () => {
    const e = await get<ExecutionDetail>(`/executions/${id}`);
    const kept = (value: unknown) =>
      value === null || value === undefined
        ? h(
            'p',
            { class: 'muted' },
            e.isDemo ? 'Demo records have no content.' : 'None, or not stored in this workspace.',
          )
        : json(value);
    return [
      h('a', { href: '/executions' }, 'Back to executions'),
      heading(
        e.toolName,
        h(
          'span',
          { class: 'row' },
          status(e.status),
          risk(e.risk),
          tag(ENV_LABEL[e.environment]),
          e.isDemo && demoTag(),
        ),
        button(
          'Replay',
          async () => {
            const result = await request<InvokeResult>('POST', `/executions/${id}/replay`);
            toast('Execution replayed');
            navigate(`/executions/${result.executionId}`);
          },
          { disabled: !e.replay.allowed || !can('operator'), title: e.replay.reason ?? '' },
        ),
      ),
      e.replay.reason && h('p', { class: 'small muted' }, `Cannot be replayed: ${e.replay.reason}`),
      e.errorMessage && h('p', { class: 'notice bad' }, h('b', {}, `${e.errorCode}: `), e.errorMessage),
      panel(
        'Policy decision',
        e.decision
          ? h(
              'div',
              { class: 'stack' },
              h('p', {}, e.decision.explanation, ' ', h('code', { class: 'muted' }, e.decision.reasonCode)),
              gates(e.decision.trace),
            )
          : h('p', { class: 'muted' }, 'No decision recorded.'),
        e.approval &&
          h(
            'div',
            { class: 'row' },
            'Human approval:',
            status(e.approval.status),
            e.approval.decidedAt && dateTime(e.approval.decidedAt),
            e.approval.decisionNote && h('span', { class: 'muted' }, e.approval.decisionNote),
          ),
      ),
      h(
        'div',
        { class: 'split' },
        h(
          'div',
          { class: 'stack' },
          panel('Request', h('p', { class: 'small muted' }, 'Sensitive fields are redacted.'), kept(e.input)),
          panel('Response', kept(e.result)),
          panel(
            'Attempts',
            table(
              e.attempts,
              [
                { label: 'No', cell: (a) => a.number },
                { label: 'Result', cell: (a) => status(a.ok ? 'succeeded' : 'failed') },
                { label: 'Duration', cell: (a) => duration(a.durationMs) },
                { label: 'Error', cell: (a) => a.errorMessage ?? 'None', nowrap: false },
              ],
              h('p', { class: 'muted' }, 'No request was sent to the provider.'),
            ),
          ),
        ),
        panel(
          'Trace',
          h(
            'dl',
            {},
            Object.entries({
              Trace: h('code', {}, e.traceId),
              Agent: h(
                'a',
                { href: `/agents/${e.agentName ? (e as unknown as { agentId: string }).agentId : ''}` },
                e.agentName,
              ),
              Connection: e.connectionName,
              'Tool version': `v${e.toolVersion}`,
              Adapter: e.adapterVersion,
              Created: `${dateTime(e.createdAt)} (${preciseTime(e.createdAt)})`,
              Started: preciseTime(e.startedAt) || 'Not started',
              Finished: preciseTime(e.finishedAt) || 'Not finished',
              'Total duration': duration(e.durationMs),
              'Request size': `${number(e.requestBytes)} bytes`,
              'Response size': e.responseBytes === null ? 'None' : `${number(e.responseBytes)} bytes`,
            }).flatMap(([label, value]) => [h('dt', {}, label), h('dd', {}, value)]),
            e.replayOf && [
              h('dt', {}, 'Replayed from'),
              h('dd', {}, h('a', { href: `/executions/${e.replayOf}` }, 'Open')),
            ],
          ),
        ),
      ),
    ].filter((n) => n instanceof Node) as Node[];
  });
}

export function analytics() {
  const body = h('div', { class: 'stack' });
  const range = select('days', 'Time range', RANGES, '14');
  const environment = select('environment', 'Environment', [['', 'All environments'], ...Object.entries(ENV_LABEL)]);
  const demo = h('input', { type: 'checkbox', checked: true });
  const parameters = () =>
    query({ days: range.value, environment: environment.value, includeDemo: String(demo.checked) });
  const render = () =>
    body.replaceChildren(
      load(async () => {
        const data = await get<Overview>(`/analytics/overview${parameters()}`);
        const t = data.totals;
        return [
          kpis([
            ['Succeeded', number(t.succeeded)],
            ['Failed', number(t.failed)],
            ['Denied', number(t.denied)],
            ['Failure rate', percent(t.failureRate)],
          ]),
          panel(
            h('div', { class: 'row between' }, h('h2', {}, 'Executions over time'), provenance(t)),
            volumeChart(data.series, data.unit),
          ),
          h(
            'div',
            {},
            h('h2', {}, 'Duration of successful executions'),
            h(
              'p',
              { class: 'muted small' },
              'Half of the executions were faster than p50, 95 percent faster than p95 and 99 percent faster than p99.',
            ),
          ),
          h(
            'section',
            { class: 'kpis', 'aria-label': 'Duration percentiles' },
            (
              [
                ['p50', t.p50],
                ['p95', t.p95],
                ['p99', t.p99],
              ] as const
            ).map(([label, value]) =>
              h(
                'div',
                { style: 'border-top:0' },
                h('span', { class: 'muted small' }, label),
                h('strong', { class: 'num' }, duration(value)),
              ),
            ),
          ),
          h(
            'div',
            { class: 'split', style: 'grid-template-columns:repeat(auto-fit,minmax(280px,1fr))' },
            panel(
              'Most used tools',
              barList(data.topTools, (id) => `/executions?toolId=${id}`),
            ),
            panel(
              'Most active agents',
              barList(data.topAgents, (id) => `/agents/${id}`),
            ),
          ),
        ];
      }),
    );
  for (const control of [range, environment, demo]) control.addEventListener('change', render);
  render();
  return [
    heading(
      'Analytics',
      'Metrics calculated from recorded executions.',
      button('Download CSV', () => {
        window.location.assign(`/api/v1/analytics/export.csv${parameters()}`);
      }),
    ),
    h(
      'div',
      { class: 'filters' },
      range,
      environment,
      h('label', { class: 'check', style: 'align-items:center;flex:none' }, demo, 'Include demo data'),
    ),
    body,
  ];
}

interface Approval {
  id: string;
  executionId: string;
  status: string;
  toolName: string;
  agentName: string;
  risk: Risk;
  environment: Environment;
  inputPreview: JsonObject;
  reason: string;
  expiresAt: string;
  createdAt: string;
  decidedAt: string | null;
  decidedByName: string | null;
  decisionNote: string | null;
}

export function approvals() {
  const body = h('div', { class: 'stack' });
  const decide = (approval: Approval, approve: boolean) =>
    dialog(approve ? 'Approve request' : 'Reject request', (close) =>
      form(
        [
          h(
            'p',
            {},
            approve ? `${approval.toolName} runs as soon as you approve it.` : `${approval.toolName} will not run.`,
          ),
          { name: 'note', label: 'Decision note', hint: 'Optional. Appears in the audit log.' },
        ],
        approve ? 'Approve and run' : 'Reject',
        async (values) => {
          const result = await request<InvokeResult>('POST', `/approvals/${approval.id}/decision`, {
            decision: approve ? 'approve' : 'reject',
            note: values.note,
          });
          close();
          render();
          window.dispatchEvent(new Event('toolmesh:approvals'));
          if (approve) dialog('Execution result', () => resultView(result));
          else toast('Request rejected');
        },
      ),
    );
  const render = () =>
    body.replaceChildren(
      load(async () => {
        const rows = await get<Approval[]>(`/approvals${query({})}`);
        const pending = rows.filter((r) => r.status === 'pending');
        const done = rows.filter((r) => r.status !== 'pending');
        return [
          pending.length
            ? h(
                'div',
                { class: 'stack' },
                pending.map((a) =>
                  h(
                    'section',
                    { class: 'panel stack' },
                    h(
                      'div',
                      { class: 'row between' },
                      h('div', { class: 'row' }, h('h2', {}, a.toolName), risk(a.risk), tag(ENV_LABEL[a.environment])),
                      can('admin') &&
                        h(
                          'div',
                          { class: 'row' },
                          button('Reject', () => void decide(a, false), { kind: 'danger' }),
                          button('Approve', () => void decide(a, true), { kind: 'primary' }),
                        ),
                    ),
                    h(
                      'p',
                      {},
                      `${a.agentName} requested this `,
                      ago(a.createdAt),
                      '. ',
                      a.reason,
                      ' Expires ',
                      ago(a.expiresAt),
                      '.',
                    ),
                    code(JSON.stringify(a.inputPreview, null, 2)),
                  ),
                ),
              )
            : h(
                'div',
                { class: 'panel' },
                empty('No pending approvals', 'Calls to destructive and privileged tools wait here.'),
              ),
          h('h2', {}, 'Closed requests'),
          table(
            done,
            [
              { label: 'Tool', cell: (a) => h('a', { href: `/executions/${a.executionId}` }, a.toolName) },
              { label: 'Agent', cell: (a) => a.agentName },
              { label: 'Decision', cell: (a) => status(a.status) },
              { label: 'Decided by', cell: (a) => a.decidedByName ?? 'None' },
              { label: 'Note', cell: (a) => a.decisionNote ?? 'None', nowrap: false },
              { label: 'Time', cell: (a) => ago(a.decidedAt) },
            ],
            h('p', { class: 'muted' }, 'No closed requests yet.'),
          ),
        ];
      }),
    );
  render();
  return [heading('Approvals', 'Calls waiting for a human decision. The content cannot change after approval.'), body];
}

export const pendingCount = async () =>
  state.workspaceId ? (await get<unknown[]>(`/approvals${query({ status: 'pending' })}`)).length : 0;
