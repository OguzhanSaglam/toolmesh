import type { Environment, ExecutionStatus, JsonObject, PolicyDecision, Risk, SchemaIssue } from '@toolmesh/core';
import { h } from '../dom.ts';
import { can, get, query, request, RequestError, send, type Agent, type Tool, type ToolDetail } from '../state.ts';
import {
  ago,
  button,
  demoTag,
  dialog,
  duration,
  empty,
  form,
  gates,
  json,
  parseJson,
  risk,
  sampleInput,
  status,
  table,
} from '../ui.ts';

export interface ExecutionRow {
  id: string;
  status: ExecutionStatus;
  risk: Risk;
  environment: Environment;
  durationMs: number | null;
  attemptCount: number;
  errorCode: string | null;
  isDemo: boolean;
  createdAt: string;
  toolName: string;
  agentName: string;
}
export interface InvokeResult {
  executionId: string;
  status: ExecutionStatus;
  approvalRequired: boolean;
  result: unknown;
  error: { code: string; message: string } | null;
}

export const executionTable = (rows: ExecutionRow[], none?: Node) => {
  const view = table(
    rows,
    [
      {
        label: 'Araç',
        cell: (r) =>
          h('span', { class: 'row' }, h('a', { href: `/executions/${r.id}` }, r.toolName), r.isDemo && demoTag()),
      },
      { label: 'Agent', cell: (r) => r.agentName },
      { label: 'Durum', cell: (r) => status(r.status) },
      { label: 'Risk', cell: (r) => risk(r.risk) },
      { label: 'Süre', cell: (r) => h('span', { class: 'num' }, duration(r.durationMs)) },
      { label: 'Zaman', cell: (r) => ago(r.createdAt) },
    ],
    none ?? empty('Henüz çağrı yok', 'Bir agent araç çağırdığında kayıt burada görünür.'),
  );
  if (rows.length) view.classList.add('compact');
  return view;
};

export function resultView(result: InvokeResult) {
  return h(
    'div',
    { class: 'stack tight' },
    h(
      'div',
      { class: 'row between' },
      status(result.status),
      h('a', { href: `/executions/${result.executionId}` }, 'Çağrı ayrıntısını aç'),
    ),
    result.approvalRequired && h('p', {}, 'Araç çalıştırılmadı. İstek onay kuyruğuna alındı.'),
    result.error && h('p', { class: 'error' }, result.error.message),
    result.result !== null && json(result.result),
  );
}

export async function toolRunner(options: { mode: 'invoke' | 'simulate'; tool?: Tool }): Promise<HTMLElement> {
  const [agents, tools] = await Promise.all([
    get<Agent[]>(`/agents${query({})}`),
    get<Tool[]>(`/catalog/tools${query({})}`),
  ]);
  if (!agents.length)
    return empty(
      'Önce bir agent gerekiyor',
      'Araçlar her zaman bir agent adına çalıştırılır.',
      h('a', { class: 'button', href: '/agents' }, 'Agentlara git'),
    );
  if (!tools.length)
    return empty(
      'Önce bir araç gerekiyor',
      'Bir bağlantıdan araç keşfedin.',
      h('a', { class: 'button', href: '/connections' }, 'Bağlantılara git'),
    );
  const output = h('div', { 'aria-live': 'polite' });
  const fields = form(
    [
      { name: 'agentId', label: 'Agent', type: 'select', options: agents.map((a) => [a.id, a.name]) },
      ...(options.tool
        ? []
        : [
            {
              name: 'toolId',
              label: 'Araç',
              type: 'select' as const,
              options: tools.map((t) => [t.id, `${t.name} (${t.connectionName})`] as [string, string]),
            },
          ]),
      { name: 'input', label: 'Girdi (JSON)', type: 'textarea', value: '{}' },
    ],
    options.mode === 'invoke' ? 'Çalıştır' : 'Kararı göster',
    async (values) => {
      const toolId = options.tool?.id ?? String(values.toolId);
      const input = parseJson(String(values.input));
      output.replaceChildren();
      if (options.mode === 'invoke') {
        try {
          const result = await request<InvokeResult>('POST', `/tools/${toolId}/invoke`, {
            agentId: values.agentId,
            input,
          });
          output.replaceChildren(resultView(result));
        } catch (error) {
          const id =
            error instanceof RequestError ? (error.details as { executionId?: string } | null)?.executionId : undefined;
          if (!id) throw error;
          const issues = ((error as RequestError).details as { issues?: SchemaIssue[] }).issues ?? [];
          output.replaceChildren(
            h(
              'div',
              { class: 'notice bad stack tight' },
              h('b', {}, (error as Error).message),
              issues.map((i) => h('p', { class: 'small mono' }, `${i.path}: ${i.message}`)),
              h('a', { href: `/executions/${id}` }, 'Kaydı aç'),
            ),
          );
        }
        return;
      }
      const { decision, issues } = await send<{ decision: PolicyDecision; issues: SchemaIssue[] }>(
        'POST',
        '/policies/evaluate',
        { agentId: values.agentId, toolId, input },
      );
      const label = { allow: 'İzin verilir', deny: 'Reddedilir', approval_required: 'Onay beklenir' }[decision.outcome];
      output.replaceChildren(
        h(
          'div',
          { class: 'stack' },
          h(
            'div',
            {},
            h('h3', {}, label),
            h('p', {}, decision.explanation),
            h('code', { class: 'muted' }, decision.reasonCode),
          ),
          gates(decision.trace),
          issues.length > 0 &&
            h(
              'div',
              { class: 'notice bad' },
              h('b', {}, 'Girdi şemaya uymuyor'),
              issues.map((i) => h('p', { class: 'small mono' }, `${i.path}: ${i.message}`)),
            ),
        ),
      );
    },
  );
  const fill = async (toolId: string) => {
    const detail = await get<ToolDetail>(`/catalog/tools/${toolId}`);
    const area = fields.elements.namedItem('input') as HTMLTextAreaElement;
    area.value = JSON.stringify(sampleInput(detail.inputSchema), null, 2);
  };
  const toolSelect = fields.elements.namedItem('toolId') as HTMLSelectElement | null;
  toolSelect?.addEventListener('change', () => void fill(toolSelect.value));
  await fill(options.tool?.id ?? tools[0]?.id ?? '');
  return h('div', { class: 'stack' }, fields, output);
}

export async function testTool(tool: Tool) {
  const content = await toolRunner({ mode: 'invoke', tool });
  dialog(`${tool.name} aracını sına`, () =>
    h(
      'div',
      { class: 'stack' },
      h('p', { class: 'muted' }, 'Çağrı gerçek politika denetiminden geçer ve kaydedilir.'),
      content,
    ),
  );
}

export async function editTool(tool: Tool | ToolDetail, done: () => void) {
  dialog(`${tool.name} aracını incele`, (close) =>
    form(
      [
        h(
          'p',
          { class: 'muted' },
          'Risk seviyesini ve tekrar güvenliğini doğrulayın. Sağlayıcının bildirdiği değerler yalnızca öneridir.',
        ),
        {
          ...{ name: 'risk', label: 'Risk seviyesi', type: 'select', value: tool.risk },
          options: [
            ['read', 'Okuma'],
            ['write', 'Yazma'],
            ['destructive', 'Yıkıcı (her zaman onay ister)'],
            ['privileged', 'Ayrıcalıklı (her zaman onay ister)'],
          ],
        },
        {
          name: 'idempotent',
          label: 'Tekrar çalıştırmak güvenli',
          type: 'checkbox',
          value: tool.idempotent,
          hint: 'Açıksa geçici hatalarda otomatik yeniden denenir.',
        },
        { name: 'enabled', label: 'Çalışma alanında etkin', type: 'checkbox', value: tool.enabled || !tool.reviewedAt },
      ],
      'Kaydet',
      async (values) => {
        await send('PATCH', `/catalog/tools/${tool.id}`, values as JsonObject);
        close();
        done();
      },
    ),
  );
}

export const adminButton = (label: string, action: () => unknown, kind?: string) =>
  can('admin') ? button(label, action, kind ? { kind } : {}) : null;
