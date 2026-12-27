# Threat model

- Status: v1 Approved 2026-11-15
- Date: 2026-11-15
- Task: I-09. Updated in every bolt (Definition of Done).
- Based on: `docs/inception/10-architecture-diagrams.md` (trust boundaries TB1 to TB4)

## 1. What a threat model is

A threat model answers four questions, before anything is built:

```mermaid
flowchart LR
  q1["1 What are we building?<br/>(diagrams, data)"] --> q2["2 What can go wrong?<br/>(STRIDE, per component)"]
  q2 --> q3["3 What do we do about it?<br/>(mitigate, accept, avoid)"]
  q3 --> q4["4 Did we do a good job?<br/>(tests, scans, review)"]
  q4 -. "every bolt" .-> q1
```

STRIDE is a checklist for question 2. For each part of the system, ask whether an attacker
could:

```mermaid
flowchart TB
  A([Attacker]) --> S["<b>S</b>poofing<br/>pretend to be someone else"]
  A --> T["<b>T</b>ampering<br/>change data or code"]
  A --> R["<b>R</b>epudiation<br/>do something with no record"]
  A --> I["<b>I</b>nformation disclosure<br/>read what they should not"]
  A --> D["<b>D</b>enial of service<br/>break it, or burn the credits"]
  A --> E["<b>E</b>levation of privilege<br/>gain more power"]
```

Each STRIDE letter breaks one security property: S breaks authentication, T integrity,
R accountability, I confidentiality, D availability, E authorization.

For each threat we choose one response:

| Response | Meaning | Example here |
|---|---|---|
| Mitigate | Add a control that blocks or limits it | Token checks, input validation |
| Accept | Live with it, with a written reason | A signed-out token works until it expires (max 60 min) |
| Avoid | Remove the feature that causes it | No public sign-up, no sharing |
| Transfer | Let someone else carry it | AWS runs the data centres (shared responsibility) |

## 2. What we are protecting (assets)

| Asset | Why it matters | Worst case |
|---|---|---|
| Journal entries | Sensitive personal thoughts | Read by someone else |
| Pages, todos, habits | Personal data | Read or changed by someone else |
| User accounts and tokens | Access to everything a user owns | Account takeover |
| AWS account (admin, deploy role) | Controls all infrastructure and data | Data deleted or exposed; credits burned |
| Credits (200 USD) | The account closes at zero | Project ends early |
| Terraform state | Records every resource; may hold sensitive values | Infrastructure lost or exposed |

## 3. Where the threats sit

The main threats placed on the trust boundary diagram from I-10. Each arrow crossing a
boundary is a place an attacker can push on.

```mermaid
flowchart LR
  subgraph internet [Untrusted: the internet]
    user([Browser])
    attacker([Attacker])
  end

  subgraph aws [AWS account]
    cf[CloudFront]
    lambda[Lambda FastAPI]
    ddb[(DynamoDB)]
    cognito[Cognito]
    logs[(CloudWatch logs)]
  end

  gh[GitHub Actions]

  user -- "TB1<br/>T-001 forged token<br/>T-006 XSS content<br/>T-007 bad input<br/>T-021 flood" --> cf
  attacker -. "TB2<br/>T-002 skip CloudFront" .-> lambda
  cf --> lambda
  lambda -- "TB3<br/>T-013 IDOR<br/>T-024 role too wide" --> ddb
  lambda -- "T-014 journal in logs" --> logs
  user -- "TB4<br/>T-003 stolen password" --> cognito
  gh -- "T-005, T-025<br/>deploy role misuse<br/>T-008 bad dependency" --> aws
```

## 4. Threats

Risk = how likely x how bad, before the mitigation: High, Medium or Low.
Status: Planned (mitigation designed, not built yet), Done, Accepted.

### Spoofing

| ID | Where | Threat | Risk | Mitigation | Verified by | Bolt | Status |
|---|---|---|---|---|---|---|---|
| T-001 | API (TB1) | Forged, expired or another app's JWT accepted | High | Full JWT checks in FastAPI (`api/auth.py`): `Authorization: Bearer` only, RS256 only (checked before any key lookup), key from the issuer's JWKS, issuer, expiry (30 s leeway), `token_use = access`, `client_id`, `sub` format; API Gateway JWT authorizer as a second lock (B4 PR 3) | `tests/test_auth.py`: forged, expired, wrong issuer, wrong client, `alg: none`, HS256 with the public key, ID token, missing claims, odd `sub` | B4 | Done (FastAPI checks plus the API Gateway authorizer, deployed 2026-11-20) |
| T-002 | Lambda (TB2) | Attacker calls Lambda directly, skipping the front door | Medium | No function URL; the only resource policy lets our API Gateway invoke the function (ADR-0007, SR-62) | Terraform review; `make smoke` reaches the app only through API Gateway | B3 | Done |
| T-003 | Sign-in (TB4) | Stolen or guessed password | High | Cognito Lite: MFA required with an authenticator app (no SMS); 14-character passwords; no self sign-up; `prevent_user_existence_errors`; Cognito lockout (`infra/app/auth.tf`) | checkov; first sign-in after deploy | B4 | Done (deployed 2026-11-20; authenticator app required at first sign-in) |
| T-004 | Local auth | Local-dev token mode active in AWS | High | Three guards: the app refuses to start in Lambda with `AUTH_MODE=local` or any `LOCAL_OIDC_*`; `make guard-local-auth` (in `make lint` and CI) fails if Terraform sets them; in Cognito mode the issuer is built from the pool ID, so it is always a Cognito address | `tests/test_config.py` | B4 | Done |
| T-005 | CI/CD | Another repo or branch assumes the deploy role | High | OIDC trust with exact `sub` values: the deploy role only for `repo:Rithun-C@141650774/tethrix@1458684613:environment:production` (immutable subject: numeric account and repo IDs, so a re-registered name cannot match), and the environment accepts only `main` and needs the owner's approval; audience pinned; no wildcards (`infra/cicd/`, ADR-0008) | `make test-infra` (trust asserts); negative tests in `docs/runbooks/cicd-setup.md`; Access Analyzer | B6 | Done (B6: exact immutable subjects applied; `oidc-checks` 2026-12-07 on `main` and `test/oidc` behaved as expected) |

### Tampering

| ID | Where | Threat | Risk | Mitigation | Verified by | Bolt | Status |
|---|---|---|---|---|---|---|---|
| T-006 | Pages | Stored XSS: saved content runs script in the browser | High | Server checks content matches the editor schema; no raw HTML rendering; strict CSP; safe link handling (US-42) | XSS payload test list | B8 | Not applicable since 2026-12-26 (no rich text). CSP and the no-raw-HTML rule stay; HTML-looking todo, habit and dashboard text is tested as plain text |
| T-007 | API input | Oversized or malformed input | Medium | Validation on every field; body size limit; 400 errors. B5: todo models refuse unknown fields (`extra="forbid"`), strict types, trimmed one-line titles, real dates 2000 to 2100, IDs checked as ULIDs before any key is built | `tests/test_todos_validation.py` (64 cases), `tests/test_limits.py` | B5 onward | In progress (todos and habits have strict backend validation and tests; journal/pages follow) |
| T-008 | Supply chain | Malicious or vulnerable dependency or base image | High | Exact pins and lockfiles; image digests; pip-audit, npm audit, Trivy in CI; check every new package is the real one | CI gates | B1, B6 | Done (B1: pins, digests, Trivy. B2: pip-audit, npm audit, install scripts off, cooldowns. B6: Trivy again on the exact image before push in CI; new actions pinned by SHA; actions allow-list) |
| T-009 | Terraform state | State changed or deleted | Medium | Private, versioned, encrypted bucket; HTTPS only; locking; `prevent_destroy` | Done in G-06 | G-06 | Done |
| T-010 | Pages, journal | Two tabs silently overwrite each other | Low | Optimistic concurrency, 409 on conflict (I-03) | Unit test | B8 | Not applicable since 2026-12-26 (no pages or journal). Todos and habits use version checks |

### Repudiation

| ID | Where | Threat | Risk | Mitigation | Verified by | Bolt | Status |
|---|---|---|---|---|---|---|---|
| T-011 | AWS account | Changes to infrastructure with no record | Medium | CloudTrail, all regions, log file validation | Done in G-09; `validate-logs` passed | G-09 | Done |
| T-012 | App | API actions with no record | Low | Structured logs per request: request ID, user `sub`, endpoint, status. Never content. Log retention set | Log review | B3 onward | Planned |

### Information disclosure

| ID | Where | Threat | Risk | Mitigation | Verified by | Bolt | Status |
|---|---|---|---|---|---|---|---|
| T-013 | API, DynamoDB (TB3) | IDOR: user A reads user B's data | High | Every key built from the token's `sub` (`CurrentUser`); one partition per user; 404 for others' items (I-08); `sub` format checked so it cannot change a key | Two-user harness (`alice`, `bob` fixtures); `tests/test_idor.py` fails if a route with an ID has no two-user test | B4 onward | In progress (todos verified; B7 habit edit/check-in/undo, lists and reused cursors have two-user tests; B7 deployment pending) |
| T-014 | Logs, errors | Journal text appears in logs, traces or error messages | High | Never log request or response bodies; redaction; generic errors (US-33) | Test that greps logs for a marker string | B8 | Not applicable to journals since 2026-12-26. The rule that bodies are never logged stays for all data |
| T-015 | Browser | Tokens stolen through an XSS bug | Medium | Access token in memory only; `localStorage` holds the refresh token (90 days, revoked by sign-out and `make user-disable`) without the access or ID token (`SessionUserStore`), and the last page from a fixed list (`lastPage.ts`); CSP; XSS defences (T-006) | `sessionUserStore.test.ts`, `settings.test.ts`, `service.test.ts` | B4 | Done for B4. The 90-day session (2026-12-27) makes a stolen refresh token worth more; accepted by the owner (ADR-0003 update) |
| T-016 | Repo | Secret, key or account ID committed to the public repo | High | gitleaks in pre-commit and CI; no secrets in code; Parameter Store for any secret | CI gate | B1 | Done |
| T-017 | API errors | Stack traces or internals shown to users | Medium | One error handler; 500 responses carry no details | Unit test | B3 | Planned |
| T-018 | Data at rest | Stored data read from disks or backups | Low | DynamoDB and S3 encrypted by default; journal encryption ADR | Settings in Terraform | B8 | Encrypted by default (DynamoDB). Journal ADR not needed since 2026-12-26 |
| T-019 | Export | Export contains another user's data, or its file leaks | Medium | Export built only from the caller's partition; short-lived link if S3 is used | Two-user test | B9 | Planned |
| T-020 | Browser | Clickjacking or content-type tricks | Low | Security headers: CSP `frame-ancestors 'none'`, `X-Content-Type-Options`, HSTS, `Referrer-Policy` | Header check | B3 | Done |

### Denial of service (including "denial of wallet")

On the Free plan, an attack that makes us spend credits is as damaging as one that takes
the app down.

| ID | Where | Threat | Risk | Mitigation | Verified by | Bolt | Status |
|---|---|---|---|---|---|---|---|
| T-021 | API | Request flood burns credits | Medium | API Gateway throttling (10 a second, bursts of 20) refuses a flood with 429 before Lambda runs (ADR-0007); since B4 the JWT authorizer refuses tokenless `/api/*` calls before Lambda runs; DynamoDB provisioned capacity caps cost; Lambda concurrency limit; budgets alert | Load test in B11-08 | B3, B11 | Partly done (throttling in B3; load test in B11) |
| T-022 | API | Expensive requests: huge bodies, unbounded lists | Medium | Size limits; pagination (max 50); 10-second Lambda timeout. B5: todo lists are one Query of at most 50 items, never a Scan. B7: ten evaluated habits per page; shared history budget of 25 queries, 10,000 check-ins and five seconds; bounded SDK timeouts, no retries; incomplete history returns 503 | `tests/test_todos.py`, `tests/test_limits.py`, `tests/test_habits.py` (pagination and budget exhaustion) | B5 onward | In progress (todos done; habits tested locally, deployment pending) |
| T-023 | AWS account | Forgotten lab resources | Medium | Session sweep, emergency runbook, budgets | Done in G-07, G-12, G-13 | Week 0 | Done |

### Elevation of privilege

| ID | Where | Threat | Risk | Mitigation | Verified by | Bolt | Status |
|---|---|---|---|---|---|---|---|
| T-024 | Lambda role (TB3) | Code bug used to do more than the app needs | Medium | Lambda role allows only the needed DynamoDB actions on our table ARN; no `*` | Access Analyzer `validate-policy` | B3 | Done |
| T-025 | CI/CD | Deploy role does more than deploy | High | Separate plan role (read only, no lock, no items) and deploy role; actions scoped to the app's resources by name; no item access, no user accounts, no deleting the table, repository, pool, zone or certificate; explicit denies repeat these (`infra/cicd/`, ADR-0008) | `make test-infra`; `aws iam simulate-principal-policy` in the setup runbook | B6 | Done (B6: split roles, scoped managed policies, boundary, denies; `make ci-role-checks` 40 cases passed; first pipeline deploy applied with the deploy role and nothing more) |
| T-026 | Admin user | Admin login stolen | High | MFA, no access keys, `aws login` temporary credentials (ADR-0005) | Prowler | G-04 | Done |
| T-027 | Sessions | A signed-out user's access token still works | Low | Lifetime 60 minutes; account deletion is enforced by the profile check | Unit test | B4 | Accepted (max 60 minutes); profile check built in B4 (`tests/test_auth.py`) |
| T-028 | CI/CD | A pull request from a fork runs malicious code in our CI | Medium | `pull_request` trigger only (never `pull_request_target`); read-only token; no secrets in CI; approval required before an outside contributor's workflow runs; actions pinned by SHA | Workflow review; GitHub settings (runbook `repo-and-ci.md`) | B1 | Done |
| T-029 | Local dev | Local dev services reachable from the network; DynamoDB Local has no sign-in | Low | Every Compose port bound to `127.0.0.1`; seed data is made up; real data never local | Review of `compose.yaml` | B2 | Done |
| T-030 | Images | A secret or private file is baked into an image layer | Medium | Allow-list `.dockerignore`; no secrets as build arguments; Trivy secret scan of the built image in CI | CI gate (`make image-scan`) | B2 | Done |
| T-031 | Containers | A compromised container has more power than the app needs | Low | Non-root user, read-only file system, all capabilities dropped, `no-new-privileges`, final image without build tools | hadolint, checkov; review | B2 | Done |
| T-032 | DNS | Subdomain takeover: the Route 53 zone is deleted while the NS records for `tethrix` still exist at `satrix.in`, and someone else claims the name | Medium | Destroy order in the runbook ("Removing the domain": NS records at GoDaddy off first, wait an hour); CAA record allows only Amazon to issue certificates; `make smoke` checks the delegation | Runbook `deploy-manual.md`, "Undo" | B3 | Done (domain live 2026-11-21; CAA in place; removal order in the runbook, "Removing the domain") |
| T-033 | API | The API is public with no sign-in until B4 | Low | Only health and the byte-count echo exist; no data; body limit, 10 s timeout, account concurrency limit, budgets | `make smoke`; route list test | B3 | Done (protected by default; `make smoke` gets 401 for unknown and protected API paths) |
| T-034 | Images | A wrong or vulnerable image reaches Lambda | Medium | Trivy scan of the exact image before push; immutable tags tied to commit IDs; push refused with uncommitted changes; ECR scan on push | `make push-backend` | B3 | Done |
| T-036 | Transport | While the app is on the default `execute-api` address, TLS settings are AWS's defaults, not our TLS 1.2 policy | Low | Temporary (ADR-0006 update, ADR-0007): ends when the custom domain with `TLS_1_2` is switched on and the default address is turned off. Browsers negotiate TLS 1.3; HSTS keeps them on HTTPS | `make smoke` runs the TLS 1.1 check once the domain is on | B3 | Done (2026-11-21: `make smoke` shows TLS 1.1 refused on `tethrix.satrix.in`) |
| T-035 | Frontend files | The React files are changed or other files are read | Medium | No bucket any more (ADR-0007): the files are inside the immutable, scanned backend image in ECR. Only the admin can push images | Image scan on push; tags immutable | B3 | Done |
| T-037 | Static files | Path traversal through static file serving (`/assets/../../etc/passwd`) reads files from the container | Medium | Starlette `StaticFiles` refuses paths outside its folder; read-only file system in Lambda; no secrets in the image (T-030) | `tests/test_static.py` (three encodings); `make smoke` | B3 | Done |
| T-038 | Transport | The default `execute-api` address bypasses the custom domain and its TLS policy | Low | `disable_execute_api_endpoint` follows `use_custom_domain` and `disable_default_endpoint`; turned off in a second apply once the domain works | `make smoke` checks the default address is off once the domain is on | B3 | Done (2026-11-21: `make smoke` shows the default execute-api address switched off) |
| T-039 | Sign-in | Open redirect through the sign-in flow sends users to a look-alike site | Medium | Exact callback URLs in the Cognito app client; after sign-in the app returns only to its own paths | Terraform review; frontend test | B4 | Done (exact callback URLs; `make smoke` confirms Cognito refuses a foreign one; app follows only its own paths) |
| T-040 | Sign-in | Phishing: the sign-in page is on `amazoncognito.com`, not our domain, so the address alone proves little | Low | Few, known users; TOTP MFA means a stolen password alone is not enough. A custom sign-in domain needs CloudFront (ADR-0007) | None | B4 | Accepted |
| T-041 | Local auth | The local OIDC server image is tampered with | Low | Pinned by digest; used only on the laptop; the app refuses it in Lambda (T-004) | Digest in `compose.yaml` | B4 | Done |
| T-042 | API | Junk tokens with random key IDs make the app flood the issuer with key requests | Low | At most one key refetch per 5 minutes; old keys kept if a fetch fails | `tests/test_auth.py` | B4 | Done |
| T-043 | API, DynamoDB | A crafted "load more" cursor makes a list query start in another user's partition | Medium | The cursor holds only sort-key parts; the partition is always rebuilt from the token; a cursor outside the view's range or for another view is a 400 | `tests/test_todos_validation.py`, `tests/test_idor.py`, `tests/test_habits.py` (strict habit cursor fields, archive view and cross-user reuse) | B5, B7 | Done for todos; B7 tests pass locally, deployment pending |
| T-044 | CI/CD | Code in a pull request runs with the plan role's credentials (a changed Terraform file or provider can run code during `plan`) | Medium | Only the owner can push branches; forks and Dependabot get no OIDC token and the workflow skips them; the plan role reads settings and the app's state only, never items, takes no lock and writes nothing | `make test-infra`; negative tests in the setup runbook; `oidc-checks` workflow | B6 | Done (B6: `plan.yml` runs only for branches of this repo; the plan role read the state with no lock and no item access on #49) |
| T-045 | CI/CD | The account ID or state values leak through public workflow logs, comments or artifacts | Medium | The account ID reaches CI only as the secret `AWS_ACCOUNT_ID`, which GitHub masks in logs; plans are never posted as comments or uploaded as files; the job summary lists only resource addresses and actions | Search of the first deploy log for the account ID | B6 | Done (B6: logs of `plan.yml`, the first deploy and both `oidc-checks` runs checked: no 12-digit number, ARNs show `***`; no plan comments or artifacts) |
| T-046 | CI/CD | The pipeline raises its own permissions (changes its role, removes a boundary, creates an admin role) | High | CI roles and their policies live in `infra/cicd/`, a stack only the owner applies; the deploy role may create or change app roles only with the permissions boundary; explicit denies on every IAM action for `/ci/` roles and policies, the boundary and the OIDC provider, and on removing any boundary | `make test-infra`; simulations in the setup runbook | B6 | Done (B6: `infra/cicd` applied by the owner only; boundary on the Lambda role; explicit denies checked by the simulator) |
| T-047 | Habits, DynamoDB | A check-in races an archive or schedule edit, or a stale edit overwrites a newer one | Medium | Conditional version checks on edits; a transaction checks the parent version and active state together with the check-in write; deterministic check-in key, duplicate writes preserve the original timestamp (ADR-0009) | `tests/test_habits.py`: forced archive/schedule races, stale edits, concurrent and repeated check-ins, throttled transactions | B7 | In progress (code and local tests passed; owner review and deployment pending) |

## 5. Summary

| | High | Medium | Low | Total |
|---|---|---|---|---|
| Threats | 12 | 22 | 13 | 47 |
| Already done (Week 0) | | | | 4 |
| Done in B1 (T-008 in part, T-016, T-028) | | | | 3 |
| Done in B2 (T-029, T-030, T-031) | | | | 3 |
| Done in B3 after the deploy (T-002, T-020, T-024, T-034, T-035, T-037; T-021 in part) | | | | 6 |
| Done with the domain switch (T-032, T-036, T-038) | | | | 3 |
| Done in B4 (T-001, T-003, T-004, T-015, T-033, T-039, T-041, T-042) | | | | 8 |
| Done in B6 (T-005, T-025, T-044, T-045, T-046) | | | | 5 |
| Accepted with reason | | | | 2 |

The High risks that need the most care: IDOR (T-013), JWT checks (T-001), supply chain (T-008) and the CI deploy role (T-005, T-025).

## Review log

| Date | Bolt | What changed |
|---|---|---|
| 2026-12-27 | Calendar | One new read-only route, `GET /calendar`: protected by default, user only from the token (T-013, two-user test), the month is the only input and must match a strict pattern, at most 200 open and 200 finished todos and 20 habits under the B7 read budget (T-022), storage errors not logged. Check-ins now accept the last seven days; ownership, eligibility and the transaction are unchanged (T-047). The screens show user text only as text (tests with HTML-looking names), and the page address kept on the device is still from a fixed list. No new threat, permission or package |
| 2026-12-27 | Sign in once every 90 days | Refresh token 90 days and in `localStorage`, idle sign-out removed, sessions end only on a refusal or a sign-out. T-015 rewritten; the longer exposure is accepted by the owner. Password and authenticator code unchanged (T-003). Script and style files are sent compressed; API answers never are (BREACH) |
| 2026-12-26 | B9, dashboard | Journal and Pages removed from the project, so T-006, T-010, T-014 and T-018 no longer apply as written; the general rules behind them stay. One new read-only route, `GET /dashboard`: protected by default, no parameters, user only from the token (T-013, two-user test), at most 50 todos and 20 habits under the B7 read budget (T-022), storage errors not logged. No new threat, permission or package |
| 2026-12-11 | B7, pull request 2 | Habit names render as text (HTML-looking payload test); no raw HTML or editor added, so T-006 rich-text work stays B8. Versioned edit snapshots, ignored late responses after session/view changes and profile-zone rollover tested in the UI. Local create/check/undo/schedule/archive/restore and 390px/keyboard history review passed. Production checks and T-047 closure remain pending |
| 2026-12-11 | B7, pull request 1 | T-047 added for check-in/edit races. T-013, T-022 and T-043 extended for habits, bounded full-history reads and cursors. Five protected routes, safe storage errors and exact table permissions tested locally; `make check` passed (316 backend, 76 frontend tests). No UI or AWS deployment yet. Rich-text XSS and journal handling remain B8 work; local-auth guards still pass |
| 2026-12-07 | B6, pull request 3 | After the first pipeline deploy and the `oidc-checks` runs: T-005, T-025, T-044, T-045, T-046 Done. T-008 gains the B6 controls. The immutable subject (F-032) also removes the renamed-account case from T-005 |
| 2026-12-06 | B6, pull request 2 | Workflows written: `plan.yml` (owner's pull requests), `deploy.yml` (plan, approval, build, apply, smoke), `oidc-checks.yml` (trust negative tests). T-044 and T-045 in progress; T-005 closes after the `oidc-checks` runs |
| 2026-12-06 | B6, pull request 1 | T-044 to T-046 added (pull request code with plan credentials, leaks through public logs, pipeline raising its own permissions). The summary counts now include T-043 from B5 as well. T-005, T-025 and T-046 controls written in `infra/cicd/` and checked offline by `make test-infra`; they move to Done after the owner's apply and the negative tests |
| 2026-11-15 | Inception | v1: 27 threats from the I-10 diagrams |
| 2026-11-15 | B1 | T-028 added (fork pull request runs code in CI). T-008 and T-016 controls written; they move to Done when B1 closes |
| 2026-11-15 | B1 closed | T-016 and T-028 Done, verified on GitHub (ruleset, push protection, fork approval, failing pull request blocked). T-008 done for what exists; package audits follow in B2 |
| 2026-11-15 | B2, pull request 1 | T-029, T-030 and T-031 added and mitigated (local ports, secrets in images, container rights). T-008: pip-audit now runs in CI; npm audit follows with the frontend |
| 2026-11-15 | B2, pull request 2 | T-008: npm audit now runs in CI and npm install scripts are off, so every planned control is in place. No new threats from the frontend skeleton: it has no user input and no stored data yet |
| 2026-11-15 | B2, pull request 3 | Reviewed for the kind lab: no new threats. The cluster exists only on the laptop for the length of the lab, holds made-up data and is reached only through a port-forward on localhost. The lab practises the T-031 controls in Kubernetes form (Pod Security "restricted", network policies). Manifests are now scanned by checkov |
| 2026-11-20 | B3, pull requests 1 and 2 | T-032 to T-035 added (subdomain takeover, public API before sign-in, image supply, frontend bucket). The custom domain (ADR-0006) removes the old-TLS gap that the design had expected. T-002, T-020, T-021, T-024 controls written in Terraform; they move to Done when `make smoke` passes after the deploy |
| 2026-11-21 | Domain switch deployed | App on `tethrix.satrix.in`, default address off, both smoke runs passed, sign-in works. T-032, T-036, T-038 Done |
| 2026-11-21 | Domain switch (written) | `use_custom_domain` on, default address off in a second apply. T-032, T-036, T-038 in progress; Done after the owner's deploy |
| 2026-11-20 | B4 closed | Deployed: smoke passed, owner signed in with password and authenticator app. T-001, T-003, T-015 (for B4), T-033, T-039 Done. T-013 stays in progress (rule enforced from B5) |
| 2026-11-20 | B4, pull request 3 | Cognito pool, client, JWT authorizer and routes written in Terraform; Lambda gets `dynamodb:GetItem` on the table only. T-003 and T-039 controls written; T-001's second lock (authorizer) written. All close after the deploy |
| 2026-11-20 | B4, pull request 2 | Frontend sign-in built. T-015 controls in place (memory and `sessionStorage` only, idle sign-out); T-039 app side done (only our own paths after sign-in) |
| 2026-11-20 | B4, pull request 1 | Token checks, protected-by-default routes, profile check and two-user harness built. T-004, T-041, T-042 Done; T-001 and T-013 in progress; T-039 to T-042 added |
| 2026-11-20 | B3 closed | Deployed on API Gateway, `make smoke` 17 passed. T-002, T-020, T-024, T-034, T-035, T-037 Done; T-021 done for B3 (throttling), load test in B11. T-033 closes with sign-in in B4. T-032 and T-038 wait for the custom domain |
| 2026-11-20 | B3, API Gateway (ADR-0007) | CloudFront is not enabled for this account, so API Gateway is the front door and FastAPI serves the React files. T-002 (no function URL), T-021 (throttling), T-035 (no bucket), T-036 (default execute-api address) rewritten; T-037 (path traversal) and T-038 (default address bypass) added |
| 2026-11-20 | B3, default-domain fallback | The parent domain is on hold, so B3 deploys on the `*.cloudfront.net` address first. T-036 added and accepted until the domain is switched on. T-032 applies only once the domain is on |
