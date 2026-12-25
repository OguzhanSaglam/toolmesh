import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import pg from 'pg';
import * as schema from './schema.ts';

export function createDb(url: string) {
  const pool = new pg.Pool({ connectionString: url, max: 15 });
  pool.on('error', (error) => console.error('PostgreSQL connection error:', error.message));
  return { db: drizzle(pool, { schema }), pool };
}

export type Db = ReturnType<typeof createDb>['db'];
export type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];
export const runMigrations = (db: Db, folder: string) => migrate(db, { migrationsFolder: folder });
