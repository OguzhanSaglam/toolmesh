# Roadmap

## v0.1 — Local foundation
- [x] Monorepo, lint, format, typecheck and CI
- [x] Docker Compose
- [x] PostgreSQL schema and seed data
- [x] Responsive app shell and theme tokens
- [x] Authentication and organization/workspace context

## v0.2 — Catalog and connections
- [x] Tool catalog and search
- [x] Mock provider
- [x] MCP Streamable HTTP adapter
- [x] REST/OpenAPI import adapter
- [x] Connection testing and credential encryption

## v0.3 — Agent execution
- [x] Agent registry and scoped API keys
- [x] Tool grants
- [x] Deny-by-default policy engine
- [x] Execution lifecycle and isolated worker
- [ ] Durable queue (Redis/BullMQ) so running work survives an API restart
- [x] Execution detail and redaction

## v0.4 — Governance
- [x] Human approval queue
- [x] Audit log
- [x] Rate and concurrency limits
- [x] Retry/idempotency behavior
- [x] Policy simulator

## v0.5 — Developer experience
- [x] OpenAPI docs
- [x] curl and TypeScript examples
- [x] Webhooks
- [ ] SDK starter
- [x] Self-hosting and backup docs

## v1.0 — Community release
- [ ] E2E suite and accessibility review
- [ ] Security review and threat model
- [ ] Versioned release workflow
- [ ] Docker image publishing
- [ ] Demo environment and screenshots
- [ ] Contribution guide and issue templates

## Deferred from the blueprint

- Reusable tool bundles. Grants are assigned per tool today.
- SDK package. The console provides curl and TypeScript snippets.
- Webhook retries. Each event is delivered once and the last result is shown.
- Automatic deletion of old executions. Payload storage can be turned off per workspace.
- Database row-level security. Tenant scope is enforced in the service layer.
- Notification channels beyond the console badge and webhooks.
- Email invitations and password reset.
- Saved filters and column visibility in tables.
- OpenTelemetry export. Trace IDs are recorded but not exported.
- Container image scanning in CI.
- Console translations. The console is English only.

## Later
- MCP stdio via isolated worker
- Additional provider adapters
- Community adapter registry and signing/verification
- OIDC/SSO and enterprise RBAC
- Kubernetes/Helm deployment
- Multi-region hosted control plane
- Usage quotas and billing (hosted edition)
