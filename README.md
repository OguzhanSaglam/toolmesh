# ToolMesh

**One Gateway. Thousands of Tools. Unlimited Possibilities.**

ToolMesh is an open-source control plane and execution gateway for AI agents. It gives agents and teams one consistent way to discover, connect, authorize, execute, observe, and govern tools across MCP servers, REST APIs, internal services, and custom integrations.

> Status: v0.3.0 alpha. The gateway, console, policy engine and three adapters work and are tested. See [what is not built yet](docs/ROADMAP.md).

![Overview: agent calls pass the policy gate and fan out to providers](docs/screenshots/overview.png)

![Execution detail showing the gate where a call was stopped](docs/screenshots/execution-detail.png)

## Quick start

Requires Node.js 22.19+ and Docker.

```bash
npm run up
```

This writes `.env` with random secrets, prints the admin password, builds the image and starts everything.
Open <http://localhost:4000> and sign in as `admin@toolmesh.local`. The password is also in `.env` as `SEED_ADMIN_PASSWORD`.

Setup without Docker, LDAP, backup and troubleshooting are in [docs/SELF_HOSTING.md](docs/SELF_HOSTING.md).

### Call a tool

1. Open **Connections** and press **Test**, then **Discover tools** on a demo connection.
2. Enable the tools you want in **Tool catalog**.
3. Create an agent, grant it a tool and create an API key.

```bash
curl -X POST "http://localhost:4000/api/v1/tools/$TOOL_ID/invoke" \
  -H "Authorization: Bearer $TOOLMESH_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{"input":{"query":"install"}}'
```

The call and its audit record then appear under **Executions** and **Settings > Audit log**.

## Why ToolMesh?

AI agents become useful when they can safely interact with real systems. But tools are fragmented across MCP servers, APIs, credentials, schemas, and permission models. ToolMesh provides a centralized layer for:

- **Discovery:** searchable tool catalog, categories, tags, risk tiers and connection health.
- **Connections:** MCP Streamable HTTP, REST/OpenAPI 3.x, and custom adapters. MCP stdio is not supported yet.
- **Governance:** workspaces, projects, roles, scoped credentials, approval policies, and audit trails.
- **Execution:** normalized invocation, validation, retries, timeouts, idempotency, and rate limits.
- **Observability:** execution history, structured logs, latency, errors and usage.
- **Agent experience:** stable API, typed contracts and per-agent tool grants.

## Product principles

1. Secure by default; never expose raw secrets after creation.
2. Make tool execution inspectable and attributable.
3. Keep the control plane separate from execution workers.
4. Prefer standards (MCP, OpenAPI, OAuth 2.1) over proprietary lock-in.
5. Start with a modular monolith; split services only when measured scale requires it.
6. Make local/self-hosted deployment a first-class experience.

## Core areas

| Area | Purpose |
|---|---|
| Overview | Workspace health, usage, recent executions, quick actions |
| Tool Catalog | Browse, search, filter, inspect and test tools |
| Connections | Configure MCP servers, REST APIs and custom providers |
| Workspaces | Isolate teams, projects, environments and policies |
| Agents | Create agent profiles and grant them tools |
| Credentials | Store and rotate encrypted credentials |
| Policies | Define permissions, approvals, limits and restrictions |
| Executions | Inspect calls, inputs, outputs, traces and failures |
| Analytics | Usage, latency and reliability |
| Developer Hub | API keys, API reference, code examples and webhooks |
| Admin | Users, roles, audit log, system health and settings |

## Technology

- **Console:** framework-free TypeScript, served by the API. No CDN or external requests.
- **API:** Fastify, Zod, OpenAPI 3.1 generated from the route schemas.
- **Worker:** a separate process with no database access. It opens credentials and makes all outbound calls.
- **Database:** PostgreSQL with Drizzle SQL migrations.
- **Login:** local accounts and LDAP/Active Directory.

The reasons and trade-offs are in [IMPLEMENTATION_PLAN.md](IMPLEMENTATION_PLAN.md).

## Repository map

```text
apps/api             REST API, sessions, policy enforcement, audit
apps/worker          isolated execution worker
apps/web             console
apps/demo-provider   local MCP and REST server for demos and tests
packages/core        contracts, policy engine, encryption, redaction, schema validation
packages/adapters    adapter contract, SSRF guard, mock, MCP and OpenAPI adapters
infra                Dockerfile and SQL migrations
tests                unit, integration and browser tests
```

## Development

```bash
npm ci && npm run setup      # then start PostgreSQL and point DATABASE_URL at it
npm run db:migrate && npm run db:seed
npm run dev
npm test                     # unit
npm run test:integration     # needs TEST_DATABASE_URL with permission to create databases
npm run test:e2e             # needs a running, seeded instance
```

## License

MIT. See [`LICENSE`](LICENSE).

## Contributing

Contributions are welcome. Start with [`CONTRIBUTING.md`](CONTRIBUTING.md), open an issue for substantial changes, and never commit secrets or real customer data.
