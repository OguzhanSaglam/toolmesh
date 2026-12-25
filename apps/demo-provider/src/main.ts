import { buildDemoProvider } from './server.ts';

const app = buildDemoProvider({ token: process.env.DEMO_PROVIDER_TOKEN ?? 'demo-provider-token' });
await app.listen({ host: process.env.DEMO_HOST ?? '127.0.0.1', port: Number(process.env.DEMO_PORT ?? 4200) });
for (const signal of ['SIGINT', 'SIGTERM'] as const)
  process.on(signal, () => void app.close().then(() => process.exit(0)));
