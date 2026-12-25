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
const EFFECT_LABEL = { allow: 'İzin ver', deny: 'Engelle', require_approval: 'Onay iste', limit: 'Sınırla' } as const;

function ruleText(rule: Rule, agents: Agent[]) {
  const scope = [
    rule.agentId ? `agent ${agents.find((a) => a.id === rule.agentId)?.name ?? 'bilinmiyor'}` : null,
    rule.toolPattern ? `araç ${rule.toolPattern}` : null,
    rule.risk ? `risk ${RISK_LABEL[rule.risk].toLocaleLowerCase('tr')}` : null,
    rule.environment ? `ortam ${ENV_LABEL[rule.environment].toLocaleLowerCase('tr')}` : null,
  ].filter(Boolean);
  const limits = [
    rule.ratePerMinute && `dakikada ${rule.ratePerMinute}`,
    rule.timeoutMs && `${rule.timeoutMs} ms`,
    rule.maxPayloadBytes && `${rule.maxPayloadBytes} bayt`,
  ].filter(Boolean);
  return h(
    'li',
    {},
    h('b', {}, EFFECT_LABEL[rule.effect]),
    `: ${scope.join(', ') || 'tüm çağrılar'}${limits.length ? ` (en fazla ${limits.join(', ')})` : ''}`,
  );
}

function policyDialog(agents: Agent[], done: () => void, policy?: Policy) {
  const rules = h('div', { class: 'stack' });
  const add = (rule?: Rule) => {
    const node = h('fieldset', { class: 'panel form', style: 'margin:0' }, h('legend', {}, 'Kural'));
    const any = (label: string, entries: [string, string][]): [string, string][] => [['', label], ...entries];
    node.append(
      h('div', { class: 'form-grid' }, [
        field({
          name: 'effect',
          label: 'Etki',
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
            'Tümü',
            agents.map((a) => [a.id, a.name]),
          ),
        }),
        field({ name: 'toolPattern', label: 'Araç deseni', value: rule?.toolPattern ?? '', hint: 'Örnek: docs.*' }),
        field({
          name: 'risk',
          label: 'Risk',
          type: 'select',
          value: rule?.risk ?? '',
          options: any('Tümü', Object.entries(RISK_LABEL)),
        }),
        field({
          name: 'environment',
          label: 'Ortam',
          type: 'select',
          value: rule?.environment ?? '',
          options: any('Tümü', Object.entries(ENV_LABEL)),
        }),
        field({
          name: 'ratePerMinute',
          label: 'Dakikada en fazla',
          type: 'number',
          value: rule?.ratePerMinute ?? null,
          min: 1,
          max: 10000,
        }),
        field({
          name: 'timeoutMs',
          label: 'Süre sınırı (ms)',
          type: 'number',
          value: rule?.timeoutMs ?? null,
          min: 100,
          max: 60000,
        }),
        field({
          name: 'maxPayloadBytes',
          label: 'İstek boyutu (bayt)',
          type: 'number',
          value: rule?.maxPayloadBytes ?? null,
          min: 100,
          max: 1000000,
        }),
      ]),
      h(
        'div',
        {},
        button('Kuralı kaldır', () => node.remove(), { kind: 'danger' }),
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
    policy ? 'Politikayı düzenle' : 'Politika oluştur',
    (close) =>
      form(
        [
          { name: 'name', label: 'Politika adı', value: policy?.name ?? '', required: true, minlength: 2 },
          { name: 'description', label: 'Açıklama', value: policy?.description ?? '' },
          { name: 'enabled', label: 'Etkin', type: 'checkbox', value: policy?.enabled ?? true },
          rules,
          h(
            'div',
            {},
            button('Kural ekle', () => add()),
          ),
        ],
        'Kaydet',
        async (values) => {
          const body = {
            name: values.name,
            description: values.description,
            enabled: values.enabled,
            rules: collect(),
          };
          if (!body.rules.length) throw new Error('En az bir kural ekleyin.');
          if (policy) await send('PUT', `/policies/${policy.id}`, body);
          else await send('POST', '/policies', { ...body, workspaceId: state.workspaceId });
          close();
          toast('Politika kaydedildi');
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
                      adminButton('Düzenle', () => policyDialog(agents, render, p)),
                      adminButton(
                        'Sil',
                        () =>
                          confirmAction(
                            'Politika silinsin mi?',
                            `${p.name} politikasındaki ${p.rules.length} kural hemen kalkar. Bu işlem geri alınamaz.`,
                            'Politikayı sil',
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
                'Politika yok',
                'Yetkisi olmayan her çağrı zaten reddedilir. Ek engel, onay veya sınır için politika ekleyin.',
              ),
            );
      }),
    );
  const create = h('button', { type: 'button', class: 'primary', disabled: !can('admin') }, 'Politika oluştur');
  render();
  return [
    heading('Politikalar', 'Varsayılan ret geçerlidir. Engelleme kuralı her zaman izinden üstündür.', create),
    h(
      'div',
      { class: 'split' },
      body,
      panel(
        'Politika simülatörü',
        h('p', { class: 'muted' }, 'Aracı çalıştırmadan kararın nedenini gösterir.'),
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
    dialog('Çalışma alanı oluştur', (close) =>
      form([{ name: 'name', label: 'Ad', required: true, minlength: 2 }], 'Oluştur', async (values) => {
        await send('POST', '/workspaces', values);
        close();
        await refresh();
      }),
    );
  const edit = (w: Workspace) =>
    dialog('Çalışma alanını düzenle', (close) =>
      form(
        [
          { name: 'name', label: 'Ad', value: w.name, required: true, minlength: 2 },
          {
            name: 'retainPayloads',
            label: 'Çağrı içeriğini sakla',
            type: 'checkbox',
            value: w.retainPayloads,
            hint: 'Kapalıysa yalnızca boyut ve durum tutulur. Yeniden çalıştırma da kapanır.',
          },
          {
            name: 'redactKeys',
            label: 'Ek hassas alan adları',
            value: w.redactKeys.join(', '),
            hint: 'Virgülle ayırın. Örnek: tcKimlikNo, telefon',
          },
        ],
        'Kaydet',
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
      'Çalışma alanları',
      'Bağlantıları, agentları ve politikaları birbirinden ayırır.',
      isOrgAdmin() && button('Çalışma alanı oluştur', create, { kind: 'primary' }),
    ),
    table(
      state.workspaces,
      [
        { label: 'Ad', cell: (w) => w.name },
        { label: 'Rolünüz', cell: (w) => ({ admin: 'Yönetici', operator: 'Operatör', viewer: 'İzleyici' })[w.role] },
        { label: 'İçerik saklama', cell: (w) => (w.retainPayloads ? 'Açık' : 'Kapalı') },
        {
          label: 'Durum',
          cell: (w) => (w.archivedAt ? tag('Arşivde') : w.id === state.workspaceId ? tag('Seçili') : ''),
        },
        {
          label: '',
          cell: (w) =>
            h(
              'div',
              { class: 'row' },
              w.role === 'admin' && !w.archivedAt && button('Düzenle', () => void edit(w)),
              isOrgAdmin() &&
                (w.archivedAt
                  ? button('Arşivden çıkar', async () => {
                      await send('PATCH', `/workspaces/${w.id}`, { archived: false });
                      await refresh();
                    })
                  : button(
                      'Arşivle',
                      () =>
                        confirmAction(
                          'Çalışma alanı arşivlensin mi?',
                          `${w.name} içindeki tüm agent çağrıları reddedilir. Kayıtlar korunur ve arşivden çıkarabilirsiniz.`,
                          'Arşivle',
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
      empty('Erişebildiğiniz çalışma alanı yok', 'Bir yöneticiden sizi eklemesini isteyin.'),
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
          ['viewer', 'İzleyici'],
          ['operator', 'Operatör'],
          ['admin', 'Yönetici'],
        ];
        return h(
          'div',
          { class: 'split', style: 'grid-template-columns:repeat(auto-fit,minmax(300px,1fr))' },
          panel(
            `${current.name}: projeler`,
            table(
              projects,
              [
                { label: 'Proje', cell: (p) => p.name },
                { label: 'Oluşturuldu', cell: (p) => dateTime(p.createdAt) },
              ],
              h('p', { class: 'muted' }, 'Henüz proje yok.'),
            ),
            can('operator') &&
              form(
                [{ name: 'name', label: 'Yeni proje', required: true, minlength: 2 }],
                'Proje ekle',
                async (values) => {
                  await send('POST', `/workspaces/${current.id}/projects`, values);
                  render();
                },
              ),
          ),
          panel(
            `${current.name}: üyeler`,
            h('p', { class: 'muted small' }, 'Kurum yöneticileri tüm çalışma alanlarına erişir ve burada listelenmez.'),
            table(
              members,
              [
                {
                  label: 'Üye',
                  cell: (m) => h('span', {}, m.name, h('span', { class: 'hint', style: 'display:block' }, m.username)),
                },
                {
                  label: 'Rol',
                  cell: (m) => {
                    if (!isOrgAdmin()) return roles.find(([r]) => r === m.role)?.[1] ?? m.role;
                    const control = h(
                      'select',
                      { 'aria-label': `${m.name} rolü` },
                      roles.map(([value, label]) => h('option', { value, selected: value === m.role }, label)),
                    );
                    control.addEventListener('change', () => void setRole(m.userId, control.value));
                    return control;
                  },
                },
                {
                  label: '',
                  cell: (m) => (isOrgAdmin() ? button('Çıkar', () => setRole(m.userId, null), { kind: 'danger' }) : ''),
                },
              ],
              h('p', { class: 'muted' }, 'Henüz üye yok.'),
            ),
            isOrgAdmin() &&
              candidates.length > 0 &&
              form(
                [
                  {
                    name: 'userId',
                    label: 'Kullanıcı',
                    type: 'select',
                    options: candidates.map((u) => [u.id, u.name]),
                  },
                  { name: 'role', label: 'Rol', type: 'select', options: roles },
                ],
                'Üye ekle',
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
  'execution.finished': 'Çağrı tamamlandı',
  'approval.requested': 'Onay istendi',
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
          dialog('Hangi agent için?', (close) =>
            form(
              [{ name: 'agentId', label: 'Agent', type: 'select', options: agents.map((a) => [a.id, a.name]) }],
              'Devam',
              async (values) => {
                close();
                createKey(String(values.agentId), render);
              },
            ),
          );
        const addHook = () =>
          dialog('Webhook ekle', (close) =>
            form(
              [
                { name: 'url', label: 'Adres', type: 'url', required: true },
                ...Object.entries(EVENT_LABEL).map(([name, label]) => ({
                  name,
                  label,
                  type: 'checkbox' as const,
                  value: true,
                })),
              ],
              'Webhook ekle',
              async (values) => {
                const events = Object.keys(EVENT_LABEL).filter((e) => values[e]);
                if (!events.length) throw new Error('En az bir olay seçin.');
                const created = await send<{ secret: string }>('POST', '/webhooks', {
                  workspaceId: state.workspaceId,
                  url: values.url,
                  events,
                });
                close();
                secretDialog(
                  'İmza anahtarı',
                  created.secret,
                  'X-ToolMesh-Signature başlığını doğrulamak için kullanılır ve yalnızca şimdi gösterilir.',
                  render,
                );
              },
            ),
          );
        const groups = new Map<string, HTMLElement[]>();
        for (const [path, methods] of Object.entries(spec.paths))
          for (const [method, operation] of Object.entries(methods)) {
            const group = operation.tags?.[0] ?? 'Diğer';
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
                      'Parametreler: ',
                      operation.parameters.map((p) => `${p.name}${p.required ? ' (zorunlu)' : ''}`).join(', '),
                    ),
                  schema ? json(schema) : h('p', { class: 'small muted' }, 'İstek gövdesi yok.'),
                ),
              ),
            ]);
          }
        return [
          panel(
            'Uç nokta',
            code(`${location.origin}/api/v1`),
            h(
              'p',
              { class: 'muted' },
              sample
                ? `Örnekler ${sample.name} aracını kullanır.`
                : 'Örnekler için önce bir okuma aracı etkinleştirin.',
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
              h('h2', {}, 'API anahtarları'),
              agents.length > 0 && adminButton('Anahtar üret', pick),
            ),
            table(
              keys,
              [
                { label: 'Ad', cell: (k) => k.name },
                { label: 'Agent', cell: (k) => h('a', { href: `/agents/${k.agentId}` }, k.agentName) },
                { label: 'Önek', cell: (k) => h('code', {}, `tm_${k.prefix}`) },
                { label: 'Durum', cell: keyState },
                { label: 'Son kullanım', cell: (k) => ago(k.lastUsedAt) },
                {
                  label: '',
                  cell: (k) =>
                    !k.revokedAt && can('admin')
                      ? button('İptal et', () => revokeKey(k, render), { kind: 'danger' })
                      : '',
                },
              ],
              empty('Anahtar yok', 'Her anahtar tek bir agenta aittir ve yalnızca onun yetkilerini taşır.'),
            ),
          ),
          panel(
            h('div', { class: 'row between' }, h('h2', {}, 'Webhooklar'), adminButton('Webhook ekle', addHook)),
            table(
              hooks,
              [
                { label: 'Adres', cell: (w) => w.url },
                { label: 'Olaylar', cell: (w) => w.events.map((e) => EVENT_LABEL[e]).join(', ') },
                {
                  label: 'Son gönderim',
                  cell: (w) => (w.lastStatus ? h('span', {}, `${w.lastStatus}, `, ago(w.lastDeliveredAt)) : 'Yok'),
                },
                {
                  label: '',
                  cell: (w) =>
                    can('admin')
                      ? h(
                          'div',
                          { class: 'row' },
                          button('Dene', async () => {
                            const r = await send<{ delivered: boolean; detail: string }>(
                              'POST',
                              `/webhooks/${w.id}/test`,
                            );
                            toast(
                              r.delivered ? `Gönderildi: ${r.detail}` : `Gönderilemedi: ${r.detail}`,
                              r.delivered ? 'ok' : 'bad',
                            );
                            render();
                          }),
                          button(
                            'Sil',
                            () =>
                              confirmAction(
                                'Webhook silinsin mi?',
                                `${w.url} adresine olay gönderimi durur. Bu işlem geri alınamaz.`,
                                'Webhooku sil',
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
              empty('Webhook yok', 'Tamamlanan çağrıları ve onay isteklerini kendi sisteminize iletin.'),
            ),
          ),
          panel(
            h(
              'div',
              { class: 'row between' },
              h('h2', {}, 'API başvurusu'),
              h('a', { href: '/api/v1/openapi.json', target: '_blank' }, 'OpenAPI belgesi'),
            ),
            [...groups].map(([group, items]) => h('div', { class: 'stack tight' }, h('h3', {}, group), items)),
          ),
        ];
      }),
    );
  render();
  return [heading('Geliştirici', 'Gateway API’sini agentlarınıza bağlayın.'), box];
}

const ACTION_LABEL: Record<string, string> = {
  'auth.login': 'Giriş yaptı',
  'auth.failed': 'Giriş başarısız',
  'execution.created': 'Çağrı başlattı',
  'execution.finished': 'Çağrı tamamlandı',
  'execution.denied': 'Çağrı reddedildi',
  'approval.requested': 'Onay istendi',
  'approval.approved': 'İsteği onayladı',
  'approval.rejected': 'İsteği reddetti',
  'connection.created': 'Bağlantı ekledi',
  'connection.updated': 'Bağlantıyı güncelledi',
  'connection.disabled': 'Bağlantıyı kapattı',
  'connection.tested': 'Bağlantıyı sınadı',
  'connection.discovered': 'Araç keşfetti',
  'credential.rotated': 'Kimlik bilgisini yeniledi',
  'credential.removed': 'Kimlik bilgisini sildi',
  'tool.updated': 'Aracı güncelledi',
  'agent.created': 'Agent oluşturdu',
  'agent.updated': 'Agentı güncelledi',
  'agent.grants_changed': 'Yetkileri değiştirdi',
  'api_key.created': 'API anahtarı üretti',
  'api_key.revoked': 'API anahtarını iptal etti',
  'policy.created': 'Politika oluşturdu',
  'policy.updated': 'Politikayı güncelledi',
  'policy.deleted': 'Politikayı sildi',
  'webhook.created': 'Webhook ekledi',
  'webhook.deleted': 'Webhooku sildi',
  'user.created': 'Kullanıcı oluşturdu',
  'user.updated': 'Kullanıcıyı güncelledi',
  'user.password_changed': 'Parolasını değiştirdi',
  'workspace.created': 'Çalışma alanı oluşturdu',
  'workspace.updated': 'Çalışma alanını güncelledi',
  'workspace.archived': 'Çalışma alanını arşivledi',
  'workspace.restored': 'Çalışma alanını arşivden çıkardı',
  'project.created': 'Proje oluşturdu',
  'member.updated': 'Üye rolünü değiştirdi',
  'member.removed': 'Üyeyi çıkardı',
  'system.seeded': 'Demo verisi yüklendi',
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
    { 'aria-label': 'Tema' },
    (
      [
        ['dark', 'Koyu'],
        ['light', 'Açık'],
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
      'Görünüm ve bildirimler',
      h('label', { class: 'field' }, 'Tema', theme),
      h(
        'label',
        { class: 'check' },
        badge,
        h(
          'span',
          {},
          'Bekleyen onay sayısını göster',
          h('span', { class: 'hint', style: 'display:block' }, 'Bu tercihler yalnızca bu tarayıcıda saklanır.'),
        ),
      ),
    ),
    panel(
      'Profil',
      h('p', { class: 'muted' }, me.username),
      local
        ? form(
            [{ name: 'name', label: 'Ad', value: me.name, required: true, minlength: 2 }],
            'Adı kaydet',
            async (values) => {
              await send('PATCH', '/me', values);
              toast('Ad kaydedildi');
              await reload();
              navigate('/settings', true);
            },
          )
        : h('p', {}, 'Bu hesap LDAP dizini tarafından yönetiliyor.'),
    ),
    local
      ? panel(
          'Parola',
          form(
            [
              {
                name: 'currentPassword',
                label: 'Mevcut parola',
                type: 'password',
                required: true,
                autocomplete: 'current-password',
              },
              {
                name: 'newPassword',
                label: 'Yeni parola',
                type: 'password',
                required: true,
                minlength: 12,
                hint: 'En az 12 karakter. Diğer oturumlar kapatılır.',
              },
            ],
            'Parolayı değiştir',
            async (values) => {
              await send('PATCH', '/me', values);
              toast('Parola değiştirildi');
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
        const roleLabel: Record<string, string> = { owner: 'Sahip', admin: 'Yönetici', member: 'Üye' };
        const create = () =>
          dialog('Kullanıcı oluştur', (close) =>
            form(
              [
                { name: 'name', label: 'Ad', required: true, minlength: 2 },
                { name: 'username', label: 'Kullanıcı adı veya e-posta', required: true, minlength: 3 },
                {
                  name: 'password',
                  label: 'İlk parola',
                  type: 'password',
                  required: true,
                  minlength: 12,
                  hint: 'En az 12 karakter.',
                },
                {
                  name: 'role',
                  label: 'Rol',
                  type: 'select',
                  options: [
                    ['member', 'Üye'],
                    ['admin', 'Yönetici'],
                  ],
                },
              ],
              'Kullanıcı oluştur',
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
            h('p', { class: 'muted' }, 'Üyelerin çalışma alanı erişimi Çalışma alanları sayfasından verilir.'),
            button('Kullanıcı oluştur', () => void create(), { kind: 'primary' }),
          ),
          table(
            users,
            [
              {
                label: 'Kullanıcı',
                cell: (u) => h('span', {}, u.name, h('span', { class: 'hint', style: 'display:block' }, u.username)),
              },
              { label: 'Kaynak', cell: (u) => (u.authSource === 'ldap' ? 'LDAP' : 'Yerel') },
              { label: 'Rol', cell: (u) => roleLabel[u.role] ?? u.role },
              { label: 'Durum', cell: (u) => enabled(u.active) },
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
                      button(u.role === 'admin' ? 'Üye yap' : 'Yönetici yap', () =>
                        patch({ role: u.role === 'admin' ? 'member' : 'admin' }),
                      ),
                    u.active
                      ? button(
                          'Kapat',
                          () =>
                            confirmAction(
                              'Hesap kapatılsın mı?',
                              `${u.name} hemen oturumdan çıkarılır. Hesabı sonra yeniden açabilirsiniz.`,
                              'Hesabı kapat',
                              () => patch({ active: false }),
                            ),
                          { kind: 'danger' },
                        )
                      : button('Aç', () => patch({ active: true })),
                  );
                },
              },
            ],
            empty('Kullanıcı yok', ''),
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
          { label: 'Zaman', cell: (r) => dateTime(r.createdAt) },
          { label: 'Kim', cell: (r) => r.actorName },
          { label: 'İşlem', cell: (r) => ACTION_LABEL[r.action] ?? r.action },
          {
            label: 'Hedef',
            cell: (r) =>
              r.targetType === 'execution' && r.targetId
                ? h('a', { href: `/executions/${r.targetId}` }, 'Çağrıyı aç')
                : String(r.detail.name ?? r.detail.username ?? r.detail.tool ?? r.detail.prefix ?? 'Yok'),
          },
          {
            label: '',
            cell: (r) =>
              button('Ayrıntı', () => void dialog(ACTION_LABEL[r.action] ?? r.action, () => json(r)), {
                kind: 'ghost',
              }),
          },
        ],
        empty('Kayıt yok', 'Güvenlikle ilgili işlemler burada görünür.'),
      ),
      ...(more ? [button('Daha fazla göster', async () => list.replaceChildren(...(await next(more))))] : []),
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
        'Sistem',
        h(
          'dl',
          {},
          row('Sürüm', system.version),
          row('Veritabanı', enabled(system.database)),
          row('Çalıştırma servisi', system.worker ? enabled(true) : h('span', { class: 'chip bad' }, '✕ Ulaşılamıyor')),
          row('LDAP girişi', enabled(system.ldap)),
        ),
      ),
      table(
        system.providers,
        [
          { label: 'Adapter', cell: (p) => p.name },
          { label: 'Sürüm', cell: (p) => p.adapterVersion },
          { label: '', cell: (p) => (p.simulated ? tag('Simülasyon') : '') },
        ],
        h('p'),
      ),
    ];
  });

export function settings(tab: string, reload: () => Promise<void>) {
  const tabs: [string, string, boolean][] = [
    ['profil', 'Profil', true],
    ['kullanicilar', 'Kullanıcılar', isOrgAdmin()],
    ['denetim', 'Denetim kaydı', isOrgAdmin()],
    ['sistem', 'Sistem', true],
  ];
  const active = tabs.find(([key, , visible]) => key === tab && visible)?.[0] ?? 'profil';
  const content = { profil: () => profileTab(reload), kullanicilar: usersTab, denetim: auditTab, sistem: systemTab }[
    active
  ] as () => HTMLElement;
  return [
    heading('Ayarlar', state.me?.organization.name ?? ''),
    h(
      'nav',
      { class: 'tabs', 'aria-label': 'Ayar bölümleri' },
      tabs
        .filter(([, , v]) => v)
        .map(([key, label]) =>
          h('a', { href: `/settings/${key}`, 'aria-current': key === active ? 'page' : undefined }, label),
        ),
    ),
    content(),
  ];
}
