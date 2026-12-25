# Threat model review, v0.1

| Threat | Control | Test |
|---|---|---|
| Stolen or over-scoped key | One agent per key, expiry, revocation, peppered hash, explicit grants | `gateway.test.ts` |
| Cross-tenant access | Every lookup checks the workspace and returns 404 | `gateway.test.ts` |
| SSRF and DNS rebinding | IP check at connect time, no redirects, metadata ranges always blocked | `security.test.ts`, `gateway.test.ts` |
| Credential theft by changing the endpoint | Changing an address deletes the stored credential | `gateway.test.ts` |
| Secrets in responses or logs | Redaction by field name, pattern and literal value | both |
| Approval tampering | Request hash, one decision, second policy check | `gateway.test.ts` |
| Rate limit races | Per-agent database lock | `gateway.test.ts` |
| CSRF | Strict same-site cookie and a required custom header | `gateway.test.ts` |
| LDAP filter injection | Escaped input and exactly one match required | `ldap.test.ts` |
| Malicious tool schemas | Size and depth limits, unsafe patterns removed, no code generation | `security.test.ts` |

## Known limits

- An admin who creates a request can also approve it. Both actions are recorded.
- The worker holds the encryption key, so a compromised worker can read credentials sent to it.
- Redaction depends on field names and known formats. Add workspace-specific names for personal data.
- Audit events are append-only in the application, but a database administrator can change them.
- This review was done by the implementer. Get an independent security review before production use.
