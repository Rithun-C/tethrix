#!/usr/bin/env bash
# Terraform for infra/app in GitHub Actions (B6-03, B6-04, ADR-0008).
#
#   scripts/ci-terraform.sh init
#       Connects to the state in S3. The bucket name is built from AWS_ACCOUNT_ID, a
#       GitHub secret, so it is never written in the repo; GitHub shows it as *** in logs.
#
#   scripts/ci-terraform.sh plan IMAGE_TAG [--lock] [--expect FINGERPRINT]
#       Plans with the given image (a 40-character commit ID) and saves infra/app/tfplan.
#       Writes a summary to the job summary page: only resource addresses and actions,
#       never values (T-045). Writes "fingerprint=<hash>" to $GITHUB_OUTPUT.
#       --lock     take the state lock (the deploy role can; the plan role cannot, so
#                  plans for pull requests and the first plan on main run without it)
#       --expect   stop with an error if this plan's fingerprint differs from the one
#                  the owner approved (B6 decision 4)
#
# The plan file and its JSON contain state values. They stay on the runner, which
# GitHub deletes after the job, and are never uploaded or posted.

set -euo pipefail

: "${AWS_ACCOUNT_ID:?AWS_ACCOUNT_ID is not set (GitHub secret)}"
tf=(terraform -chdir=infra/app)

# Resource types that hold data or identity. Replacing or destroying one is never a
# routine deploy, and the deploy role is not allowed to (ADR-0008).
protected='^(aws_dynamodb_table|aws_ecr_repository|aws_cognito_user_pool|aws_route53_zone|aws_acm_certificate)$'

cmd="${1:-}"
shift || true

case "$cmd" in
init)
  "${tf[@]}" init -input=false -no-color \
    -backend-config="bucket=productivity-app-tfstate-${AWS_ACCOUNT_ID}" \
    -backend-config="key=app/terraform.tfstate" \
    -backend-config="region=us-east-1" \
    -backend-config="encrypt=true" \
    -backend-config="use_lockfile=true" >/dev/null
  echo "Terraform connected to the app's state."
  ;;

plan)
  tag="${1:?usage: plan IMAGE_TAG [--lock] [--expect FINGERPRINT]}"
  shift
  [[ "$tag" =~ ^[0-9a-f]{40}$ ]] || { echo "::error::The image tag must be a 40-character commit ID."; exit 1; }
  lock=false
  expect=""
  while [ "$#" -gt 0 ]; do
    case "$1" in
    --lock) lock=true ;;
    --expect)
      expect="${2:?--expect needs a fingerprint}"
      shift
      ;;
    *)
      echo "unknown option $1"
      exit 2
      ;;
    esac
    shift
  done

  "${tf[@]}" plan -input=false -no-color -lock="$lock" \
    -var "backend_image_tag=${tag}" -out=tfplan

  json="$(mktemp)"
  trap 'rm -f "$json"' EXIT
  "${tf[@]}" show -json tfplan >"$json"

  # Lists "action address" for every managed resource that changes, sorted, and
  # hashes the list. Values are left out on purpose: they can hold identifiers, and
  # some are only known after apply, so they would differ between two equal plans.
  summary="$(python3 - "$json" "$protected" <<'PY'
import hashlib, json, re, sys

plan = json.load(open(sys.argv[1]))
protected = re.compile(sys.argv[2])
rows, warnings = [], []
for rc in plan.get("resource_changes", []):
    if rc.get("mode") != "managed":
        continue
    actions = rc["change"]["actions"]
    if actions == ["no-op"]:
        continue
    action = {
        ("create",): "create",
        ("update",): "update",
        ("delete",): "destroy",
        ("delete", "create"): "replace",
        ("create", "delete"): "replace",
    }.get(tuple(actions), "+".join(actions))
    rows.append((rc["address"], action))
    if action in ("destroy", "replace") and protected.match(rc["type"]):
        past = {"destroy": "destroyed", "replace": "replaced"}[action]
        warnings.append(f"{rc['address']} would be {past}")
rows.sort()
fingerprint = hashlib.sha256(
    "\n".join(f"{a} {addr}" for addr, a in rows).encode()
).hexdigest()[:16]

lines = []
if warnings:
    lines.append("> [!WARNING]")
    lines.append("> This plan destroys or replaces something that holds data or identity.")
    lines.append("> The deploy role is not allowed to; the owner applies it locally (ADR-0008).")
    for w in warnings:
        lines.append(f"> - `{w}`")
    lines.append("")
if rows:
    lines.append(f"{len(rows)} resource(s) change:")
    lines.append("")
    lines.append("| Resource | Action |")
    lines.append("|---|---|")
    for addr, a in rows:
        lines.append(f"| `{addr}` | {a} |")
else:
    lines.append("No changes.")
lines.append("")
lines.append(f"Fingerprint: `{fingerprint}`")
print(fingerprint)
print("\n".join(lines))
PY
)"
  fingerprint="$(head -1 <<<"$summary")"
  body="$(tail -n +2 <<<"$summary")"

  if [ -n "${GITHUB_STEP_SUMMARY:-}" ]; then
    {
      echo "### Terraform plan, image \`${tag:0:7}\`"
      echo
      echo "$body"
    } >>"$GITHUB_STEP_SUMMARY"
  fi
  echo "$body"
  if [ -n "${GITHUB_OUTPUT:-}" ]; then
    echo "fingerprint=${fingerprint}" >>"$GITHUB_OUTPUT"
  fi

  if [ -n "$expect" ] && [ "$fingerprint" != "$expect" ]; then
    echo "::error::This plan (${fingerprint}) differs from the plan you approved (${expect}). Nothing was applied. Something changed in between: start the deploy again and read the new plan."
    exit 1
  fi
  ;;

*)
  echo "usage: $0 init | plan IMAGE_TAG [--lock] [--expect FINGERPRINT]"
  exit 2
  ;;
esac
