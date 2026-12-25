import { buildApp } from './app.ts';
import { checkAllConnections } from './catalog.ts';
import { loadConfig } from './config.ts';
import { createDb } from './db.ts';
import { sweep } from './invoke.ts';

const config = loadConfig();
const { db, pool } = createDb(config.DATABASE_URL);
const { app, context } = await buildApp(db, config, { logger: true });

const every = (ms: number, label: string, task: () => Promise<unknown>) =>
  setInterval(() => void task().catch((err: unknown) => app.log.error({ err }, `${label} başarısız`)), ms);
const timers = [
  every(30_000, 'Süre denetimi', () => sweep(context)),
  every(5 * 60_000, 'Bağlantı denetimi', () => checkAllConnections(context)),
];

await app.listen({ host: config.API_HOST, port: config.API_PORT });
for (const signal of ['SIGINT', 'SIGTERM'] as const)
  process.on(signal, () => {
    timers.forEach(clearInterval);
    void app
      .close()
      .then(() => pool.end())
      .then(() => process.exit(0));
  });
