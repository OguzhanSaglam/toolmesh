import { svg } from './dom.ts';

const PATHS: Record<string, string> = {
  overview: 'M2 5h4l4 5-4 5H2M10 10h8M10 3v14',
  executions: 'M3 5h14M3 10h9M3 15h12',
  analytics: 'M4 17V9M10 17V3M16 17v-5',
  approvals: 'M3 11l4 4L17 4',
  catalog: 'M3 3h5v5H3zM12 3h5v5h-5zM3 12h5v5H3zM12 12h5v5h-5z',
  connections: 'M7 2v5M13 2v5M4 7h12v3a6 6 0 0 1-12 0zM10 16v3',
  agents: 'M10 3a3 3 0 1 1 0 6 3 3 0 0 1 0-6zM3 18c0-4 3-6 7-6s7 2 7 6',
  policies: 'M10 2l7 3v5c0 4-3 7-7 8-4-1-7-4-7-8V5z',
  workspaces: 'M2 6l8-4 8 4-8 4zM2 11l8 4 8-4',
  developer: 'M7 5l-5 5 5 5M13 5l5 5-5 5',
  settings: 'M3 6h8M15 6h2M13 4v4M3 14h2M9 14h8M7 12v4',
  menu: 'M3 5h14M3 10h14M3 15h14',
  search: 'M9 3a6 6 0 1 1 0 12A6 6 0 0 1 9 3zM13.500 13.500L18 18',
};
export const icon = (name: string) =>
  svg(
    'svg',
    {
      ...{ width: 20, height: 20, viewBox: '0 0 20 20', fill: 'none', stroke: 'currentColor', 'stroke-width': 1.7 },
      'aria-hidden': 'true',
    },
    svg('path', { d: PATHS[name] ?? '' }),
  );
