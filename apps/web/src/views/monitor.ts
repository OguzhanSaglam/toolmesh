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
  ['1', 'Son 24 saat'],
  ['7', 'Son 7 gün'],
  ['14', 'Son 14 gün'],
  ['30', 'Son 30 gün'],
  ['90', 'Son 90 gün'],
];
const percent = (value: number | null) =>
  value === null ? 'Yok' : value.toLocaleString('tr-TR', { style: 'percent', maximumFractionDigits: 1 });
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
        `${number(totals.total)} çağrının ${number(totals.demo)} tanesi örnek`,
      )
    : h('span', { class: 'small muted' }, 'Tamamı gerçek çağrı');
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
  const range = select('days', 'Zaman aralığı', RANGES, '7');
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
                  text: `${pending} çağrı onayınızı bekliyor`,
                  href: '/approvals',
                  action: 'Onaylara git',
                  tone: 'warn',
                },
              ]
            : []),
          ...connections
            .filter((c) => ['failed', 'degraded'].includes(c.status))
            .map((c) => ({
              text: `${c.name} bağlantısında sorun var`,
              href: '/connections',
              action: 'Bağlantıyı incele',
              tone: 'bad',
            })),
          ...connections
            .filter((c) => c.status === 'draft')
            .map((c) => ({
              text: `${c.name} henüz sınanmadı`,
              href: '/connections',
              action: 'Bağlantıyı sına',
              tone: 'info',
            })),
          ...(waiting.length
            ? [
                {
                  text: `${waiting.length} araç inceleme bekliyor`,
                  href: '/catalog?enabled=false',
                  action: 'Araçları incele',
                  tone: 'info',
                },
              ]
            : []),
        ];
        return h(
          'div',
          { class: 'stack', style: 'gap:36px' },
          h('section', { class: 'stack tight', 'aria-label': 'Çağrı akışı' }, provenance(t), flowMap(data.flow)),
          h(
            'div',
            { class: 'split', style: 'gap:36px' },
            panel(
              'Çağrı hacmi',
              kpis([
                ['Toplam çağrı', number(t.total)],
                ['Durdurulan', number(t.denied)],
                ['Başarısızlık oranı', percent(t.failureRate)],
                ['Tipik süre', duration(t.p50)],
              ]),
              volumeChart(data.series, data.unit),
            ),
            panel(
              'Yapılacaklar',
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
                : h('p', { class: 'muted' }, 'Bekleyen iş yok. Tüm bağlantılar çalışıyor.'),
            ),
          ),
          panel(
            h(
              'div',
              { class: 'row between' },
              h('h2', {}, 'Son çağrılar'),
              h('a', { href: '/executions' }, 'Tümünü gör'),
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
      'Genel bakış',
      'Çağrılar soldan girer, politika kapısından geçer ve sağlayıcılara dağılır.',
      range,
      can('admin') && h('a', { class: 'button', href: '/agents?new=1' }, 'Agent oluştur'),
      can('admin') && h('a', { class: 'button primary', href: '/connections?new=1' }, 'Bağlantı ekle'),
    ),
    body,
  ];
}

export function executions(params: URLSearchParams) {
  const results = h('div', { class: 'stack' });
  const filters = h('form', { class: 'filters', 'aria-label': 'Filtreler' });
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
        executionTable(rows, empty('Eşleşen çağrı yok', 'Filtreleri değiştirerek yeniden deneyin.')),
        ...(more ? [button('Daha fazla göster', async () => list.replaceChildren(...(await next(more))))] : []),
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
          'Durum',
          [
            ['', 'Tüm durumlar'],
            ...['succeeded', 'failed', 'timed_out', 'denied', 'awaiting_approval', 'running'].map(
              (v): [string, string] => [v, STATUS_LABEL[v] ?? v],
            ),
          ],
          params.get('status') ?? '',
        ),
        select(
          'agentId',
          'Agent',
          [['', 'Tüm agentlar'], ...agents.map((a): [string, string] => [a.id, a.name])],
          params.get('agentId') ?? '',
        ),
        select(
          'toolId',
          'Araç',
          [['', 'Tüm araçlar'], ...tools.map((t): [string, string] => [t.id, t.name])],
          params.get('toolId') ?? '',
        ),
        select('risk', 'Risk', [['', 'Tüm riskler'], ...Object.entries(RISK_LABEL)]),
        h('input', { type: 'date', name: 'from', 'aria-label': 'Başlangıç tarihi' }),
        h('input', { type: 'date', name: 'to', 'aria-label': 'Bitiş tarihi' }),
      );
      filters.addEventListener('change', run);
      run();
    })
    .catch(run);
  return [heading('Çağrılar', 'Her çağrının kararı, denemeleri ve sonucu.'), filters, results];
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
            e.isDemo ? 'Demo kaydında içerik yok.' : 'Yok veya bu çalışma alanında saklanmıyor.',
          )
        : json(value);
    return [
      h('a', { href: '/executions' }, 'Çağrılara dön'),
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
          'Yeniden çalıştır',
          async () => {
            const result = await request<InvokeResult>('POST', `/executions/${id}/replay`);
            toast('Çağrı yeniden çalıştırıldı');
            navigate(`/executions/${result.executionId}`);
          },
          { disabled: !e.replay.allowed || !can('operator'), title: e.replay.reason ?? '' },
        ),
      ),
      e.replay.reason && h('p', { class: 'small muted' }, `Yeniden çalıştırılamaz: ${e.replay.reason}`),
      e.errorMessage && h('p', { class: 'notice bad' }, h('b', {}, `${e.errorCode}: `), e.errorMessage),
      panel(
        'Politika kararı',
        e.decision
          ? h(
              'div',
              { class: 'stack' },
              h('p', {}, e.decision.explanation, ' ', h('code', { class: 'muted' }, e.decision.reasonCode)),
              gates(e.decision.trace),
            )
          : h('p', { class: 'muted' }, 'Karar kaydı yok.'),
        e.approval &&
          h(
            'div',
            { class: 'row' },
            'İnsan onayı:',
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
          panel('İstek', h('p', { class: 'small muted' }, 'Hassas alanlar gizlenmiştir.'), kept(e.input)),
          panel('Yanıt', kept(e.result)),
          panel(
            'Denemeler',
            table(
              e.attempts,
              [
                { label: 'No', cell: (a) => a.number },
                { label: 'Sonuç', cell: (a) => status(a.ok ? 'succeeded' : 'failed') },
                { label: 'Süre', cell: (a) => duration(a.durationMs) },
                { label: 'Hata', cell: (a) => a.errorMessage ?? 'Yok', nowrap: false },
              ],
              h('p', { class: 'muted' }, 'Sağlayıcıya istek gönderilmedi.'),
            ),
          ),
        ),
        panel(
          'İz bilgisi',
          h(
            'dl',
            {},
            Object.entries({
              İz: h('code', {}, e.traceId),
              Agent: h(
                'a',
                { href: `/agents/${e.agentName ? (e as unknown as { agentId: string }).agentId : ''}` },
                e.agentName,
              ),
              Bağlantı: e.connectionName,
              'Araç sürümü': `v${e.toolVersion}`,
              Adapter: e.adapterVersion,
              Oluşturuldu: `${dateTime(e.createdAt)} (${preciseTime(e.createdAt)})`,
              Başladı: preciseTime(e.startedAt) || 'Başlamadı',
              Bitti: preciseTime(e.finishedAt) || 'Bitmedi',
              'Toplam süre': duration(e.durationMs),
              'İstek boyutu': `${number(e.requestBytes)} bayt`,
              'Yanıt boyutu': e.responseBytes === null ? 'Yok' : `${number(e.responseBytes)} bayt`,
            }).flatMap(([label, value]) => [h('dt', {}, label), h('dd', {}, value)]),
            e.replayOf && [
              h('dt', {}, 'Kaynak çağrı'),
              h('dd', {}, h('a', { href: `/executions/${e.replayOf}` }, 'Aç')),
            ],
          ),
        ),
      ),
    ].filter((n) => n instanceof Node) as Node[];
  });
}

export function analytics() {
  const body = h('div', { class: 'stack' });
  const range = select('days', 'Zaman aralığı', RANGES, '14');
  const environment = select('environment', 'Ortam', [['', 'Tüm ortamlar'], ...Object.entries(ENV_LABEL)]);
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
            ['Başarılı', number(t.succeeded)],
            ['Başarısız', number(t.failed)],
            ['Reddedilen', number(t.denied)],
            ['Başarısızlık oranı', percent(t.failureRate)],
          ]),
          panel(
            h('div', { class: 'row between' }, h('h2', {}, 'Zamana göre çağrılar'), provenance(t)),
            volumeChart(data.series, data.unit),
          ),
          h(
            'div',
            {},
            h('h2', {}, 'Başarılı çağrıların süresi'),
            h(
              'p',
              { class: 'muted small' },
              'Çağrıların yarısı p50, yüzde 95’i p95, yüzde 99’u p99 değerinden kısa sürdü.',
            ),
          ),
          h(
            'section',
            { class: 'kpis', 'aria-label': 'Süre yüzdelikleri' },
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
              'En çok çağrılan araçlar',
              barList(data.topTools, (id) => `/executions?toolId=${id}`),
            ),
            panel(
              'En etkin agentlar',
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
      'Analitik',
      'Kayıtlı çağrılardan hesaplanan ölçümler.',
      button('CSV indir', () => {
        window.location.assign(`/api/v1/analytics/export.csv${parameters()}`);
      }),
    ),
    h(
      'div',
      { class: 'filters' },
      range,
      environment,
      h('label', { class: 'check', style: 'align-items:center;flex:none' }, demo, 'Demo verisini dahil et'),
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
    dialog(approve ? 'İsteği onayla' : 'İsteği reddet', (close) =>
      form(
        [
          h(
            'p',
            {},
            approve
              ? `${approval.toolName} aracı onaydan sonra hemen çalıştırılacak.`
              : `${approval.toolName} aracı çalıştırılmayacak.`,
          ),
          { name: 'note', label: 'Karar notu', hint: 'İsteğe bağlı. Denetim kaydında görünür.' },
        ],
        approve ? 'Onayla ve çalıştır' : 'Reddet',
        async (values) => {
          const result = await request<InvokeResult>('POST', `/approvals/${approval.id}/decision`, {
            decision: approve ? 'approve' : 'reject',
            note: values.note,
          });
          close();
          render();
          window.dispatchEvent(new Event('toolmesh:approvals'));
          if (approve) dialog('Çağrı sonucu', () => resultView(result));
          else toast('İstek reddedildi');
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
                          button('Reddet', () => void decide(a, false), { kind: 'danger' }),
                          button('Onayla', () => void decide(a, true), { kind: 'primary' }),
                        ),
                    ),
                    h(
                      'p',
                      {},
                      `${a.agentName} istedi, `,
                      ago(a.createdAt),
                      '. ',
                      a.reason,
                      ' Süre sonu: ',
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
                empty('Bekleyen onay yok', 'Yıkıcı ve ayrıcalıklı araçlar çağrıldığında istek burada bekler.'),
              ),
          h('h2', {}, 'Sonuçlanan istekler'),
          table(
            done,
            [
              { label: 'Araç', cell: (a) => h('a', { href: `/executions/${a.executionId}` }, a.toolName) },
              { label: 'Agent', cell: (a) => a.agentName },
              { label: 'Karar', cell: (a) => status(a.status) },
              { label: 'Karar veren', cell: (a) => a.decidedByName ?? 'Yok' },
              { label: 'Not', cell: (a) => a.decisionNote ?? 'Yok', nowrap: false },
              { label: 'Zaman', cell: (a) => ago(a.decidedAt) },
            ],
            h('p', { class: 'muted' }, 'Henüz sonuçlanan istek yok.'),
          ),
        ];
      }),
    );
  render();
  return [heading('Onaylar', 'İnsan kararı bekleyen çağrılar. İçerik onaydan sonra değiştirilemez.'), body];
}

export const pendingCount = async () =>
  state.workspaceId ? (await get<unknown[]>(`/approvals${query({ status: 'pending' })}`)).length : 0;
