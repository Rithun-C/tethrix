#!/usr/bin/env bash
# Decides where an image build gets the Lambda Web Adapter from.
#
# Why: the adapter image comes from public.ecr.aws, which limits anonymous downloads per
# IP address. Builds on GitHub's machines failed at random with "429 Too Many Requests:
# Data limit exceeded". We keep a copy of the same image in GitHub's registry
# (.github/workflows/mirror-adapter.yml).
#
#   scripts/adapter-source.sh          prints the extra `docker build` option that uses
#                                      our copy, or nothing: then the build downloads
#                                      from public.ecr.aws, as the Dockerfile says
#   scripts/adapter-source.sh --refs   prints the original image and our copy (used by
#                                      the workflow that makes the copy)
#
# Why the copy is safe to use: both are asked for by the digest in the Dockerfile. A
# digest is the fingerprint of the content, so Docker refuses a copy that differs.
set -euo pipefail

MIRROR="${ADAPTER_MIRROR:-ghcr.io/rithun-c/tethrix/aws-lambda-adapter}"
dockerfile="$(dirname "$0")/../app/backend/Dockerfile"

upstream=$(sed -n 's/^FROM \([^ ]*\) AS lambda-adapter$/\1/p' "$dockerfile")
if [[ ! "$upstream" =~ ^public\.ecr\.aws/[a-z0-9/-]+:([0-9.]+)@(sha256:[0-9a-f]{64})$ ]]; then
  echo "adapter-source: no pinned 'FROM public.ecr.aws/...:<version>@sha256:... AS lambda-adapter' line in app/backend/Dockerfile" >&2
  exit 1
fi
copy="$MIRROR:${BASH_REMATCH[1]}@${BASH_REMATCH[2]}"

if [ "${1:-}" = "--refs" ]; then
  echo "$upstream $copy"
elif docker buildx imagetools inspect "$copy" >/dev/null 2>&1; then
  echo "== Lambda Web Adapter: from our copy, $MIRROR" >&2
  echo "--build-context lambda-adapter=docker-image://$copy"
else
  echo "== Lambda Web Adapter: our copy is not readable, downloading from public.ecr.aws" >&2
fi
