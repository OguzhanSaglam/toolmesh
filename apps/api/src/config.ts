import { parseEncryptionKey } from '@toolmesh/core';
import { z } from 'zod';

const flag = z
  .enum(['true', 'false'])
  .default('false')
  .transform((v) => v === 'true');
const blank = (value: unknown) => (value === '' ? undefined : value);

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  API_HOST: z.string().default('127.0.0.1'),
  API_PORT: z.coerce.number().default(4000),
  COOKIE_SECURE: flag,
  TRUST_PROXY: flag,
  API_RATE_LIMIT_PER_MINUTE: z.coerce.number().int().positive().default(1200),
  WEB_ROOT: z.string().default('apps/web/dist'),
  MIGRATIONS_DIR: z.string().default('infra/migrations'),
  DATABASE_URL: z.string().min(1),
  API_KEY_PEPPER: z.string().min(24),
  CREDENTIAL_ENCRYPTION_KEY: z.string(),
  WORKER_URL: z.url().default('http://127.0.0.1:4100'),
  WORKER_TOKEN: z.string().min(24),
  SEED_ADMIN_PASSWORD: z.preprocess(blank, z.string().min(12).optional()),
  DEMO_PROVIDER_URL: z.preprocess(blank, z.url().optional()),
  DEMO_PROVIDER_TOKEN: z.preprocess(blank, z.string().optional()),
  LDAP_URL: z.preprocess(
    blank,
    z
      .string()
      .regex(/^ldaps?:\/\//)
      .optional(),
  ),
  LDAP_STARTTLS: flag,
  LDAP_ALLOW_PLAINTEXT: flag,
  LDAP_CA_FILE: z.preprocess(blank, z.string().optional()),
  LDAP_BIND_DN: z.string().default(''),
  LDAP_BIND_PASSWORD: z.string().default(''),
  LDAP_BASE_DN: z.string().default(''),
  LDAP_USER_FILTER: z.string().includes('{username}').default('(sAMAccountName={username})'),
  LDAP_NAME_ATTRIBUTE: z.string().default('displayName'),
  LDAP_REQUIRED_GROUP_DN: z.string().default(''),
  LDAP_ADMIN_GROUP_DN: z.string().default(''),
});

export type Config = ReturnType<typeof loadConfig>;

export function loadConfig(source: Record<string, string | undefined> = process.env) {
  const env = envSchema.parse(source);
  if (env.LDAP_URL?.startsWith('ldap://') && !env.LDAP_STARTTLS && !env.LDAP_ALLOW_PLAINTEXT)
    throw new Error('Unencrypted LDAP is disabled. Use ldaps:// or LDAP_STARTTLS=true.');
  if (env.LDAP_URL && !env.LDAP_REQUIRED_GROUP_DN)
    throw new Error('LDAP requires LDAP_REQUIRED_GROUP_DN; without it everyone in the directory could sign in.');
  return { ...env, encryptionKey: parseEncryptionKey(env.CREDENTIAL_ENCRYPTION_KEY) };
}
