# Acceptance Criteria

## End-to-end MVP acceptance

A fresh developer machine can:
1. clone the repository;
2. copy `.env.example` to `.env`;
3. run the documented Docker Compose command;
4. open the web application and sign in to a seeded local account;
5. browse the catalog and inspect a tool schema;
6. create and test a mock or supported provider connection;
7. import/discover tools;
8. create an agent and grant one tool;
9. invoke that tool using the gateway API;
10. inspect the execution and audit event in the UI;
11. attempt a forbidden invocation and receive a server-side policy denial.

## UX acceptance

- All required routes exist and are linked.
- No dead buttons or fake success messages.
- Every form has validation and error handling.
- Loading, empty, error and success states exist.
- Mobile navigation works.
- Keyboard focus is visible.
- Tables are usable on narrow screens.

## Security acceptance

- Secrets are not returned by read endpoints.
- API keys are shown once and stored hashed.
- Cross-workspace access tests fail safely.
- No grant means deny.
- Denied calls are audited.
- SSRF protections have unit/integration tests.
- Sensitive values are redacted from logs and execution views.

## Engineering acceptance

- Typecheck, lint, unit and integration tests pass in CI.
- Database migrations run from an empty database.
- Seed script is repeatable.
- OpenAPI docs match implemented endpoints.
- `.env.example` contains no real credentials.
- Setup and troubleshooting documentation is accurate.
