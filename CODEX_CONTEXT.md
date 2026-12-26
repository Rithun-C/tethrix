# Codex project context

Read `AGENTS.md` first. It contains the owner's instructions, decisions, approval gates,
and project history. This file is a navigation guide, not a replacement for them. Check
the actual code and the latest records before relying on a detail that may have changed.

## Purpose and working style

Tethrix is a personal productivity app built to learn AWS, security, Terraform, the AWS
CLI, and containers. Explain why a choice works in plain language. Add unfamiliar terms
to `docs/glossary.md` and use simple Mermaid diagrams for new concepts. When a practical
exercise is unavailable or too costly, explain the theory instead. Keep documentation
plain and straightforward.

Work proceeds through owner-approved phases and short bolts. The owner approves each
bolt's design before implementation and approves the next bolt before it starts. Changes
go through branches and pull requests. Do not present unperformed deployment, tests, or
owner learning tasks as complete.

## Current position

As recorded on 2026-12-07, B6 (CI/CD) is closed. The owner authorised B7 (Habits) design
work on 2026-12-11 and approved all seven design recommendations. B7 backend PR #54 is
merged as `3aae5be`; UI implementation
is on `codex/b7-frontend`; see `docs/bolts/B7-habits.md` and ADR-0009. B7-01 to B7-03
are In progress. Backend `make check` passed (316 backend tests); frontend checks now
pass 96 tests. Local desktop/phone/keyboard review passed. Production deployment,
owner UI review and closing remain pending. F-033 expires 2026-12-22.
A dependency pass was due from 2026-12-08.
The fast-way rollback drill, theory answers, journal entries B1 to B6, and Cost Log
balances were carried over as owner tasks. Confirm current status in `AGENTS.md`,
`CLAUDE.md`, the bolt documents, and Git history; do not assume a dated note is live.
The README's statement that nothing is deployed is stale compared with those records.

## Application map

- `app/backend/src/api/main.py` assembles FastAPI; `routes/` contains endpoints,
  `auth.py` verifies access tokens and profiles, `todos.py` handles todo persistence,
  and `db.py` defines database access. Backend tests are in `app/backend/tests/`.
- `app/frontend/src/App.tsx` defines the React routes. Pages live in `pages/`, reusable
  Satrix UI components in `ui/`, API calls in `api/`, and sign-in code in `auth/`.
  Brand decisions and tokens are in `docs/brand.md` and `src/styles.css`.
- `compose.yaml` runs the frontend, backend, DynamoDB Local and a local OIDC server.
  Local sign-in settings must never work in Lambda; see `config.py` and
  `make guard-local-auth`.
- `infra/bootstrap/` manages account guardrails and state; `infra/app/` manages the
  app; `infra/cicd/` manages CI roles separately; `infra/modules/` holds reusable
  modules; `infra/labs/` holds isolated labs. The owner alone runs AWS-backed Terraform
  plan, apply and destroy. Codex performs static checks without AWS credentials.
- `.github/workflows/` contains static checks, pull-request planning, deployment and
  OIDC checks. Production deployment uses an owner approval and a fresh plan comparison;
  read `docs/adr/0008-cicd-github-oidc.md` and `docs/runbooks/deploy-pipeline.md`.

## Architecture and security boundaries

API Gateway HTTP API sends requests to FastAPI in an arm64 Lambda container. The image
also serves the React build. Cognito provides sign-in; API Gateway and FastAPI both
verify tokens. The backend gets the user identity from the verified token and checks a
profile. Only the administrator creates accounts. The custom domain is managed in the
app stack. CloudFront is not available to this account under the recorded Free plan
conditions; ADR-0007 supersedes ADR-0002 for the front door.

DynamoDB uses one table and user-scoped partition keys (`USER#<userId>`). Todo list
queries use GSI1; pagination reconstructs the partition from the authenticated user.
Preserve this boundary and test cross-user access, including cursors, when changing data
access. The approved design for later features is in
`docs/inception/08-dynamodb-table-design.md`; it is not proof those features exist.
Watch for stored XSS, personal data in logs, and deployed local-auth bypasses. Journal
and Pages were removed from the project on 2026-12-26 (tracker sheet Maybe); ignore them
in the Inception documents.

## Cost and operational limits

AWS Free plan only, in `us-east-1`; preserve the 50 USD reserve and follow the cost
model. No NAT Gateway, Organizations or Control Tower. Hourly services are approved,
cost-estimated, isolated, same-day labs only, if available on the Free plan. All
infrastructure is Terraform-managed; every log group has retention. Never script Cost
Explorer calls. Do not put secrets, tokens, account IDs or the owner's email in this
public repository or in prompts. See `AGENTS.md` for the full restrictions and exceptions.

## Checks and references

- `make help` lists commands; `make up` and `make down` control local Compose.
- `make check` runs the project's full CI checks, including Terraform formatting,
  validation and offline policy tests, security scanners, application lint/tests,
  dependency audits and image checks. These use Docker and pinned tools; see
  `tools/versions.env` and `docs/runbooks/repo-and-ci.md`.
- Targeted checks include `make test-backend`, `make test-frontend`, `make validate`,
  `make test-infra`, `make lint`, and `make scan`. Choose checks appropriate to the
  change and report anything not run.
- Python uses uv and `app/backend/uv.lock`; the frontend uses npm and its lockfile.
  Verify dependency identity, pin versions and follow the 14-day release cooldown in
  `docs/dependency-policy.md`; review dated security exceptions before using them.
- `docs/project-plan.md`, `docs/bolts/`, `docs/adr/`, `docs/threat-model/`,
  `docs/security/findings-log.md`, `docs/runbooks/`, and
  `tracker/project-tracker.xlsx` hold the plan, decisions, risks and progress. Follow
  the complete bolt definition of done in `AGENTS.md`.
