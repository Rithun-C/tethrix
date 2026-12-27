# Backend image. Three results come out of this file:
#   dev      what Docker Compose runs on the laptop: all packages, hot reload
#   runtime  what ships to Lambda in B3: runtime packages and our code, nothing else
#   (base and deps are steps on the way)
#
# Build one of them: docker build --target runtime app/backend
#
# Images are pinned by digest (SR-80). Dependabot updates the lines below.

# uv, the Python package manager. Only its one binary is copied out of this image.
FROM ghcr.io/astral-sh/uv:0.13.14@sha256:c27ad011934a5ce853963fef628d402706dac38f6621bf9ccdae416e8fb225e8 AS uv

# Official Python image, slim variant: Debian with Python and little else.
# The built React app (ADR-0007). Empty here on purpose: `make image-build` and
# `make push-backend` replace this stage with the frontend's build output by passing
# --build-context frontend-dist=.cache/frontend-dist. Built without it, the runtime image
# refuses to start (STATIC_DIR without index.html), so a deploy cannot silently ship
# without its frontend.
FROM scratch AS frontend-dist

# Lambda Web Adapter (ADR-0004): turns Lambda events into HTTP requests for uvicorn.
# Released by AWS (github.com/aws/aws-lambda-web-adapter) on 2026-09-18.
# The make targets take the same image (same digest) from our copy in ghcr.io when they
# can, because public.ecr.aws limits anonymous downloads (scripts/adapter-source.sh).
FROM public.ecr.aws/awsguru/aws-lambda-adapter:1.1.0@sha256:17cfd08eff1dfea3f6a9a1e9c65fdac80aa4919b6085e746615530f43f57d2f1 AS lambda-adapter

FROM python:3.12.16-slim-trixie@sha256:5b5fe805d367f8f5a359ded6ab2652b7f9a206453ee6ee789c0045ba6ec15016 AS python-base

# PYTHONDONTWRITEBYTECODE: no .pyc files; the file system is read-only when running.
# PYTHONUNBUFFERED: log lines appear at once instead of waiting in a buffer.
ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PYTHONPATH=/app/src \
    PATH=/opt/venv/bin:$PATH

WORKDIR /app

# A fixed, non-root user. If the app is broken into, the attacker is not root inside
# the container. A fixed number (not only a name) lets Kubernetes check it is not 0.
RUN groupadd --gid 10001 app \
    && useradd --uid 10001 --gid 10001 --no-create-home --home-dir /tmp --shell /usr/sbin/nologin app

# Docker, Compose and Kubernetes use this to know the app answers. Lambda ignores it.
HEALTHCHECK --interval=10s --timeout=3s --start-period=5s --retries=3 \
    CMD ["python", "-c", "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8080/api/v1/health', timeout=2)"]

# ---- base: Python plus uv --------------------------------------------------
FROM python-base AS base

COPY --from=uv /uv /usr/local/bin/uv

# UV_PROJECT_ENVIRONMENT: packages go to /opt/venv, outside /app, so mounting the source
#   folder over /app on the laptop does not hide them.
# UV_PYTHON_DOWNLOADS=never: use the image's Python; never download another one.
# UV_LINK_MODE=copy: copy files out of the download cache instead of linking to them;
#   the cache is not part of the image (see the RUN lines below).
# UV_CONCURRENT_DOWNLOADS: fewer downloads at once; kinder to a poor connection.
ENV UV_PROJECT_ENVIRONMENT=/opt/venv \
    UV_PYTHON_DOWNLOADS=never \
    UV_LINK_MODE=copy \
    UV_CONCURRENT_DOWNLOADS=4

# ---- deps: the runtime packages, exactly as locked ---------------------------
FROM base AS deps

COPY pyproject.toml uv.lock ./

# --locked: fail if uv.lock does not match pyproject.toml, instead of quietly changing it.
# --no-dev: leave out pytest, ruff and the other development tools.
# --mount=type=cache: uv's download cache is kept by Docker between builds but is not
#   stored in the image. A build that is interrupted (for example by a bad connection)
#   continues where it stopped instead of downloading everything again.
RUN --mount=type=cache,target=/root/.cache/uv \
    uv sync --locked --no-dev

# ---- dev: for Docker Compose --------------------------------------------------
FROM deps AS dev

RUN --mount=type=cache,target=/root/.cache/uv \
    uv sync --locked

# The source is not copied in. Compose mounts it from the laptop, so edits show at once.
USER 10001:10001
EXPOSE 8080
CMD ["uvicorn", "api.main:app", "--host", "0.0.0.0", "--port", "8080", "--no-access-log", "--reload", "--reload-dir", "/app/src"]

# ---- runtime: what ships ------------------------------------------------------
# Starts again from the clean Python image: no uv, no lockfile, no development tools.
FROM python-base AS runtime

COPY --from=deps /opt/venv /opt/venv
COPY src ./src

# Lambda starts every program in /opt/extensions next to the function. Outside Lambda
# (Docker, kind) nothing starts it, so the same image runs unchanged everywhere.
COPY --from=lambda-adapter /lambda-adapter /opt/extensions/lambda-adapter

# The React app, served by FastAPI on API Gateway (ADR-0007).
COPY --from=frontend-dist / /app/static
# Before the first request after a cold start, the adapter waits until health answers
# 200. Without this it would accept any answer below 500 from "/".
ENV AWS_LWA_READINESS_CHECK_PATH=/api/v1/health \
    AWS_LWA_READINESS_CHECK_HEALTHY_STATUS=200 \
    STATIC_DIR=/app/static

USER 10001:10001
# 8080 is the port the Lambda Web Adapter sends requests to by default.
EXPOSE 8080
CMD ["uvicorn", "api.main:app", "--host", "0.0.0.0", "--port", "8080", "--no-access-log"]
