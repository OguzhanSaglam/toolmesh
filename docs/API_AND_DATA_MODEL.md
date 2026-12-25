# API and Data Model

## 1. API conventions

Base path: `/api/v1`

- JSON request/response.
- OpenAPI 3.1 specification.
- Cursor pagination for execution/event feeds.
- ISO-8601 UTC timestamps.
- UUID identifiers.
- Idempotency key for invocation and approval decisions where applicable.
- Consistent error object:

```json
{
  "error": {
    "code": "POLICY_DENIED",
    "message": "This agent is not permitted to invoke this operation.",
    "requestId": "req_..."
  }
}
```

## 2. Core endpoints

```text
GET    /health/live
GET    /health/ready
GET    /api/v1/me
GET    /api/v1/workspaces
POST   /api/v1/workspaces
GET    /api/v1/workspaces/:workspaceId/projects

GET    /api/v1/catalog/tools
GET    /api/v1/catalog/tools/:toolId
POST   /api/v1/connections
POST   /api/v1/connections/:connectionId/test
POST   /api/v1/connections/:connectionId/discover
GET    /api/v1/connections

GET    /api/v1/agents
POST   /api/v1/agents
GET    /api/v1/agents/:agentId
PUT    /api/v1/agents/:agentId/tool-grants
POST   /api/v1/agents/:agentId/api-keys
POST   /api/v1/tools/:toolId/invoke

GET    /api/v1/policies
POST   /api/v1/policies
POST   /api/v1/policies/evaluate
GET    /api/v1/approvals
POST   /api/v1/approvals/:approvalId/decision

GET    /api/v1/executions
GET    /api/v1/executions/:executionId
GET    /api/v1/audit-events
GET    /api/v1/analytics/overview
```

## 3. Invocation request

```json
{
  "agentId": "uuid",
  "environment": "development",
  "input": {
    "query": "example"
  },
  "idempotencyKey": "client-generated-unique-value"
}
```

## 4. Invocation response

```json
{
  "executionId": "uuid",
  "status": "queued",
  "approvalRequired": false,
  "result": null,
  "traceId": "trace_..."
}
```

For synchronous adapters, the API may wait up to a configured ceiling; otherwise return queued and expose polling/webhook updates. Do not allow unbounded request duration.

## 5. Entities

- Organization: tenant boundary.
- User: human identity.
- Membership: user role in organization.
- Workspace: logical isolation and policy scope.
- Project: grouping for tools and agents.
- Environment: development/staging/production.
- Provider: adapter type and metadata.
- Connection: configured provider endpoint and state.
- Credential: encrypted secret material and rotation metadata.
- Tool: normalized provider operation.
- ToolVersion: immutable schema/version snapshot.
- Agent: registered machine caller.
- AgentToolGrant: scoped permission from agent to tool/operation.
- Policy / PolicyRule: deterministic authorization rules.
- ApprovalRequest: immutable request-bound human decision.
- Execution: invocation lifecycle record.
- ExecutionAttempt: one provider attempt.
- AuditEvent: append-only security-relevant event.
- ApiKey: hash, prefix, scopes, expiry and last-used metadata.
- Webhook: endpoint, event subscriptions and signing secret reference.

All tenant-owned records must include organization scope or be reachable only through a verified parent scope. Enforce this in service layer and, where practical, database row-level security.

## 6. Indexes and constraints

Index common lookup combinations:
- organization_id + workspace_id + created_at;
- workspace_id + status + created_at;
- agent_id + created_at;
- tool_id + created_at;
- connection_id + status;
- api_key_prefix (unique where appropriate).

Use foreign keys and uniqueness constraints for provider connection identity and tool version identity. Define deletion behavior explicitly.
