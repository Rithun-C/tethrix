# infra/cicd

What GitHub Actions needs to plan and deploy `infra/app` (bolt B6, ADR-0008). Applied
only by the owner, on the laptop, never by the pipeline: a pipeline must not be able to
change its own permissions. How to set it up: `docs/runbooks/cicd-setup.md`.

| File | What it holds |
|---|---|
| `versions.tf`, `backend.tf`, `backend.hcl.example`, `providers.tf` | Same pattern as the other stacks; own state key `cicd/terraform.tfstate` |
| `variables.tf` | Repository, environment name and domain the roles are tied to |
| `locals.tf` | Names and ARNs of the app's resources, so every policy names exactly what it may touch |
| `oidc.tf` | GitHub as a trusted identity provider |
| `boundary.tf` | `productivity-app-workload-boundary`: the most the app's own roles may ever do |
| `read_policy.tf` | What `terraform plan` needs to read, plus denies on items, users and other state; used by both roles |
| `plan_role.tf` | `ci/productivity-app-ci-plan`: pull requests and `main`, read only |
| `deploy_role.tf` | `ci/productivity-app-ci-deploy`: environment `production` only; scoped writes and explicit denies |
| `outputs.tf` | Role and boundary ARNs. They contain the account ID: never paste them into docs |
| `tests/policies.tftest.hcl` | Offline checks of the policies (`make test-infra`) |

`make validate`, `make test-infra`, `make lint` and `make checkov` check the code
without touching AWS. `make ci-role-checks` (owner, AWS) asks IAM's policy simulator
what the applied roles may and may not do.
