# Product Specification

## 1. Product summary

ToolMesh is an open-source tool control plane and execution gateway for AI agents. It unifies tool discovery, provider connectivity, permissions, invocation, observability and governance.

## 2. Problem

Teams connect agents to tools through one-off integrations. This creates duplicated auth logic, inconsistent schemas, opaque execution, weak access control and poor operational visibility. ToolMesh centralizes these concerns behind a consistent API and UI.

## 3. Outcomes

- A tool can be registered once and reused by multiple authorized agents.
- Every execution has an identity, policy decision, trace and audit record.
- Credentials are centrally managed and never exposed in plaintext after creation.
- Developers can integrate through a stable versioned API.
- Operators can understand what ran, why it was allowed, and what happened.

## 4. Non-goals for MVP

- Building a general-purpose AI agent framework or model hosting service.
- Hosting arbitrary user code in the control plane.
- Billing, marketplace payments or revenue sharing.
- Claiming compatibility with every MCP transport/provider.
- Guaranteeing 1000 integrations at launch; catalog scale is an architectural target.

## 5. Personas and jobs

**Agent developer:** “Give my agent a stable set of tools and a predictable API.”

**Platform engineer:** “Register internal and third-party services once, then govern access centrally.”

**Security operator:** “Know which agent invoked which operation, with which permissions.”

**Self-hoster:** “Run the gateway in my own environment and retain control of credentials and data.”

## 6. Core user journeys

### Journey A — Connect a provider
Open Connections → Add connection → select MCP or REST/OpenAPI → enter endpoint and auth → validate → discover tools → review imported tools → save connection.

### Journey B — Create an agent
Open Agents → Create agent → choose workspace/environment → define identity → attach tool bundle → set rate and approval constraints → create scoped API key → copy once.

### Journey C — Execute a tool
Agent calls `/api/v1/tools/{toolId}/invoke` → gateway authenticates → validates → evaluates policy → dispatches → records result → returns normalized envelope.

### Journey D — Investigate a failure
Open Executions → filter failed → open execution → inspect trace, provider response (redacted), retry attempts and policy context → resolve or safely retry if eligible.

## 7. Product modules

- Overview and health
- Tool catalog
- Provider connections
- Workspaces and projects
- Agent registry
- Permission grants and policy engine
- Human approval queue
- Execution history
- Analytics
- Developer hub
- Audit and administration

## 8. Success measures

Track actual product telemetry:
- time from provider registration to first successful invocation;
- percentage of executions with complete audit metadata;
- policy-denial correctness in test suite;
- adapter connection success rate;
- p50/p95/p99 execution latency by adapter;
- failed execution rate by provider;
- percentage of secrets redacted in logs and API responses;
- time to diagnose a failed execution.

Do not optimize for raw tool count at the expense of safety or quality.
