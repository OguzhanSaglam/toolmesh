import { loadConfig } from './config.ts';
import { createDb, runMigrations } from './db.ts';
import { seed, syncProviders } from './seed.ts';

const config = loadConfig();
const { db, pool } = createDb(config.DATABASE_URL);
try {
  const command = process.argv[2];
  if (command === 'migrate') {
    await runMigrations(db, config.MIGRATIONS_DIR);
    await syncProviders(db);
    console.log('Migrations complete.');
  } else if (command === 'seed') console.log(await seed(db, config));
  else throw new Error('Usage: cli migrate | seed');
} finally {
  await pool.end();
}
