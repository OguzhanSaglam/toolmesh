import type { Environment, GateName, GateResult, JsonObject, Risk } from '@toolmesh/core';
import { append, h, svg } from './dom.ts';
import { RequestError } from './state.ts';

export const RISK_LABEL: Record<Risk, string> = {
  read: 'Okuma',
  write: 'Yazma',
  destructive: 'Yıkıcı',
  privileged: 'Ayrıcalıklı',
};
export const ENV_LABEL: Record<Environment, string> = {
  development: 'Geliştirme',
  staging: 'Hazırlık',
  production: 'Üretim',
};
export const PROVIDER_LABEL: Record<string, string> = {
  mock: 'Yerel mock',
  mcp_http: 'MCP',
  openapi: 'REST / OpenAPI',
};
export const AUTH_LABEL: Record<string, string> = {
  bearer: 'Bearer belirteci',
  header: 'Özel başlık',
  basic: 'Kullanıcı adı ve parola',
};
export const STATUS_LABEL: Record<string, string> = {
  queued: 'Kuyrukta',
  validating: 'Doğrulanıyor',
  awaiting_approval: 'Onay bekliyor',
  running: 'Çalışıyor',
  succeeded: 'Başarılı',
  failed: 'Başarısız',
  timed_out: 'Zaman aşımı',
  cancelled: 'İptal edildi',
  denied: 'Reddedildi',
  draft: 'Taslak',
  testing: 'Sınanıyor',
  connected: 'Bağlı',
  degraded: 'Sorunlu',
  disabled: 'Devre dışı',
  pending: 'Bekliyor',
  approved: 'Onaylandı',
  rejected: 'Reddedildi',
  expired: 'Süresi doldu',
};
const STATUS_TONE: Record<string, [string, string]> = {
  succeeded: ['ok', '✓'],
  connected: ['ok', '✓'],
  approved: ['ok', '✓'],
  failed: ['bad', '✕'],
  timed_out: ['bad', '◷'],
  rejected: ['bad', '✕'],
  denied: ['warn', '−'],
  degraded: ['warn', '!'],
  awaiting_approval: ['info', '◷'],
  pending: ['info', '◷'],
  running: ['info', '▸'],
};
const RISK_TONE: Record<Risk, [string, string]> = {
  read: ['', '○'],
  write: ['info', '◐'],
  destructive: ['bad', '▲'],
  privileged: ['warn', '◆'],
};

const chip = (tone: string, icon: string, label: string) =>
  h('span', { class: `chip ${tone}` }, h('span', { 'aria-hidden': 'true' }, icon), label);
export const status = (value: string) => chip(...(STATUS_TONE[value] ?? ['', '○']), STATUS_LABEL[value] ?? value);
export const risk = (value: Risk) => chip(...RISK_TONE[value], RISK_LABEL[value]);
export const enabled = (value: boolean) => (value ? chip('ok', '✓', 'Etkin') : chip('', '○', 'Kapalı'));
export const tag = (text: string) => h('span', { class: 'tag' }, text);
export const demoTag = () => tag('Demo verisi');

const timeFormat = new Intl.DateTimeFormat('tr-TR', { dateStyle: 'medium', timeStyle: 'short' });
const preciseFormat = new Intl.DateTimeFormat('tr-TR', {
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  fractionalSecondDigits: 3,
});
const relative = new Intl.RelativeTimeFormat('tr-TR', { numeric: 'auto' });
export const number = (value: number) => new Intl.NumberFormat('tr-TR').format(value);
export const dateTime = (value: string | null | undefined) => (value ? timeFormat.format(new Date(value)) : 'Yok');
export const preciseTime = (value: string | null) => (value ? preciseFormat.format(new Date(value)) : '');
export function ago(value: string | null) {
  if (!value) return h('span', { class: 'muted' }, 'Hiç');
  const seconds = (new Date(value).getTime() - Date.now()) / 1000;
  const [amount, unit] =
    Math.abs(seconds) < 3600
      ? [seconds / 60, 'minute']
      : Math.abs(seconds) < 86400
        ? [seconds / 3600, 'hour']
        : [seconds / 86400, 'day'];
  return h(
    'time',
    { datetime: value, title: dateTime(value) },
    relative.format(Math.round(amount as number), unit as 'minute'),
  );
}
export const duration = (ms: number | null | undefined) =>
  ms === null || ms === undefined
    ? 'Yok'
    : ms < 1000
      ? `${Math.round(ms)} ms`
      : `${(ms / 1000).toLocaleString('tr-TR', { maximumFractionDigits: 1 })} sn`;

export function toast(message: string, tone: 'ok' | 'bad' = 'ok') {
  const node = h('div', { class: `toast ${tone}` }, message);
  document.getElementById('toasts')?.append(node);
  setTimeout(() => node.remove(), 5000);
}
export const messageOf = (error: unknown) => (error instanceof Error ? error.message : 'Beklenmeyen bir hata oluştu.');

export function button(
  label: string,
  action: () => unknown,
  options: { kind?: string; disabled?: boolean; title?: string } = {},
) {
  const node = h(
    'button',
    { type: 'button', class: options.kind, disabled: options.disabled, title: options.title },
    label,
  );
  node.addEventListener('click', async () => {
    node.disabled = true;
    try {
      await action();
    } catch (error) {
      toast(messageOf(error), 'bad');
    } finally {
      node.disabled = options.disabled ?? false;
    }
  });
  return node;
}

export function heading(title: string, description: string | Node, ...actions: (Node | false | null)[]) {
  return h(
    'div',
    { class: 'row between' },
    h('div', {}, h('h1', {}, title), h('p', { class: 'muted' }, description)),
    h('div', { class: 'row' }, actions),
  );
}
export const panel = (title: string | Node, ...children: Parameters<typeof append>[1]) =>
  h('section', { class: 'panel stack' }, typeof title === 'string' ? h('h2', {}, title) : title, children);
export const empty = (title: string, text: string, action?: Node | null | false) =>
  h('div', { class: 'empty' }, h('h2', {}, title), h('p', { class: 'muted' }, text), action);
export const skeleton = () =>
  h(
    'div',
    { 'aria-busy': 'true', 'aria-label': 'Yükleniyor' },
    [100, 80, 92, 60].map((width) => h('div', { class: 'skeleton', style: `width:${width}%` })),
  );

export function errorState(error: unknown, retry: () => void) {
  const denied = error instanceof RequestError && error.status === 403;
  return empty(
    denied ? 'Bu bölüme erişiminiz yok' : 'Veriler yüklenemedi',
    messageOf(error),
    denied ? null : button('Yeniden dene', retry),
  );
}

export function load(task: () => Promise<Node | Node[]>): HTMLElement {
  const box = h('div', { class: 'stack' });
  const run = async () => {
    box.replaceChildren(skeleton());
    try {
      box.replaceChildren(...[await task()].flat());
    } catch (error) {
      box.replaceChildren(errorState(error, () => void run()));
    }
  };
  void run();
  return box;
}

export interface Column<T> {
  label: string;
  cell: (row: T) => Node | string | number;
  nowrap?: boolean;
}
export function table<T>(rows: T[], columns: Column<T>[], none: Node): HTMLElement {
  if (!rows.length) return none as HTMLElement;
  return h(
    'div',
    { class: 'table-wrap', tabindex: '0', role: 'region', 'aria-label': 'Tablo' },
    h(
      'table',
      {},
      h(
        'thead',
        {},
        h(
          'tr',
          {},
          columns.map((c) => h('th', { scope: 'col' }, c.label)),
        ),
      ),
      h(
        'tbody',
        {},
        rows.map((row) =>
          h(
            'tr',
            {},
            columns.map((c) =>
              h('td', { class: c.nowrap === false ? '' : 'nowrap', 'data-label': c.label }, c.cell(row)),
            ),
          ),
        ),
      ),
    ),
  );
}

export function dialog(
  title: string,
  content: (close: () => void) => Node,
  options: { wide?: boolean; onClose?: () => void } = {},
) {
  const node = h('dialog', { class: options.wide ? 'wide' : '', 'aria-label': title });
  const close = () => node.close();
  node.append(
    h(
      'header',
      {},
      h('h2', {}, title),
      h('button', { type: 'button', class: 'ghost', 'aria-label': 'Kapat', onclick: close }, '✕'),
    ),
    h('div', { class: 'body' }, content(close)),
  );
  node.addEventListener('close', () => {
    node.remove();
    options.onClose?.();
  });
  document.body.append(node);
  node.showModal();
  return node;
}

export function confirmAction(title: string, impact: string, label: string, action: () => Promise<unknown>) {
  dialog(title, (close) =>
    h(
      'div',
      { class: 'stack' },
      h('p', {}, impact),
      h(
        'div',
        { class: 'row' },
        button(
          label,
          async () => {
            await action();
            close();
          },
          { kind: 'danger' },
        ),
        button('Vazgeç', close, { kind: 'ghost' }),
      ),
    ),
  );
}

export interface Field {
  name: string;
  label: string;
  type?: 'text' | 'password' | 'number' | 'url' | 'select' | 'checkbox' | 'textarea';
  value?: string | number | boolean | null;
  hint?: string;
  required?: boolean;
  options?: [string, string][];
  min?: number;
  max?: number;
  minlength?: number;
  autocomplete?: string;
}
export type Values = Record<string, string | number | boolean | null>;

export function field(spec: Field): HTMLElement {
  const type = spec.type ?? 'text';
  if (type === 'checkbox')
    return h(
      'label',
      { class: 'check' },
      h('input', { type, name: spec.name, checked: Boolean(spec.value) }),
      h('span', {}, spec.label, spec.hint && h('span', { class: 'hint', style: 'display:block' }, spec.hint)),
    );
  const common = { name: spec.name, required: spec.required };
  const control =
    type === 'select'
      ? h(
          'select',
          common,
          (spec.options ?? []).map(([value, label]) =>
            h('option', { value, selected: value === String(spec.value ?? '') }, label),
          ),
        )
      : type === 'textarea'
        ? h('textarea', { ...common, spellcheck: 'false' }, String(spec.value ?? ''))
        : h('input', {
            ...common,
            type,
            value: spec.value ?? '',
            min: spec.min,
            max: spec.max,
            minlength: spec.minlength,
            autocomplete: spec.autocomplete ?? (type === 'password' ? 'new-password' : 'off'),
          });
  return h('label', { class: 'field' }, spec.label, control, spec.hint && h('span', { class: 'hint' }, spec.hint));
}

export function readForm(form: HTMLFormElement): Values {
  const values: Values = {};
  for (const node of form.elements) {
    if (
      !(node instanceof HTMLInputElement || node instanceof HTMLSelectElement || node instanceof HTMLTextAreaElement) ||
      !node.name
    )
      continue;
    if (node instanceof HTMLInputElement && node.type === 'radio') {
      if (node.checked) values[node.name] = node.value;
    } else if (node instanceof HTMLInputElement && node.type === 'checkbox') values[node.name] = node.checked;
    else if (node instanceof HTMLInputElement && node.type === 'number')
      values[node.name] = node.value === '' ? null : Number(node.value);
    else values[node.name] = node.value.trim();
  }
  return values;
}

export function form(
  content: (Node | Field)[],
  submit: string,
  onSubmit: (values: Values) => Promise<unknown>,
  extra: Node[] = [],
): HTMLFormElement {
  const problem = h('p', { class: 'error', role: 'alert' });
  const action = h('button', { type: 'submit', class: 'primary' }, submit);
  const node = h(
    'form',
    { class: 'form' },
    content.map((item) => (item instanceof Node ? item : field(item))),
    problem,
    h('div', { class: 'row' }, action, extra),
  );
  node.addEventListener('submit', async (event) => {
    event.preventDefault();
    action.disabled = true;
    problem.textContent = '';
    try {
      await onSubmit(readForm(node));
    } catch (error) {
      problem.textContent = messageOf(error);
      if (error instanceof RequestError && Array.isArray(error.details))
        problem.textContent += ` ${(error.details as { path: string; message: string }[]).map((d) => `${d.path}: ${d.message}`).join(' ')}`;
    } finally {
      action.disabled = false;
    }
  });
  return node;
}

export function code(text: string, label = 'Kopyala') {
  return h(
    'div',
    { class: 'code' },
    h('pre', { tabindex: '0' }, text),
    button(label, async () => {
      await navigator.clipboard.writeText(text);
      toast('Kopyalandı');
    }),
  );
}
export const json = (value: unknown) => code(JSON.stringify(value, null, 2));

export function secretDialog(title: string, secret: string, note: string, onClose?: () => void) {
  dialog(
    title,
    (close) =>
      h(
        'div',
        { class: 'stack' },
        h('p', { class: 'notice warn' }, note),
        code(secret),
        h('div', {}, button('Kopyaladım, kapat', close, { kind: 'primary' })),
      ),
    onClose ? { onClose } : {},
  );
}

const GATE_LABEL: Record<GateName, string> = {
  caller: 'Kimlik',
  scope: 'Kapsam',
  agent: 'Agent',
  tool: 'Araç',
  grant: 'Yetki',
  deny_rules: 'Kurallar',
  limits: 'Sınırlar',
  approval: 'Onay',
};
export function gates(trace: GateResult[]) {
  const names = Object.keys(GATE_LABEL) as GateName[];
  return h(
    'ol',
    { class: 'gates', 'aria-label': 'Politika kapıları' },
    names.map((name) => {
      const gate = trace.find((g) => g.gate === name);
      const tone = !gate ? 'unreached' : gate.outcome === 'pass' ? 'ok' : gate.outcome === 'stop' ? 'bad' : 'warn';
      return h('li', { class: tone }, h('b', {}, GATE_LABEL[name]), gate?.detail ?? 'Bu kapıya ulaşılmadı');
    }),
  );
}

export function sampleInput(schema: JsonObject): JsonObject {
  const build = (node: JsonObject, depth: number): unknown => {
    if (node.default !== undefined) return node.default;
    if (Array.isArray(node.enum)) return node.enum[0];
    if (node.type === 'object' || node.properties) {
      const required = Array.isArray(node.required) ? (node.required as string[]) : [];
      const properties = (node.properties ?? {}) as Record<string, JsonObject>;
      return depth > 4
        ? {}
        : Object.fromEntries(
            required.filter((k) => properties[k]).map((k) => [k, build(properties[k] ?? {}, depth + 1)]),
          );
    }
    if (node.type === 'integer' || node.type === 'number') return node.minimum ?? 0;
    if (node.type === 'boolean') return false;
    if (node.type === 'array') return [];
    return 'örnek';
  };
  return build(schema, 0) as JsonObject;
}
export function parseJson(text: string): JsonObject {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw new Error('Girdi geçerli bir JSON değil.');
  }
  if (value === null || typeof value !== 'object' || Array.isArray(value))
    throw new Error('Girdi bir JSON nesnesi olmalıdır.');
  return value as JsonObject;
}

export interface Point {
  bucket: string;
  succeeded: number;
  failed: number;
  denied: number;
}
const SERIES = [
  ['succeeded', 'Başarılı', 'var(--s1)'],
  ['failed', 'Başarısız', 'var(--s3)'],
  ['denied', 'Kapıda durdurulan', 'var(--s2)'],
] as const;

export function volumeChart(points: Point[], unit: 'hour' | 'day') {
  const box = h('div', { class: 'chart' });
  const tooltip = h('div', { class: 'tooltip', hidden: true });
  const label = new Intl.DateTimeFormat(
    'tr-TR',
    unit === 'hour' ? { hour: '2-digit', minute: '2-digit' } : { day: 'numeric', month: 'short' },
  );
  const above = (p: Point) => p.succeeded + p.failed;
  const peak = Math.max(1, ...points.map(above));
  const magnitude = 10 ** Math.floor(Math.log10(peak));
  const step = Math.max(1, ([1, 2, 5, 10].find((m) => (peak / magnitude) * 1.0001 <= m * 4) ?? 10) * magnitude);
  const top = Math.ceil(peak / step) * step;
  const floor = Math.max(0, ...points.map((p) => p.denied));

  const draw = () => {
    const width = Math.max(260, box.clientWidth || 700);
    const [left, right, high] = [34, 4, 10];
    const low = high + ((188 - high) * top) / (top + floor);
    const slot = (width - left - right) / Math.max(1, points.length);
    const bar = Math.min(26, Math.max(2, slot * 0.62));
    const y = (value: number) => low - (value / top) * (low - high);
    const every = Math.ceil(points.length / Math.max(2, Math.floor(width / 90)));
    const root = svg('svg', { viewBox: `0 0 ${width} 220`, role: 'img', 'aria-label': 'Zamana göre çağrı sayısı' });
    for (let value = 0; value <= top; value += step)
      root.append(
        svg('line', { x1: left, x2: width - right, y1: y(value), y2: y(value), stroke: 'var(--line)' }),
        svg('text', { x: left - 8, y: y(value) + 4, 'text-anchor': 'end' }, number(value)),
      );
    points.forEach((point, index) => {
      const x = left + index * slot;
      let base = 0;
      const present = SERIES.filter(([key]) => key !== 'denied' && point[key] > 0);
      if (point.denied)
        root.append(
          svg('rect', {
            ...{ x: x + (slot - bar) / 2, y: low + 2, width: bar, height: Math.max(2, y(-point.denied) - low - 2) },
            fill: 'var(--s2)',
          }),
        );
      present.forEach(([key, , color], position) => {
        const [bottom, upper] = [y(base) - (position ? 2 : 0), y(base + point[key])];
        base += point[key];
        const height = Math.max(1, bottom - upper);
        const radius = position === present.length - 1 ? Math.min(2, height, bar / 2) : 0;
        const x0 = x + (slot - bar) / 2;
        root.append(
          svg('path', {
            fill: color,
            d: `M${x0} ${bottom}V${bottom - height + radius}q0 ${-radius} ${radius} ${-radius}h${bar - 2 * radius}q${radius} 0 ${radius} ${radius}V${bottom}Z`,
          }),
        );
      });
      if (index % every === 0)
        root.append(
          svg('text', { x: x + slot / 2, y: 212, 'text-anchor': 'middle' }, label.format(new Date(point.bucket))),
        );
      const show = () => {
        tooltip.replaceChildren(
          h('b', {}, label.format(new Date(point.bucket))),
          ...SERIES.map(([key, name]) => h('div', {}, `${name}: ${number(point[key])}`)),
        );
        tooltip.hidden = false;
        tooltip.style.left = `${Math.min(Math.max(0, x + slot / 2 - tooltip.offsetWidth / 2), width - tooltip.offsetWidth)}px`;
        tooltip.style.top = `${Math.max(0, y(above(point)) - tooltip.offsetHeight - 6)}px`;
      };
      const hide = () => (tooltip.hidden = true);
      root.append(
        svg('rect', {
          ...{ class: 'hit', x, y: high, width: slot, height: 188 - high, tabindex: '0' },
          ...{ onpointerenter: show, onpointerleave: hide, onfocus: show, onblur: hide },
          'aria-label': `${label.format(new Date(point.bucket))}: ${SERIES.map(([key, name]) => `${name} ${point[key]}`).join(', ')}`,
        }),
      );
    });
    box.replaceChildren(root, tooltip);
  };
  new ResizeObserver(draw).observe(box);
  return h(
    'div',
    { class: 'stack tight' },
    h(
      'div',
      { class: 'legend' },
      SERIES.map(([, name, color]) => h('span', {}, h('i', { style: `background:${color}` }), name)),
    ),
    box,
    h(
      'details',
      { class: 'small' },
      h('summary', {}, 'Tablo olarak göster'),
      table(
        points,
        [
          { label: 'Zaman', cell: (p) => label.format(new Date(p.bucket)) },
          ...SERIES.map(([key, name]) => ({ label: name, cell: (p: Point) => number(p[key]) })),
        ],
        h('p', {}, 'Veri yok'),
      ),
    ),
  );
}

export function barList(rows: { id: string; name: string; count: number }[], link: (id: string) => string) {
  const peak = Math.max(1, ...rows.map((r) => r.count));
  if (!rows.length) return h('p', { class: 'muted' }, 'Bu aralıkta çağrı yok.');
  return h(
    'div',
    { class: 'bars' },
    rows.map((row) =>
      h(
        'div',
        {},
        h(
          'div',
          { class: 'row between' },
          h('a', { href: link(row.id) }, row.name),
          h('span', { class: 'num' }, number(row.count)),
        ),
        h('div', { class: 'bar', style: `width:${(row.count / peak) * 100}%` }),
      ),
    ),
  );
}
