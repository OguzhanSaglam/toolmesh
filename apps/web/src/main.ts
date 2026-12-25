import './styles.css';
import { h } from './dom.ts';
import { loginArt } from './flow.ts';
import { icon } from './icons.ts';
import { navigate } from './router.ts';
import {
  get,
  query,
  RequestError,
  send,
  state,
  stored,
  type Agent,
  type Me,
  type Tool,
  type Workspace,
} from './state.ts';
import { button, dialog, empty, errorState, form, plural, toast } from './ui.ts';
import { developer, policies, settings, workspaces } from './views/admin.ts';
import { analytics, approvals, executionDetail, executions, overview, pendingCount } from './views/monitor.ts';
import { agentDetail, agents, catalog, connections } from './views/registry.ts';

const root = document.getElementById('app') as HTMLElement;
const NAV: ([string, string] | null)[] = [
  ['/overview', 'Overview'],
  ['/executions', 'Executions'],
  ['/approvals', 'Approvals'],
  ['/analytics', 'Analytics'],
  null,
  ['/catalog', 'Tool catalog'],
  ['/connections', 'Connections'],
  ['/agents', 'Agents'],
  ['/policies', 'Policies'],
  null,
  ['/workspaces', 'Workspaces'],
  ['/developer', 'Developer'],
  ['/settings', 'Settings'],
];
const TABS: [string, string][] = [
  ['/overview', 'Overview'],
  ['/executions', 'Executions'],
  ['/approvals', 'Approvals'],
  ['/catalog', 'Catalog'],
];
document.documentElement.dataset.theme = stored.get('theme') === 'light' ? 'light' : 'dark';

async function loadSession() {
  state.me = await get<Me>('/me');
  state.workspaces = await get<Workspace[]>('/workspaces');
  const usable = state.workspaces.filter((w) => !w.archivedAt);
  const preferred = state.workspaceId || stored.get('workspace');
  state.workspaceId = (usable.find((w) => w.id === preferred) ?? usable[0] ?? state.workspaces[0])?.id ?? '';
}

function login() {
  document.title = 'Sign in, ToolMesh';
  root.replaceChildren(
    h(
      'main',
      { class: 'login' },
      loginArt(),
      h(
        'div',
        { class: 'stack' },
        h('div', { class: 'brand', style: 'padding:0' }, h('img', { src: '/mark.svg', alt: '' }), 'ToolMesh'),
        h('h1', {}, 'Sign in'),
        form(
          [
            { name: 'username', label: 'Username or email', required: true, autocomplete: 'username' },
            { name: 'password', label: 'Password', type: 'password', required: true, autocomplete: 'current-password' },
          ],
          'Sign in',
          async (values) => {
            await send('POST', '/auth/login', values);
            await start();
          },
        ),
      ),
    ),
  );
}

function commandMenu() {
  const results = h('div', { class: 'results' });
  const input = h('input', { type: 'search', placeholder: 'Search pages, tools or agents', 'aria-label': 'Search' });
  const items: [string, string, string][] = NAV.filter((n) => n !== null).map(([path, label]) => [path, label, 'Page']);
  const render = () => {
    const text = input.value.toLowerCase();
    const found = items.filter(([, label]) => label.toLowerCase().includes(text)).slice(0, 12);
    results.replaceChildren(
      ...(found.length
        ? found.map(([href, label, kind]) => h('a', { href }, label, h('span', { class: 'muted' }, kind)))
        : [h('p', { class: 'muted' }, 'No results.')]),
    );
  };
  input.addEventListener('input', render);
  const box = h('div', {}, input, results);
  box.addEventListener('keydown', (event) => {
    const links = [...results.querySelectorAll('a')];
    const index = links.indexOf(document.activeElement as HTMLAnchorElement);
    if (event.key === 'ArrowDown') (links[index + 1] ?? links[0])?.focus();
    else if (event.key === 'ArrowUp') (links[index - 1] ?? input).focus();
    else if (event.key === 'Enter' && event.target === input) links[0]?.click();
    else return;
    event.preventDefault();
  });
  const modal = dialog('Search', () => box);
  box.addEventListener('click', (event) => (event.target as Element).closest('a') && modal.close());
  render();
  input.focus();
  if (state.workspaceId)
    void Promise.all([get<Tool[]>(`/catalog/tools${query({})}`), get<Agent[]>(`/agents${query({})}`)])
      .then(([tools, list]) => {
        items.push(
          ...list.map((a): [string, string, string] => [`/agents/${a.id}`, a.name, 'Agent']),
          ...tools.map((t): [string, string, string] => [
            `/catalog?search=${encodeURIComponent(t.name)}`,
            t.name,
            'Tool',
          ]),
        );
        render();
      })
      .catch(() => undefined);
}

const badges = [0, 1].map(() => h('span', { class: 'count', hidden: true }));
async function refreshBadge() {
  const count = stored.get('badge') === 'off' ? 0 : await pendingCount().catch(() => 0);
  for (const badge of badges) {
    badge.hidden = count === 0;
    badge.textContent = String(count);
    badge.setAttribute('aria-label', `${plural(count, 'pending approval')}`);
  }
}

let main: HTMLElement;
let title: string;
function shell() {
  main = h('main', { id: 'main', tabindex: '-1' });
  const container = h('div', { class: 'shell' });
  const menuButton = h(
    'button',
    { type: 'button', 'aria-label': 'Open menu', 'aria-expanded': 'false' },
    icon('menu'),
    'Menu',
  );
  const setNav = (open: boolean) => {
    container.classList.toggle('nav-open', open);
    menuButton.setAttribute('aria-expanded', String(open));
    menuButton.setAttribute('aria-label', open ? 'Close menu' : 'Open menu');
  };
  const closeNav = () => setNav(false);
  menuButton.addEventListener('click', () => setNav(!container.classList.contains('nav-open')));
  const tabbar = h(
    'nav',
    { class: 'tabbar', 'aria-label': 'Quick menu' },
    TABS.map(([href, label]) => h('a', { href }, icon(href.slice(1)), label, href === '/approvals' && badges[1])),
    menuButton,
  );
  tabbar.addEventListener('click', (event) => (event.target as Element).closest('a') && closeNav());
  const switcher = h(
    'select',
    { 'aria-label': 'Workspace' },
    state.workspaces.map((w) =>
      h(
        'option',
        { value: w.id, selected: w.id === state.workspaceId },
        `${w.name}${w.archivedAt ? ' (archived)' : ''}`,
      ),
    ),
  );
  switcher.addEventListener('change', () => {
    state.workspaceId = switcher.value;
    stored.set('workspace', switcher.value);
    const section = `/${location.pathname.split('/')[1] ?? ''}`;
    navigate(section);
    void refreshBadge();
  });
  const menu = h(
    'details',
    { class: 'menu' },
    h('summary', { 'aria-label': 'Profile menu' }, h('span', { class: 'user-name' }, state.me?.name ?? ''), ' ▾'),
    h(
      'div',
      {},
      h('a', { class: 'button ghost', href: '/settings/profile' }, 'Profile and theme'),
      button(
        'Sign out',
        async () => {
          await send('POST', '/auth/logout');
          state.me = null;
          login();
        },
        { kind: 'ghost' },
      ),
    ),
  );
  menu.addEventListener('click', (event) => (event.target as Element).closest('a') && menu.removeAttribute('open'));
  container.append(
    h(
      'aside',
      { class: 'side' },
      h('a', { class: 'brand', href: '/overview' }, h('img', { src: '/mark.svg', alt: '' }), 'ToolMesh'),
      h('label', { class: 'field small muted' }, 'Workspace', switcher),
      h(
        'nav',
        { 'aria-label': 'Main menu' },
        NAV.map((item) =>
          item
            ? h('a', { href: item[0] }, icon(item[0].slice(1)), item[1], item[0] === '/approvals' && badges[0])
            : h('hr'),
        ),
      ),
    ),
    h(
      'div',
      { style: 'min-width:0' },
      h(
        'header',
        { class: 'top' },
        h(
          'button',
          { type: 'button', class: 'search-open', onclick: commandMenu },
          h('span', { class: 'row' }, icon('search'), 'Search'),
          h('kbd', { class: 'small' }, 'Ctrl K'),
        ),
        h('span', { style: 'flex:1' }),
        menu,
      ),
      main,
    ),
    tabbar,
  );
  container.querySelector('nav')?.addEventListener('click', closeNav);
  container.addEventListener('keydown', (event) => event.key === 'Escape' && closeNav());
  root.replaceChildren(container);
}

const reload = async () => {
  await loadSession();
  shell();
};

function route() {
  if (!state.me) return;
  document.querySelectorAll('dialog').forEach((d) => d.close());
  const [, section = '', id] = location.pathname.split('/');
  const params = new URLSearchParams(location.search);
  if (!section) return navigate('/overview', true);
  title = NAV.find((n) => n?.[0] === `/${section}`)?.[1] ?? 'Not found';
  document.title = `${title}, ToolMesh`;
  document
    .querySelectorAll('.side nav a, .tabbar a')
    .forEach((a) =>
      a.getAttribute('href') === `/${section}`
        ? a.setAttribute('aria-current', 'page')
        : a.removeAttribute('aria-current'),
    );
  const needsWorkspace = !['settings', 'workspaces'].includes(section);
  if (needsWorkspace && !state.workspaceId) {
    main.replaceChildren(empty('You have no workspace access', 'Ask an administrator to add you to a workspace.'));
    return;
  }
  const views: Record<string, () => Node | Node[]> = {
    overview,
    catalog: () => catalog(params),
    connections: () => connections(params),
    agents: () => (id ? agentDetail(id) : agents(params)),
    policies,
    approvals,
    executions: () => (id ? executionDetail(id) : executions(params)),
    analytics,
    workspaces: () => workspaces(reload),
    developer,
    settings: () => settings(id ?? '', reload),
  };
  const view =
    views[section] ??
    (() =>
      empty(
        'Page not found',
        'Check the address or continue from the menu.',
        h('a', { class: 'button', href: '/overview' }, 'Back to overview'),
      ));
  main.replaceChildren(h('div', { class: 'stack' }, view()));
  if (params.has('new')) history.replaceState(null, '', location.pathname);
  window.scrollTo(0, 0);
  void refreshBadge();
}

async function start() {
  try {
    await loadSession();
  } catch (error) {
    if (error instanceof RequestError && error.status === 401) return login();
    root.replaceChildren(errorState(error, () => void start()));
    return;
  }
  shell();
  route();
}

document.addEventListener('click', (event) => {
  const link = (event.target as Element).closest('a');
  if (!link || event.defaultPrevented || event.ctrlKey || event.metaKey || event.shiftKey) return;
  const vector = (link as Element) instanceof SVGAElement;
  const target = new URL(link.getAttribute('href') ?? '', location.href);
  if ((!vector && link.target) || target.origin !== location.origin) return;
  event.preventDefault();
  navigate(target.pathname + target.search);
  main.focus({ preventScroll: true });
});
document.addEventListener('keydown', (event) => {
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k' && state.me) {
    event.preventDefault();
    if (!document.querySelector('dialog')) commandMenu();
  }
});
window.addEventListener('popstate', route);
window.addEventListener('toolmesh:navigate', route);
window.addEventListener('toolmesh:approvals', () => void refreshBadge());
window.addEventListener('toolmesh:signed-out', () => {
  state.me = null;
  toast('Your session has expired. Sign in again.', 'bad');
  login();
});
setInterval(() => document.visibilityState === 'visible' && state.me && void refreshBadge(), 30_000);
void start();
