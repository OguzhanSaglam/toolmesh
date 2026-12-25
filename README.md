# ToolMesh

**One Gateway. Thousands of Tools. Unlimited Possibilities.**

ToolMesh is an open-source control plane and execution gateway for AI agents. It gives agents and teams one consistent way to discover, connect, authorize, execute, observe, and govern tools across MCP servers, REST APIs, internal services, and custom integrations.

> Status: product blueprint / implementation starter specification. This repository kit is designed to be handed to a coding agent to build the product in coherent, reviewable milestones.

## Why ToolMesh?

AI agents become useful when they can safely interact with real systems. But tools are fragmented across MCP servers, APIs, credentials, schemas, and permission models. ToolMesh provides a centralized layer for:

- **Discovery:** searchable tool catalog, categories, tags, owners, compatibility, and health.
- **Connections:** MCP (stdio and streamable HTTP), REST/OpenAPI, and custom adapters.
- **Governance:** workspaces, projects, roles, scoped credentials, approval policies, and audit trails.
- **Execution:** normalized invocation, validation, retries, timeouts, idempotency, and rate limits.
- **Observability:** execution history, structured logs, latency, errors, usage, and cost metadata.
- **Agent experience:** stable API, SDK-friendly contracts, and agent-specific tool bundles.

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
| Agents | Create agent profiles and assign approved tool bundles |
| Credentials | Store and rotate encrypted credentials |
| Policies | Define permissions, approvals, limits and restrictions |
| Executions | Inspect calls, inputs, outputs, traces and failures |
| Analytics | Usage, latency, reliability and cost metadata |
| Developer Hub | API keys, docs, SDK examples, webhooks and API explorer |
| Admin | Users, roles, audit log, system health and settings |

## Suggested technology baseline

The coding agent may propose alternatives, but must explain trade-offs before changing this baseline.

- **Frontend:** Next.js App Router, TypeScript, Tailwind CSS, shadcn/ui, TanStack Query, React Hook Form, Zod.
- **Backend:** TypeScript, NestJS or Fastify, OpenAPI-first REST API.
- **Database:** PostgreSQL with Prisma or Drizzle.
- **Cache / queue:** Redis and BullMQ (optional in local MVP; required for distributed execution).
- **Execution:** isolated worker process/container; provider adapters behind a stable interface.
- **Auth:** OIDC/OAuth-ready architecture, secure sessions, RBAC.
- **Observability:** OpenTelemetry-compatible traces, structured logs, metrics.
- **Deployment:** Docker Compose for development; production-ready container images and Helm/Kubernetes later.
- **Testing:** Vitest/Jest, Playwright, contract tests, adapter conformance tests.

## Quick start for the build agent

1. Read [`prompts/MASTER_BUILD_PROMPT.md`](prompts/MASTER_BUILD_PROMPT.md) completely.
2. Read the product, architecture, UX and security documents in `docs/`.
3. Create an implementation plan with milestones and acceptance criteria.
4. Build a working vertical slice before expanding breadth.
5. Keep the repository runnable after every milestone.

## Repository map

```text
.
├── assets/                  # SVG brand, UI and architecture references
├── docs/
│   ├── PRODUCT_SPEC.md
│   ├── ARCHITECTURE.md
│   ├── UX_AND_DESIGN_SYSTEM.md
│   ├── FUNCTIONAL_MECHANICS.md
│   ├── API_AND_DATA_MODEL.md
│   ├── SECURITY_MODEL.md
│   ├── ROADMAP.md
│   └── ACCEPTANCE_CRITERIA.md
├── prompts/
│   └── MASTER_BUILD_PROMPT.md
├── .github/
│   ├── ISSUE_TEMPLATE/
│   └── PULL_REQUEST_TEMPLATE.md
├── CONTRIBUTING.md
├── CODE_OF_CONDUCT.md
├── SECURITY.md
└── LICENSE
```

## MVP definition

The first public milestone is not “1000 integrations”. It is a trustworthy gateway with:
- workspace and user authentication;
- a curated catalog with seeded demo tools;
- MCP HTTP connection support and a mock/local adapter;
- REST/OpenAPI connection support;
- encrypted credential storage;
- permission checks before every execution;
- execution history and audit events;
- polished responsive dashboard;
- Docker Compose deployment and tests.

See [`docs/ROADMAP.md`](docs/ROADMAP.md) for sequencing.

## Screenshots and visual references

The SVG files in `assets/` are original, editable design references. They are not screenshots of a running application. Treat them as visual direction, not rigid pixel-perfect constraints.

## License

MIT. See [`LICENSE`](LICENSE).

## Contributing

Contributions are welcome. Start with [`CONTRIBUTING.md`](CONTRIBUTING.md), open an issue for substantial changes, and never commit secrets or real customer data.
