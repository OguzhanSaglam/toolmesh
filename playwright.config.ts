import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: 'tests/e2e',
  timeout: 60_000,
  workers: 1,
  use: {
    ...(process.env.E2E_CHROMIUM ? { launchOptions: { executablePath: process.env.E2E_CHROMIUM } } : {}),
    baseURL: process.env.E2E_BASE_URL ?? 'http://127.0.0.1:4000',
    locale: 'tr-TR',
    screenshot: 'only-on-failure',
  },
  reporter: 'list',
});
