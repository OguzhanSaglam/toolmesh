import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';

if (existsSync('.env')) {
  console.log('.env already exists and was not changed.');
  process.exit(0);
}
const token = (bytes) => randomBytes(bytes).toString('base64url');
const databasePassword = token(18);
const adminPassword = token(12);
const values = {
  POSTGRES_PASSWORD: databasePassword,
  DATABASE_URL: `postgresql://toolmesh:${databasePassword}@localhost:5432/toolmesh`,
  CREDENTIAL_ENCRYPTION_KEY: randomBytes(32).toString('base64'),
  API_KEY_PEPPER: token(32),
  WORKER_TOKEN: token(32),
  SEED_ADMIN_PASSWORD: adminPassword,
  DEMO_PROVIDER_TOKEN: token(24),
};
const content = readFileSync('.env.example', 'utf8').replace(/^([A-Z_]+)=.*$/gm, (line, key) =>
  key in values ? `${key}=${values[key]}` : line,
);
writeFileSync('.env', content, { mode: 0o600 });
console.log(`.env created.\nUser: admin@toolmesh.local\nPassword: ${adminPassword}`);
