import { chromium } from '@playwright/test';

const base = process.env.E2E_BASE_URL ?? 'http://127.0.0.1:4000';
const browser = await chromium.launch(process.env.E2E_CHROMIUM ? { executablePath: process.env.E2E_CHROMIUM } : {});
const page = await browser.newPage({
  viewport: { width: 1440, height: 900 },
  locale: 'tr-TR',
  timezoneId: 'Europe/Istanbul',
});
await page.goto(base);
await page.getByLabel('Kullanıcı adı veya e-posta').fill('admin@toolmesh.local');
await page.getByLabel('Parola').fill(process.env.SEED_ADMIN_PASSWORD ?? '');
await page.getByRole('button', { name: 'Oturum aç' }).click();
await page.getByRole('heading', { name: 'Genel bakış' }).waitFor();
const shot = async (path, name) => {
  await page.goto(base + path);
  await page.locator('main h1').waitFor();
  await page.waitForFunction(() => !document.querySelector('[aria-busy]'));
  await page.waitForTimeout(150);
  await page.screenshot({ path: `docs/screenshots/${name}.png` });
};
for (const name of [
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
])
  await shot(`/${name}`, name);
await page.goto(`${base}/executions?status=denied`);
await page.locator('td a').first().click();
await page.locator('.gates').waitFor();
await page.screenshot({ path: 'docs/screenshots/execution-detail.png' });
await page.setViewportSize({ width: 390, height: 844 });
await shot('/overview', 'mobile-overview');
await shot('/executions', 'mobile-executions');
await browser.close();
