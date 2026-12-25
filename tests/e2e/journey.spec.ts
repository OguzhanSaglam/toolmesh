import { expect, test, type Page } from '@playwright/test';

const password = process.env.SEED_ADMIN_PASSWORD ?? '';
const stamp = Date.now().toString(36);

async function signIn(page: Page, username = 'admin@toolmesh.local') {
  await page.goto('/');
  await page.getByLabel('Username or email').fill(username);
  await page.getByLabel('Password').fill(password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('heading', { name: 'Overview' })).toBeVisible();
}

test('the full journey from connection to execution', async ({ page, request }) => {
  const problems: string[] = [];
  page.on('pageerror', (error) => problems.push(error.message));
  await signIn(page);
  await expect(page.getByText('Demo data').first()).toBeVisible();

  await page.getByRole('link', { name: 'Add connection' }).click();
  const wizard = page.getByRole('dialog', { name: 'Add connection' });
  await expect(wizard.getByRole('radio', { name: /stdio/ })).toBeDisabled();
  await wizard.getByRole('radio', { name: /MCP Streamable/ }).check();
  await wizard.getByRole('button', { name: 'Continue' }).click();
  await wizard.getByLabel('Connection name').fill(`MCP ${stamp}`);
  await wizard.getByLabel('MCP endpoint').fill('http://127.0.0.1:9/mcp');
  await wizard.getByRole('button', { name: 'Continue' }).click();
  await wizard.getByRole('button', { name: 'Save and test' }).click();
  await expect(wizard.getByText('The connection failed.')).toBeVisible();
  await wizard.getByRole('button', { name: 'Edit address' }).click();
  await wizard.getByLabel('MCP endpoint').fill(`${process.env.DEMO_PROVIDER_URL ?? 'http://127.0.0.1:4200'}/mcp`);
  await wizard.getByRole('button', { name: 'Continue' }).click();
  await wizard.getByRole('button', { name: 'Save and test' }).click();
  await expect(wizard.getByText('The connection works.')).toBeVisible();
  await wizard.getByRole('button', { name: 'Discover tools' }).click();
  await wizard.getByRole('button', { name: 'Enable selected' }).click();
  await expect(page.getByText('2 tools enabled')).toBeVisible();

  await page.getByRole('link', { name: 'Agents', exact: true }).click();
  await page.getByRole('button', { name: 'Create agent' }).first().click();
  const create = page.getByRole('dialog', { name: 'Create agent' });
  await create.getByLabel('Name', { exact: true }).fill(`E2E ${stamp}`);
  await create.getByRole('button', { name: 'Create agent' }).click();
  await expect(page.getByText('No grants')).toBeVisible();
  await page.getByRole('button', { name: 'Edit grants' }).click();
  const grants = page.getByRole('dialog', { name: 'Tool grants' });
  await grants
    .getByRole('checkbox', { name: /docs\.search/ })
    .first()
    .check();
  await grants
    .getByRole('checkbox', { name: /records\.delete/ })
    .first()
    .check();
  await grants.getByRole('button', { name: 'Yetkileri kaydet' }).click();
  await expect(page.getByText('2 tools granted')).toBeVisible();

  await page.getByRole('button', { name: 'Create key' }).click();
  await page.getByLabel('Key name').fill('E2E');
  await page.getByRole('dialog').getByRole('button', { name: 'Create key' }).click();
  const secret = page.getByRole('dialog', { name: 'Your API key' });
  const key = (await secret.locator('pre').textContent()) ?? '';
  expect(key).toMatch(/^tm_/);
  await secret.getByRole('button', { name: 'I copied it, close' }).click();
  await expect(page.getByText(key)).toHaveCount(0);

  const headers = { authorization: `Bearer ${key}` };
  const listed = await (await request.get('/api/v1/catalog/tools', { headers })).json();
  const idOf = (name: string) => listed.data.find((t: { name: string }) => t.name === name).id;
  const allowed = await request.post(`/api/v1/tools/${idOf('docs.search')}/invoke`, {
    headers,
    data: { input: { query: 'install' } },
  });
  expect((await allowed.json()).status).toBe('succeeded');
  const held = await request.post(`/api/v1/tools/${idOf('records.delete')}/invoke`, {
    headers,
    data: { input: { recordId: stamp } },
  });
  expect(held.status()).toBe(202);

  const all = await page.request.get('/api/v1/workspaces').then((r) => r.json());
  const tools = await page.request.get(`/api/v1/catalog/tools?workspaceId=${all.data[0].id}`).then((r) => r.json());
  const forbidden = tools.data.find((t: { name: string }) => t.name === 'access.rotate_key').id;
  const denied = await request.post(`/api/v1/tools/${forbidden}/invoke`, {
    headers,
    data: { input: { service: 'x' } },
  });
  expect(denied.status()).toBe(403);
  await page.goto(`/executions/${(await denied.json()).error.details.executionId}`);
  await expect(page.locator('.gates li.bad')).toContainText('Grant');

  await page.getByRole('link', { name: /Approvals/ }).click();
  await expect(page.getByText(stamp).first()).toBeVisible();
  await page.getByRole('button', { name: 'Approve' }).first().click();
  await page.getByRole('button', { name: 'Approve and run' }).click();
  await expect(page.getByRole('dialog', { name: 'Execution result' }).getByText('"deleted": true')).toBeVisible();
  await page.keyboard.press('Escape');

  await page.goto('/settings/audit');
  await expect(page.getByText('Approved request').first()).toBeVisible();
  await expect(page.getByText('Execution denied').first()).toBeVisible();
  expect(problems).toEqual([]);
});

test('simulator, theme, search and viewer role', async ({ page }) => {
  await signIn(page);
  await page.keyboard.press('Control+k');
  await page.getByRole('searchbox', { name: 'Search' }).fill('polic');
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/policies/);
  await page.getByRole('button', { name: 'Show decision' }).click();
  await expect(page.locator('.gates li')).toHaveCount(8);
  await page.goto('/settings');
  await page.getByLabel('Theme').selectOption('light');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await page.context().clearCookies();
  await signIn(page, 'viewer@toolmesh.local');
  await expect(page.getByRole('link', { name: 'Add connection' })).toHaveCount(0);
  await page.goto('/settings/audit');
  await expect(page.getByRole('heading', { name: 'Profile' })).toBeVisible();
});

test('every page fits at four widths', async ({ page }) => {
  test.setTimeout(180_000);
  const problems: string[] = [];
  page.on('pageerror', (error) => problems.push(error.message));
  page.on(
    'response',
    (response) =>
      response.status() >= 400 &&
      response.url().includes('/api/') &&
      !response.url().endsWith('/me') &&
      problems.push(`${response.status()} ${response.url()}`),
  );
  await signIn(page);
  for (const width of [360, 768, 1280, 1920]) {
    await page.setViewportSize({ width, height: 900 });
    for (const path of [
      'overview',
      'catalog',
      'connections',
      'agents',
      'policies',
      'approvals',
      'executions',
      'analytics',
      'workspaces',
      'developer',
      'settings',
      'settings/users',
      'settings/audit',
      'settings/system',
    ]) {
      await page.goto(`/${path}`);
      await expect(page.locator('main h1')).toBeVisible();
      await expect(page.locator('[aria-busy]')).toHaveCount(0);
      await expect(page.getByText('The data could not be loaded')).toHaveCount(0);
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      expect(overflow, `${path} ${width}px`).toBeLessThanOrEqual(0);
    }
  }
  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto('/overview');
  await page.getByRole('button', { name: 'Open menu' }).click();
  await page.getByRole('link', { name: 'Tool catalog' }).click();
  await expect(page.getByRole('heading', { name: 'Tool catalog' })).toBeVisible();
  expect(problems).toEqual([]);
});
