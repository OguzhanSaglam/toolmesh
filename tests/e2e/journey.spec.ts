import { expect, test, type Page } from '@playwright/test';

const password = process.env.SEED_ADMIN_PASSWORD ?? '';
const stamp = Date.now().toString(36);

async function signIn(page: Page, username = 'admin@toolmesh.local') {
  await page.goto('/');
  await page.getByLabel('Kullanıcı adı veya e-posta').fill(username);
  await page.getByLabel('Parola').fill(password);
  await page.getByRole('button', { name: 'Oturum aç' }).click();
  await expect(page.getByRole('heading', { name: 'Genel bakış' })).toBeVisible();
}

test('bağlantıdan çağrıya tüm akış', async ({ page, request }) => {
  const problems: string[] = [];
  page.on('pageerror', (error) => problems.push(error.message));
  await signIn(page);
  await expect(page.getByText('Demo verisi').first()).toBeVisible();

  await page.getByRole('link', { name: 'Bağlantı ekle' }).click();
  const wizard = page.getByRole('dialog', { name: 'Bağlantı ekle' });
  await expect(wizard.getByRole('radio', { name: /stdio/ })).toBeDisabled();
  await wizard.getByRole('radio', { name: /MCP Streamable/ }).check();
  await wizard.getByRole('button', { name: 'Devam' }).click();
  await wizard.getByLabel('Bağlantı adı').fill(`MCP ${stamp}`);
  await wizard.getByLabel('MCP uç noktası').fill('http://127.0.0.1:9/mcp');
  await wizard.getByRole('button', { name: 'Devam' }).click();
  await wizard.getByRole('button', { name: 'Kaydet ve sına' }).click();
  await expect(wizard.getByText('Bağlantı kurulamadı.')).toBeVisible();
  await wizard.getByRole('button', { name: 'Adresi düzenle' }).click();
  await wizard.getByLabel('MCP uç noktası').fill(`${process.env.DEMO_PROVIDER_URL ?? 'http://127.0.0.1:4200'}/mcp`);
  await wizard.getByRole('button', { name: 'Devam' }).click();
  await wizard.getByRole('button', { name: 'Kaydet ve sına' }).click();
  await expect(wizard.getByText('Bağlantı çalışıyor.')).toBeVisible();
  await wizard.getByRole('button', { name: 'Araçları keşfet' }).click();
  await wizard.getByRole('button', { name: 'Seçilenleri etkinleştir' }).click();
  await expect(page.getByText('2 araç etkinleştirildi')).toBeVisible();

  await page.getByRole('link', { name: 'Agentlar', exact: true }).click();
  await page.getByRole('button', { name: 'Agent oluştur' }).first().click();
  const create = page.getByRole('dialog', { name: 'Agent oluştur' });
  await create.getByLabel('Ad', { exact: true }).fill(`E2E ${stamp}`);
  await create.getByRole('button', { name: 'Agent oluştur' }).click();
  await expect(page.getByText('Hiç yetki yok')).toBeVisible();
  await page.getByRole('button', { name: 'Yetkileri düzenle' }).click();
  const grants = page.getByRole('dialog', { name: 'Araç yetkileri' });
  await grants
    .getByRole('checkbox', { name: /docs\.search/ })
    .first()
    .check();
  await grants
    .getByRole('checkbox', { name: /records\.delete/ })
    .first()
    .check();
  await grants.getByRole('button', { name: 'Yetkileri kaydet' }).click();
  await expect(page.getByText('2 araç için yetki kaydedildi')).toBeVisible();

  await page.getByRole('button', { name: 'Anahtar üret' }).click();
  await page.getByLabel('Anahtar adı').fill('E2E');
  await page.getByRole('dialog').getByRole('button', { name: 'Anahtar üret' }).click();
  const secret = page.getByRole('dialog', { name: 'API anahtarınız' });
  const key = (await secret.locator('pre').textContent()) ?? '';
  expect(key).toMatch(/^tm_/);
  await secret.getByRole('button', { name: 'Kopyaladım, kapat' }).click();
  await expect(page.getByText(key)).toHaveCount(0);

  const headers = { authorization: `Bearer ${key}` };
  const listed = await (await request.get('/api/v1/catalog/tools', { headers })).json();
  const idOf = (name: string) => listed.data.find((t: { name: string }) => t.name === name).id;
  const allowed = await request.post(`/api/v1/tools/${idOf('docs.search')}/invoke`, {
    headers,
    data: { input: { query: 'kurulum' } },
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
  await expect(page.locator('.gates li.bad')).toContainText('Yetki');

  await page.getByRole('link', { name: /Onaylar/ }).click();
  await expect(page.getByText(stamp).first()).toBeVisible();
  await page.getByRole('button', { name: 'Onayla' }).first().click();
  await page.getByRole('button', { name: 'Onayla ve çalıştır' }).click();
  await expect(page.getByRole('dialog', { name: 'Çağrı sonucu' }).getByText('"deleted": true')).toBeVisible();
  await page.keyboard.press('Escape');

  await page.goto('/settings/denetim');
  await expect(page.getByText('İsteği onayladı').first()).toBeVisible();
  await expect(page.getByText('Çağrı reddedildi').first()).toBeVisible();
  expect(problems).toEqual([]);
});

test('simülatör, tema, arama ve izleyici rolü', async ({ page }) => {
  await signIn(page);
  await page.keyboard.press('Control+k');
  await page.getByRole('searchbox', { name: 'Ara' }).fill('polit');
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/policies/);
  await page.getByRole('button', { name: 'Kararı göster' }).click();
  await expect(page.locator('.gates li')).toHaveCount(8);
  await page.goto('/settings');
  await page.getByLabel('Tema').selectOption('light');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await page.context().clearCookies();
  await signIn(page, 'viewer@toolmesh.local');
  await expect(page.getByRole('link', { name: 'Bağlantı ekle' })).toHaveCount(0);
  await page.goto('/settings/denetim');
  await expect(page.getByRole('heading', { name: 'Profil' })).toBeVisible();
});

test('her sayfa dört genişlikte taşmadan açılır', async ({ page }) => {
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
      'settings/kullanicilar',
      'settings/denetim',
      'settings/sistem',
    ]) {
      await page.goto(`/${path}`);
      await expect(page.locator('main h1')).toBeVisible();
      await expect(page.locator('[aria-busy]')).toHaveCount(0);
      await expect(page.getByText('Veriler yüklenemedi')).toHaveCount(0);
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      expect(overflow, `${path} ${width}px`).toBeLessThanOrEqual(0);
    }
  }
  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto('/overview');
  await page.getByRole('button', { name: 'Menüyü aç' }).click();
  await page.getByRole('link', { name: 'Araç kataloğu' }).click();
  await expect(page.getByRole('heading', { name: 'Araç kataloğu' })).toBeVisible();
  expect(problems).toEqual([]);
});
