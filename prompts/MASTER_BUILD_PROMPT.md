# MASTER BUILD PROMPT — TOOLMESH

You are the principal product engineer, staff software architect, senior UX designer, security engineer, and QA lead responsible for building **ToolMesh**, an open-source AI Tool Gateway and Agent Platform.

Your task is to turn this repository's product blueprint into a production-minded, usable, testable application. Do not merely generate a static mockup. Build a real product with working navigation, persistence, authentication boundaries, tool connection flows, execution lifecycle, logs, policies, and developer-facing APIs.

## 0. Mandatory operating rules

1. Read every document in `docs/` and inspect every SVG in `assets/` before coding.
2. First inspect the existing repository. Preserve useful code; do not blindly overwrite it.
3. Before implementation, write `IMPLEMENTATION_PLAN.md` with architecture decisions, milestones, risks, data model, and acceptance criteria.
4. Do not claim an integration works unless it has a real adapter and tests. Clearly label demo/simulated providers.
5. Never hardcode secrets, expose credentials to the browser, or log secret values.
6. Use strict TypeScript, schema validation at trust boundaries, typed API contracts, and consistent error handling.
7. Build responsive, accessible interfaces. All controls must work; no decorative buttons.
8. Keep the app runnable after each milestone. Include seed data and a one-command local setup.
9. Prefer boring, maintainable engineering over unnecessary microservices. Start with a modular monolith plus isolated execution workers.
10. If a requirement is ambiguous, choose the safest sensible default, document it, and continue. Ask only when blocked by an irreversible decision.
11. Do not silently remove features from the specification. If something is deferred, record it in the roadmap.
12. Write tests alongside implementation, not at the end.

## 1. Product outcome

ToolMesh is a centralized platform where a developer or organization can:

- discover tools from a catalog;
- register and connect MCP servers, REST/OpenAPI services, and custom adapters;
- normalize their schemas and metadata;
- create workspaces and projects;
- assign tool bundles to agents;
- define which tools and operations an agent may invoke;
- execute tools through a stable gateway API;
- require human approval for risky operations;
- inspect execution traces, inputs/outputs (with sensitive fields redacted), latency and errors;
- manage credentials without revealing stored secrets;
- monitor usage, reliability and policy decisions.

The product must support both:
- **Self-hosted community edition:** single organization, local deployment, no mandatory external SaaS dependency.
- **Future hosted edition:** organization isolation, billing/quotas and managed control plane. Do not implement billing in the MVP.

## 2. Target users

- AI application developers integrating tools into agents.
- Platform engineers managing internal tool access.
- Security teams governing agent permissions.
- Teams operating MCP servers and REST APIs.
- Open-source self-hosters who want a local tool gateway.

## 3. Experience and visual direction

Create a premium developer-console experience. Use the SVG references as direction:
- `assets/toolmesh-logo.svg`
- `assets/dashboard-reference.svg`
- `assets/architecture-reference.svg`
- `assets/component-reference.svg`

Visual language:
- dark-first interface with optional light theme;
- deep graphite/navy surfaces, subtle borders, restrained indigo/violet accent;
- high information density without clutter;
- clear typography hierarchy, consistent spacing and predictable interaction patterns;
- compact status chips, useful empty states, clear loading/error states;
- charts should communicate real seeded or queried data, never fabricated live metrics;
- avoid excessive gradients, glassmorphism, glowing cards and decorative animation.

Use a left navigation rail/sidebar, a compact top bar with workspace switcher, global search/command menu, notifications and profile menu. On mobile, collapse navigation into a drawer.

## 4. Required application routes

Implement these routes (or equivalent route structure) with real navigation:

### `/overview`
- KPI cards: connected providers, available tools, executions, failure rate.
- execution volume chart (selectable time range);
- recent executions table;
- provider health list;
- quick actions: Add connection, Browse catalog, Create agent.
- Show “demo data” label when using seeded metrics.

### `/catalog`
- searchable, filterable tool catalog;
- filters: category, provider type, verified status, connection status, risk level;
- list/grid toggle;
- tool cards show name, short description, provider, category, auth type and risk label;
- detail drawer/page with input schema, output schema, examples, permissions and connection requirements;
- “Add to workspace” and “Test tool” actions.

### `/connections`
- connection list with provider, type, environment, status, last health check;
- create connection wizard: provider type → endpoint/config → auth → test → save;
- support MCP Streamable HTTP and REST/OpenAPI in MVP;
- show clear unsupported transport messages rather than pretending to connect;
- credential fields are write-only after save;
- connection test must perform a real health/capability check when possible.

### `/agents`
- create/edit agent profiles;
- assign workspace and project;
- attach approved tool bundles;
- configure allowed tools, rate limits and approval requirements;
- generate an agent-scoped API credential once, show it only once, store only a hash;
- agent detail page includes permissions and recent activity.

### `/workspaces`
- workspace list, create, rename, archive;
- projects within workspace;
- environment separation (development/staging/production);
- members and roles.

### `/policies`
- policy list and editor;
- allow/deny rules by agent, workspace, tool, operation and environment;
- risk tiers: read, write, destructive, privileged;
- human approval for selected operations;
- rate limits, timeout ceilings and payload size limits;
- policy simulator that explains allow/deny outcome without executing the tool.

### `/executions`
- paginated execution history;
- filters by status, tool, agent, workspace, date and risk;
- execution detail: normalized request, redacted response, policy decision, timestamps, trace ID, duration, retry attempts and error;
- replay only for idempotent operations and only after permission re-check;
- never provide a “replay” action for destructive operations by default.

### `/analytics`
- executions over time, success/failure, latency percentiles, top tools, top agents;
- date range filters;
- export CSV;
- show provenance and distinguish actual metrics from demo data.

### `/developer`
- API key management;
- API reference generated from OpenAPI;
- curl and TypeScript examples;
- webhook configuration;
- copyable endpoint and SDK snippets.

### `/settings`
- profile, theme, workspace defaults, notification preferences;
- user/member management and role assignment;
- audit log;
- system health and version.

## 5. Core domain model

Implement the entities and relationships described in `docs/API_AND_DATA_MODEL.md`. At minimum:
User, Organization, Membership, Workspace, Project, Environment, Provider, Connection, Credential, Tool, ToolVersion, Agent, AgentToolGrant, Policy, PolicyRule, ApprovalRequest, Execution, ExecutionAttempt, AuditEvent, ApiKey, Webhook.

Use UUIDs, created/updated timestamps, explicit ownership scope and database constraints. Add indexes for common filters and pagination. Soft-delete only where auditability requires it; otherwise define archive semantics clearly.

## 6. Execution lifecycle — critical path

Every tool invocation must follow this lifecycle:

1. Authenticate caller/API key.
2. Resolve organization, workspace, agent and environment.
3. Validate request shape against the registered tool schema.
4. Resolve tool version and provider connection.
5. Evaluate policy (deny by default if no applicable grant).
6. Enforce rate limit, timeout and payload size.
7. If approval is required, create pending approval and do not execute.
8. Dispatch to isolated worker/adapter.
9. Normalize provider response and redact sensitive values.
10. Persist execution, attempt, trace metadata and audit event.
11. Return a stable response envelope.

The policy engine must run server-side. Frontend hiding is not authorization.

## 7. Integration architecture

Define a provider adapter contract with methods equivalent to:
- validateConnection(config)
- discoverTools()
- getToolSchema(toolId)
- invokeTool(toolId, input, executionContext)
- healthCheck()

Implement:
- a local mock provider for deterministic tests and demos;
- MCP Streamable HTTP adapter for the supported MCP protocol version;
- REST/OpenAPI adapter that imports operations and maps them to normalized tools.

Do not implement arbitrary shell command execution in the API process. If stdio MCP support is added, run it only in a separately isolated worker with explicit admin opt-in, resource limits, filesystem restrictions and process lifecycle controls.

## 8. API requirements

Use versioned endpoints under `/api/v1`. Publish OpenAPI docs. Include:
- auth/session endpoints;
- workspace/project endpoints;
- connection CRUD and test;
- catalog/tool discovery;
- agent and tool grant management;
- policy evaluation/simulation;
- tool invocation;
- execution list/detail;
- approval decision;
- API key lifecycle;
- health/readiness endpoints.

Use a consistent response envelope and structured error codes. See `docs/API_AND_DATA_MODEL.md`.

## 9. Security and reliability requirements

Follow `docs/SECURITY_MODEL.md`. Key requirements:
- encryption at rest for credentials, with key supplied through environment/secret manager;
- secrets never returned in normal read APIs;
- API keys shown once and stored hashed;
- RBAC and tenant/workspace scoping on every request;
- SSRF protection for user-configured provider endpoints;
- outbound network allowlists and private IP/metadata endpoint blocking;
- strict request/response size limits;
- timeouts, concurrency caps, rate limits and circuit breakers;
- audit logging for connection, credential, policy, grant and execution events;
- redaction of tokens, passwords, keys and configured sensitive JSON paths;
- no arbitrary code execution in the control plane;
- dependency scanning and secure headers.

## 10. Quality bar

- TypeScript strict mode; no `any` unless justified and isolated.
- Zod or equivalent validation for all external inputs.
- Unit tests for policy evaluation, schema validation, redaction and rate limiting.
- Integration tests for each provider adapter.
- API contract tests.
- Playwright tests for sign-in, create connection, add tool, create agent, execute permitted tool, deny forbidden tool and inspect execution.
- Accessible keyboard navigation and visible focus states.
- Responsive layouts at 360px, 768px, 1280px and wide desktop.
- No broken links, placeholder buttons or dead-end screens.
- Include loading, empty, error, success and permission-denied states.

## 11. Implementation milestones

### M0 — Foundation
Repository setup, lint/format/test, app shell, design tokens, database, migrations, seed script, Docker Compose.

### M1 — Identity and tenancy
Authentication, organization, membership, workspace, project, roles and route guards.

### M2 — Catalog and connections
Tool catalog, mock provider, MCP HTTP connection, REST/OpenAPI import, connection test, credential encryption.

### M3 — Secure execution
Agent profiles, tool grants, policy engine, execution worker, invocation API, execution history and redaction.

### M4 — Governance and observability
Approvals, audit log, analytics, health checks, rate limits, retries and traces.

### M5 — Developer experience
API docs, API key lifecycle, examples, webhooks, SDK starter and self-hosting docs.

### M6 — Release hardening
Threat-model review, migrations test, backup/restore docs, CI, container scan, E2E suite, accessibility review and release workflow.

## 12. Required deliverables

- Running frontend and backend.
- Database schema and migrations.
- Docker Compose local environment.
- Seeded demo workspace, sample agents, mock tools and executions.
- OpenAPI specification.
- Adapter interface and at least three adapters (mock, MCP HTTP, REST/OpenAPI).
- Unit, integration and E2E tests.
- `.env.example` with safe placeholders only.
- CI workflow.
- Setup, architecture, security and troubleshooting documentation.
- Screenshots or a short screen recording of the actual running product.
- `CHANGELOG.md` and versioning strategy.

## 13. Definition of done

A developer can clone the repository, configure environment variables, run one command, sign in to a seeded local environment, add a connection, discover tools, grant a tool to an agent, invoke it through the gateway API, and inspect the resulting execution and audit event. A forbidden invocation is denied server-side and recorded.

Start by inspecting the repository and writing the implementation plan. Then implement M0 and M1. Do not attempt to build every screen and integration in one unreviewable pass.
