# Self-hosting

## Configuration

`npm run setup` creates `.env` from `.env.example` and fills in random secrets. It never overwrites an existing file.

| Variable | Purpose |
|---|---|
| `CREDENTIAL_ENCRYPTION_KEY` | 32-byte base64 key that encrypts provider credentials. Losing it makes them unreadable |
| `API_KEY_PEPPER` | Mixed into API key hashes. Changing it invalidates every agent key |
| `WORKER_TOKEN` | Shared secret between the API and the worker |
| `OUTBOUND_ALLOWLIST` | Internal `host:port` pairs the worker may reach, comma separated |
| `COMPOSE_OUTBOUND_ALLOWLIST` | The same list when running with Docker Compose. Defaults to `demo:4200` |
| `COOKIE_SECURE` | Set to `true` when served over HTTPS |
| `TRUST_PROXY` | Set to `true` only behind a reverse proxy that overwrites `X-Forwarded-For` |

Compose publishes port 4000 on localhost only. For other users, put a TLS reverse proxy in front of it and set
`COOKIE_SECURE=true`.

## Without Docker

Use PostgreSQL 15 or newer. Set `DATABASE_URL` in `.env`, then:

```bash
npm ci && npm run build
npm run db:migrate && npm run db:seed
node --env-file=.env dist/worker.mjs
node --env-file=.env dist/api.mjs
node --env-file=.env dist/demo.mjs   # optional demo provider
```

Run the worker as its own user, with an environment that contains only the worker variables.

## LDAP and Active Directory

```ini
LDAP_URL=ldaps://dc01.example.com
LDAP_BIND_DN=CN=toolmesh,OU=Service,DC=example,DC=com
LDAP_BIND_PASSWORD=...
LDAP_BASE_DN=DC=example,DC=com
LDAP_REQUIRED_GROUP_DN=CN=ToolMesh Users,OU=Groups,DC=example,DC=com
LDAP_ADMIN_GROUP_DN=CN=ToolMesh Admins,OU=Groups,DC=example,DC=com
```

Users must be direct members of one of the two groups; nested groups are not resolved. Admin group members become
organization admins. Other users have no workspace access until an admin adds them. Group changes apply at the next
sign-in, and sessions last up to 12 hours, so close the account in the console to cut access immediately.
Unencrypted LDAP is refused unless `LDAP_ALLOW_PLAINTEXT=true`. For a private CA, set `LDAP_CA_FILE` and mount the file.
Local accounts keep working, so you can still sign in if the directory is down.

## Backup and restore

Back up the database and `.env` together, and store them separately. A database without its encryption key cannot
use saved credentials.

```bash
docker compose exec -T postgres pg_dump -U toolmesh -Fc toolmesh > toolmesh.dump
docker compose stop api
docker compose exec -T postgres pg_restore -U toolmesh -d toolmesh --clean --if-exists < toolmesh.dump
docker compose start api
```

## Rotating secrets

- **Provider credential:** open the connection and choose *Replace credential*.
- **Agent key:** create a new key, switch the agent to it, then revoke the old one.
- **`WORKER_TOKEN`:** change it and restart the API and worker together.
- **`CREDENTIAL_ENCRYPTION_KEY`:** there is no automatic re-encryption yet. Change it, restart, then enter each
  provider credential again and recreate webhooks. Approvals pending at that moment cannot be approved.

## Data kept

Executions, approvals and audit events are kept until you delete them from the database. Turning off *Store request
and response content* for a workspace stops storing inputs and results for new calls. Approval requests still keep a redacted preview.

## Troubleshooting

| Symptom | Cause and fix |
|---|---|
| "blocked for outbound calls" on a connection | The address is internal. Add its exact `host:port` to the allowlist and restart the worker |
| "returned a redirect" | Redirects are never followed. Enter the final address |
| `/health/ready` returns 503 | The response shows whether the database or the worker is down |
| Sign-in returns to the form | `COOKIE_SECURE=true` needs HTTPS |
| A tool turned itself off | Its schema changed at the provider. Review and enable it again |
| `CIRCUIT_OPEN` | The provider failed five times in a row. Calls resume after 30 seconds |
| Compose says a variable is missing | Run `npm run setup` first |
