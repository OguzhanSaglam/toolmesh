# Implementation Plan

## Architecture decisions

| # | Decision | Reason | Trade-off |
|---|---|---|---|
| 1 | npm workspaces monorepo, strict TypeScript, modular monolith plus one isolated worker process | Matches the blueprint and stays easy to operate | One repository-wide release cadence |
| 2 | Framework-free TypeScript web console served by the API, instead of Next.js/React | Maintainer convention, smaller supply chain, same-origin sessions, air-gap friendly | Fewer ready-made components |
| 3 | Fastify with Zod route schemas; OpenAPI is generated from those schemas | Published docs cannot drift from the implementation | None significant |
| 4 | PostgreSQL with Drizzle and versioned SQL migrations | Reviewable SQL, typed queries | Alembic is not used because the backend is not Python |
| 5 | API dispatches to the worker over authenticated HTTP; no Redis in v0.1 | Redis is optional for a local MVP and invocation is synchronous with a hard ceiling | Work in flight is lost if the API dies; a sweeper marks it failed. A queue is on the roadmap |
| 6 | Worker has no database access. Credentials are sent sealed and opened only in the worker | Narrow execution plane | API and worker share the encryption key |
| 7 | Rate and concurrency limits are counted in PostgreSQL under a per-agent advisory lock | Correct across API replicas without another service | Lower ceiling than Redis |
| 8 | Local password login plus LDAP/Active Directory | Self-hosted and works without internet | OIDC is on the roadmap |
| 9 | JSON Schema validation is interpreted, not compiled | Provider schemas are untrusted, so no code is generated from them | Slower than Ajv |

## Policy semantics

Access needs a matching grant, or an allow rule naming an agent or a tool pattern. Any matching deny wins.
Destructive and privileged tools always need human approval. A grant records the risk tier it was given at,
so raising a tool's tier invalidates older grants. Policy is evaluated again after approval.
Input validation is calculated before policy, but a policy denial is reported first so that a caller without
access learns nothing about the schema.

## Console design

The console borrows from railway signalling: calls are tracks, the policy gate is a signal, and a denied call ends at
a buffer stop. Colour is reserved for state, so primary actions are neutral. This replaces the suggested indigo tokens
in `docs/UX_AND_DESIGN_SYSTEM.md`. Tokens live in `apps/web/src/styles.css`.

## Milestones

M0 foundation, M1 identity and tenancy, M2 catalog and connections, M3 secure execution, M4 governance,
then the developer parts of M5 (keys, OpenAPI, examples, webhooks). Remaining work is tracked in `docs/ROADMAP.md`.

## Data model

Defined in `apps/api/src/schema.ts`. Every tenant-owned row carries an organization or workspace foreign key.
Environment is an enum column. Workspaces, agents and connections are archived or disabled, never hard-deleted,
because executions refer to them.

## Risks

- **SSRF and DNS rebinding:** addresses are checked at connect time and redirects are refused.
- **Malicious provider metadata:** schemas are size-limited, unsafe patterns dropped, tools imported disabled.
- **Secret leakage:** redaction runs in the worker by key name and by literal credential value.
- **Approval tampering:** approvals are bound to a canonical request hash.

## Acceptance criteria

The end-to-end list in `docs/ACCEPTANCE_CRITERIA.md`, automated in `tests/integration` and `tests/e2e`.
