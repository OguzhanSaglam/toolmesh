# Architecture

## 1. Recommended topology

Use a modular monolith for the control plane and independently deployable execution workers. This keeps the MVP understandable while creating a clean boundary for future scale.

```text
Browser / Agent SDK
        |
   HTTPS / API
        |
  API Gateway Layer
        |
  Auth + Tenant Context
        |
  Application Modules
  ├── Catalog
  ├── Connections
  ├── Agents & Grants
  ├── Policy Engine
  ├── Approvals
  ├── Executions
  ├── Analytics
  └── Audit
        |
 PostgreSQL ---- Redis / Queue
        |              |
  Metadata         Worker Dispatcher
                       |
                 Isolated Workers
                 ├── MCP HTTP
                 ├── REST/OpenAPI
                 └── Custom Adapters
                       |
                 External Providers
```

## 2. Logical boundaries

**Control plane:** identity, tenancy, metadata, catalog, policy, credential references, approvals, API keys, audit and analytics.

**Execution plane:** provider-specific invocation, network egress, retries, timeouts, output normalization and redaction. Workers must not have unrestricted access to the control-plane database.

**Frontend:** presentation and user interaction only. Never enforce authorization exclusively in the UI.

## 3. Suggested monorepo

```text
apps/
  web/                 # Next.js frontend
  api/                 # REST API
  worker/              # isolated execution worker
packages/
  contracts/           # shared schemas and API types
  adapter-sdk/         # provider adapter interface
  policy-engine/       # deterministic policy evaluation
  ui/                  # shared UI primitives
  config/              # lint, tsconfig and shared config
infra/
  docker/
  compose/
  migrations/
  observability/
```

## 4. Adapter contract

Each adapter should implement:
- `validateConnection`
- `discoverTools`
- `getToolSchema`
- `invokeTool`
- `healthCheck`
- `close`

Normalize provider metadata into a Tool record while preserving the original provider schema and version. Store adapter/provider version and discovery timestamp.

## 5. Execution isolation

- Dispatch execution jobs to workers.
- Apply per-provider concurrency caps.
- Enforce network egress restrictions.
- Use bounded memory/CPU/time.
- Avoid mounting host filesystem or Docker socket into workers.
- Never execute arbitrary code inside the API process.
- Treat tool descriptions and tool outputs as untrusted data.

## 6. Data flow

1. API authenticates caller and creates a trusted execution context.
2. Policy engine evaluates identity, workspace, agent, environment, tool and operation.
3. API records an execution intent.
4. Queue dispatches an execution job.
5. Worker loads a narrowly scoped connection reference and obtains secret material only when required.
6. Adapter invokes the provider.
7. Worker normalizes and redacts output.
8. API persists final status and audit event.
9. Caller receives a stable response envelope.

## 7. Scaling path

Start with one API deployment, PostgreSQL, Redis and one worker pool. Scale workers horizontally by provider type and workload. Add read replicas, partitioning and dedicated analytics storage only after observed bottlenecks. Keep tenant and policy semantics consistent as components split.
