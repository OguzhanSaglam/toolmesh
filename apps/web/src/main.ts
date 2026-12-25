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
import { button, dialog, empty, errorState, form, toast } from './ui.ts';
import { developer, policies, settings, workspaces } from './views/admin.ts';
import { analytics, approvals, executionDetail, executions, overview, pendingCount } from './views/monitor.ts';
import { agentDetail, agents, catalog, connections } from './views/registry.ts';

const root = document.getElementById('app') as HTMLElement;
const NAV: ([string, string] | null)[] = [
  ['/overview', 'Genel bakış'],
  ['/executions', 'Çağrılar'],
  ['/approvals', 'Onaylar'],
  ['/analytics', 'Analitik'],
  null,
  ['/catalog', 'Araç kataloğu'],
  ['/connections', 'Bağlantılar'],
  ['/agents', 'Agentlar'],
  ['/policies', 'Politikalar'],
  null,
  ['/workspaces', 'Çalışma alanları'],
  ['/developer', 'Geliştirici'],
  ['/settings', 'Ayarlar'],
];
const TABS: [string, string][] = [
  ['/overview', 'Bakış'],
  ['/executions', 'Çağrılar'],
  ['/approvals', 'Onaylar'],
  ['/catalog', 'Katalog'],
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
  document.title = 'Giriş, ToolMesh';
  root.replaceChildren(
    h(
      'main',
      { class: 'login' },
      loginArt(),
      h(
        'div',
        { class: 'stack' },
        h('div', { class: 'brand', style: 'padding:0' }, h('img', { src: '/mark.svg', alt: '' }), 'ToolMesh'),
        h('h1', {}, 'Oturum açın'),
        form(
          [
            { name: 'username', label: 'Kullanıcı adı veya e-posta', required: true, autocomplete: 'username' },
            { name: 'password', label: 'Parola', type: 'password', required: true, autocomplete: 'current-password' },
          ],
          'Oturum aç',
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
  const input = h('input', { type: 'search', placeholder: 'Sayfa, araç veya agent ara', 'aria-label': 'Ara' });
  const items: [string, string, string][] = NAV.filter((n) => n !== null).map(([path, label]) => [
    path,
    label,
    'Sayfa',
  ]);
  const render = () => {
    const text = input.value.toLocaleLowerCase('tr');
    const found = items.filter(([, label]) => label.toLocaleLowerCase('tr').includes(text)).slice(0, 12);
    results.replaceChildren(
      ...(found.length
        ? found.map(([href, label, kind]) => h('a', { href }, label, h('span', { class: 'muted' }, kind)))
        : [h('p', { class: 'muted' }, 'Sonuç yok.')]),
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
  const modal = dialog('Ara', () => box);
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
            'Araç',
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
    badge.setAttribute('aria-label', `${count} bekleyen onay`);
  }
}

let main: HTMLElement;
let title: string;
function shell() {
  main = h('main', { id: 'main', tabindex: '-1' });
  const container = h('div', { class: 'shell' });
  const menuButton = h(
    'button',
    { type: 'button', 'aria-label': 'Menüyü aç', 'aria-expanded': 'false' },
    icon('menu'),
    'Menü',
  );
  const setNav = (open: boolean) => {
    container.classList.toggle('nav-open', open);
    menuButton.setAttribute('aria-expanded', String(open));
    menuButton.setAttribute('aria-label', open ? 'Menüyü kapat' : 'Menüyü aç');
  };
  const closeNav = () => setNav(false);
  menuButton.addEventListener('click', () => setNav(!container.classList.contains('nav-open')));
  const tabbar = h(
    'nav',
    { class: 'tabbar', 'aria-label': 'Hızlı menü' },
    TABS.map(([href, label]) => h('a', { href }, icon(href.slice(1)), label, href === '/approvals' && badges[1])),
    menuButton,
  );
  tabbar.addEventListener('click', (event) => (event.target as Element).closest('a') && closeNav());
  const switcher = h(
    'select',
    { 'aria-label': 'Çalışma alanı' },
    state.workspaces.map((w) =>
      h('option', { value: w.id, selected: w.id === state.workspaceId }, `${w.name}${w.archivedAt ? ' (arşiv)' : ''}`),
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
    h('summary', { 'aria-label': 'Profil menüsü' }, h('span', { class: 'user-name' }, state.me?.name ?? ''), ' ▾'),
    h(
      'div',
      {},
      h('a', { class: 'button ghost', href: '/settings/profil' }, 'Profil ve tema'),
      button(
        'Oturumu kapat',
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
      h('label', { class: 'field small muted' }, 'Çalışma alanı', switcher),
      h(
        'nav',
        { 'aria-label': 'Ana menü' },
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
          h('span', { class: 'row' }, icon('search'), 'Ara'),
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
  title = NAV.find((n) => n?.[0] === `/${section}`)?.[1] ?? 'Bulunamadı';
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
    main.replaceChildren(
      empty('Erişebildiğiniz çalışma alanı yok', 'Bir yöneticiden sizi bir çalışma alanına eklemesini isteyin.'),
    );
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
        'Sayfa bulunamadı',
        'Adresi denetleyin veya menüden devam edin.',
        h('a', { class: 'button', href: '/overview' }, 'Genel bakışa dön'),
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
  toast('Oturum süreniz doldu. Yeniden giriş yapın.', 'bad');
  login();
});
setInterval(() => document.visibilityState === 'visible' && state.me && void refreshBadge(), 30_000);
void start();
