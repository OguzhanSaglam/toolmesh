# Changelog

ToolMesh follows [Semantic Versioning](https://semver.org). Before 1.0, minor versions may contain breaking changes,
which are listed here.

## 0.3.0 - 2026-12-25

- The console, API messages, logs, demo data and tests are now in English.
- Settings addresses changed to `/settings/profile`, `/users`, `/audit` and `/system`.

## 0.2.0 - 2026-12-25

- New console design: call flow map on the overview, signal-style policy gates, grouped catalog and a to-do list.
- Phone layout with a bottom tab bar and stacked tables.
- `GET /api/v1/analytics/overview` also returns `flow` with totals per agent and connection.

## 0.1.0 - 2026-12-25

First working version.

- Gateway API with agent keys, tool grants, deny-by-default policy, approvals, rate limits, retries and idempotency.
- Isolated worker with mock, MCP Streamable HTTP and REST/OpenAPI adapters, SSRF protection and redaction.
- Console with catalog, connections, agents, policies, simulator, approvals, executions, analytics and audit log.
- Local and LDAP/Active Directory login, workspaces and roles.
- Docker Compose setup, demo data and tests.
