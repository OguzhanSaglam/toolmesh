# Functional Mechanics

## 1. Catalog and discovery

- Search by tool name, description, provider, category and tags.
- Filter by protocol, auth type, risk, verification and connection.
- Tool metadata includes stable ID, provider ID, version, input schema, output schema, tags, risk tier and documentation URL.
- Imported tools remain disabled until reviewed and granted to an agent.
- Discovery is repeatable and version-aware; changed schemas create a new ToolVersion rather than silently overwriting history.

## 2. Connections

Connection states: Draft → Testing → Connected / Degraded / Failed → Disabled.

A connection stores endpoint and non-secret configuration separately from encrypted credentials. Support connection test, health check, rediscovery, rotate credential and disable.

MVP transports:
- MCP Streamable HTTP.
- REST/OpenAPI import and invocation.
- Local mock adapter.

Stdio MCP is a later opt-in feature requiring isolated process execution.

## 3. Agents and grants

An agent is a registered caller identity, not an LLM runtime. It has:
- name, description, owner and workspace;
- environment;
- status;
- scoped API key;
- tool grants;
- rate and concurrency limits;
- approval requirements.

A grant can scope to tool, operation, environment and risk tier. Default is deny.

## 4. Policy evaluation

Evaluation order:
1. Is caller authenticated and active?
2. Does caller belong to the requested organization/workspace?
3. Is the agent active in this environment?
4. Is the tool connected and enabled?
5. Is there an explicit grant?
6. Does any deny rule match?
7. Does the request exceed rate, concurrency, timeout or payload limits?
8. Is approval required?

Explicit deny overrides allow. No matching allow means deny. Return a machine-readable reason code and human-readable explanation.

## 5. Approval workflow

Pending approval must not execute the tool. Approval records:
- requester and agent;
- requested tool and operation;
- redacted input preview;
- risk classification;
- expiry;
- approver and decision;
- decision note.

Approval is bound to a request hash so the payload cannot be changed after approval. Expired approvals are denied.

## 6. Execution states

`queued → validating → awaiting_approval → running → succeeded | failed | timed_out | cancelled | denied`

Persist attempts separately. Retry only when the operation is idempotent or an idempotency key makes retry safe. Record each retry and reason.

## 7. Observability

Capture:
- execution ID and trace ID;
- organization/workspace/agent/tool IDs;
- provider and adapter version;
- policy decision;
- queued/start/end timestamps;
- duration;
- attempt count;
- normalized status and error code;
- redacted request/response size;
- optional cost metadata if provider reports it.

Never store secrets in logs. Avoid storing full payloads by default; allow workspace-level retention policy and field redaction.

## 8. Analytics

Use persisted executions as the source of truth. Support date filters and workspace/environment scopes. Define formulas:
- success rate = succeeded / completed executions;
- failure rate = failed + timed_out / completed executions;
- p95 latency = 95th percentile of successful execution duration;
- tool usage = count by tool ID.

Clearly label demo seed data.
