import { h, svg } from './dom.ts';
import { number } from './ui.ts';

export interface FlowData {
  agents: { id: string; name: string; total: number; denied: number }[];
  connections: { id: string; name: string; status: string; total: number; failed: number }[];
}
const LIMIT = 5;

export function track(fromX: number, fromY: number, toX: number, toY: number, bendAt: number) {
  const offset = Math.abs(toY - fromY);
  const direction = toX > fromX ? 1 : -1;
  return `M${fromX} ${fromY}H${bendAt}L${bendAt + offset * direction} ${toY}H${toX}`;
}

const clip = (text: string, width: number) => {
  const max = Math.max(6, Math.floor(width / 7.6));
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
};

export function flowMap(data: FlowData) {
  const box = h('div', { class: 'flow' });
  const agents = [...data.agents].sort((a, b) => b.total - a.total).slice(0, LIMIT);
  const connections = [...data.connections].sort((a, b) => b.total - a.total).slice(0, LIMIT);
  const rows = Math.max(agents.length, connections.length, 1);
  const peak = Math.max(1, ...agents.map((a) => a.total), ...connections.map((c) => c.total));
  const thickness = (value: number) => (value ? 3 + 7 * Math.sqrt(value / peak) : 1.5);

  const draw = () => {
    const width = Math.max(280, box.clientWidth || 900);
    const small = width < 620;
    const gap = small ? 74 : 72;
    const port = 17;
    const height = rows * gap + 34;
    const middle = 24 + (rows * gap) / 2;
    const gate = width / 2;
    const ends = small ? 0 : 4;
    const root = svg('svg', {
      viewBox: `0 0 ${width} ${height}`,
      height,
      role: 'group',
      'aria-label': 'Execution flow from agents to connections',
    });
    const place = (index: number, count: number) => ({
      y: middle + (index - (count - 1) / 2) * gap + 14,
      p: middle + (index - (count - 1) / 2) * port,
    });
    const reach = (small ? 26 : 70) + 8;

    agents.forEach((agent, index) => {
      const { y, p } = place(index, agents.length);
      const passed = agent.total - agent.denied;
      const bend = gate - reach - Math.abs(y - p);
      const link = svg('a', { href: `/agents/${agent.id}` });
      const note = agent.total
        ? `${number(passed)} passed${agent.denied ? `, ${number(agent.denied)} stopped` : ''}`
        : 'No executions';
      link.append(
        svg('path', {
          ...{ d: track(ends, y, gate - 7, p, bend), fill: 'none', 'stroke-width': thickness(passed) },
          stroke: passed ? 'var(--s1)' : 'var(--line-strong)',
          'stroke-dasharray': passed ? undefined : '4 5',
        }),
        svg('text', { x: ends, y: y - 31 }, clip(agent.name, gate - 24)),
        svg('text', { x: ends, y: y - 14, class: 'sub' }, note),
      );
      if (agent.denied) {
        const start = Math.max(ends, bend - (small ? 34 : 90));
        const stop = start + (small ? 26 : 62);
        const lane = y + 15;
        link.append(
          svg('path', { d: `M${start} ${y}l15 15H${stop}`, fill: 'none', stroke: 'var(--s2)', 'stroke-width': 3 }),
          svg('path', { d: `M${stop} ${lane - 8}v16`, stroke: 'var(--s2)', 'stroke-width': 4 }),
        );
      }
      root.append(link);
    });

    connections.forEach((connection, index) => {
      const { y, p } = place(index, connections.length);
      const live = connection.total > 0;
      const right = width - ends;
      const ready = ['connected', 'degraded'].includes(connection.status);
      const note = live
        ? `${number(connection.total)} calls${connection.failed ? `, ${number(connection.failed)} errors` : ''}`
        : ready
          ? 'No executions'
          : 'Not connected yet';
      root.append(
        svg(
          'a',
          { href: '/connections' },
          svg('path', {
            ...{
              d: track(right, y, gate + 7, p, gate + reach + Math.abs(y - p)),
              fill: 'none',
              'stroke-width': thickness(connection.total),
            },
            stroke: live ? 'var(--s1)' : 'var(--line-strong)',
            'stroke-dasharray': live ? undefined : '4 5',
          }),
          connection.failed > 0 &&
            svg('circle', { cx: right - 5, cy: y, r: 6, fill: 'var(--s3)', stroke: 'var(--bg)', 'stroke-width': 2 }),
          svg('text', { x: right, y: y - 31, 'text-anchor': 'end' }, clip(connection.name, gate - 24)),
          svg('text', { x: right, y: y - 14, class: 'sub', 'text-anchor': 'end' }, note),
        ),
      );
    });

    const half = (Math.max(agents.length, connections.length, 1) * port) / 2 + 16;
    root.append(
      svg('rect', { x: gate - 7, y: middle - half, width: 14, height: half * 2, rx: 2, fill: 'var(--text)' }),
      svg(
        'text',
        { x: gate, y: middle - half - 10, 'text-anchor': 'middle', class: 'gate-name' },
        small ? 'Gate' : 'Policy gate',
      ),
    );
    box.replaceChildren(root);
  };
  new ResizeObserver(draw).observe(box);
  const hidden = Math.max(0, data.agents.length - LIMIT) + Math.max(0, data.connections.length - LIMIT);
  return h(
    'div',
    { class: 'stack tight' },
    box,
    h(
      'div',
      { class: 'legend' },
      [
        ['var(--s1)', 'Passed'],
        ['var(--s2)', 'Stopped at the gate'],
        ['var(--s3)', 'Provider error'],
      ].map(([color, label]) => h('span', {}, h('i', { style: `background:${color}` }), label ?? '')),
      hidden > 0 && h('span', {}, `Showing the busiest ${LIMIT} tracks, ${hidden} more not shown.`),
    ),
  );
}

export function loginArt() {
  const lines = [-3, -2, -1, 0, 1, 2, 3];
  const colors = [
    'var(--line-strong)',
    'var(--s1)',
    'var(--line-strong)',
    'var(--text)',
    'var(--s2)',
    'var(--line-strong)',
    'var(--s1)',
  ];
  const root = svg('svg', { viewBox: '0 0 800 800', preserveAspectRatio: 'xMidYMid slice', 'aria-hidden': 'true' });
  lines.forEach((line, index) => {
    const [y, p] = [400 + line * 92, 400 + line * 24];
    const bend = Math.abs(y - p);
    const props = { fill: 'none', stroke: colors[index], 'stroke-width': 10 };
    if (line === 1)
      root.append(
        svg('path', { ...props, d: `M-10 ${y}H250` }),
        svg('path', { d: `M250 ${y - 22}v44`, stroke: colors[index], 'stroke-width': 10 }),
      );
    else
      root.append(
        svg('path', { ...props, d: track(-10, y, 400, p, 330 - bend) }),
        svg('path', { ...props, d: track(810, y, 400, p, 470 + bend) }),
      );
  });
  root.append(svg('rect', { x: 386, y: 292, width: 28, height: 216, fill: 'var(--accent)' }));
  return h('div', { class: 'login-art' }, root);
}
