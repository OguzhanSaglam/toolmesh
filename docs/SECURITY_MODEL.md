# Security Model

ToolMesh can execute operations against external systems. Treat it as a privileged security boundary.

## Threats to address

- stolen or over-scoped API keys;
- cross-tenant data access;
- malicious or compromised MCP servers;
- SSRF through user-supplied provider URLs;
- prompt injection embedded in tool descriptions or outputs;
- credential leakage in logs, browser responses or exceptions;
- resource exhaustion through slow or repeated tool calls;
- replay of destructive operations;
- supply-chain compromise.

## Mandatory controls

### Identity and tenancy
- Authenticate every API request.
- Enforce organization/workspace scope server-side.
- Use least-privilege roles.
- API keys are scoped, revocable, expiring and stored as secure hashes.
- Rotate signing and encryption keys with documented procedures.

### Credential handling
- Encrypt credentials using authenticated encryption (e.g. AES-256-GCM) with keys supplied by environment/secret manager.
- Never return stored secret material.
- Never include credentials in logs, traces, analytics or error messages.
- Support rotation and revocation.
- Separate credential access from general metadata access.

### Network safety
- Prevent SSRF: block loopback, link-local, private and cloud metadata ranges by default.
- Resolve DNS and validate destination IPs at connection time and during redirects.
- Restrict redirects and outbound protocols.
- Provide explicit admin allowlists for internal endpoints.
- Apply egress controls at worker/network layer, not only application code.

### Execution safety
- Deny by default.
- Validate input against tool schema.
- Apply timeout, payload, concurrency and rate limits.
- Use isolated workers.
- Treat tool output as untrusted data.
- Require approval for destructive or privileged actions.
- Bind approval to a canonical request hash.
- Avoid automatic retries for non-idempotent operations.

### Audit and privacy
- Append-only audit events for security-relevant changes.
- Redact secrets and configurable sensitive fields.
- Configurable execution payload retention.
- Do not collect more payload data than needed.
- Document backup, restore and deletion behavior.

## Risk tiers

- **Read:** retrieve or inspect data.
- **Write:** create/update data with reversible effects.
- **Destructive:** delete, revoke, terminate or irreversible change.
- **Privileged:** credential, identity, security policy or infrastructure control.

Risk tier is a default classification, not a substitute for per-operation review.

## Release checklist

- threat model reviewed;
- SSRF tests pass;
- tenant isolation tests pass;
- credential encryption/decryption tests pass;
- logs and errors checked for secret leakage;
- policy denial tested at API boundary;
- worker isolation documented and verified;
- dependency and container scans configured.
