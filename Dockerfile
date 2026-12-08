# syntax=docker/dockerfile:1.7
#
# Polymath Code — self-hosted build of the T3 Code web platform.
#
# One process serves the SPA, the HTTP API, and the WebSocket transport on one
# origin, so cookies, pairing, and the ticket-authenticated socket all behave as
# they do in development. The build stage installs the monorepo, builds the web
# client, bundles the server, and prunes a production dependency tree.

FROM node:26-bookworm-slim AS builder

ENV PNPM_HOME=/pnpm
ENV PATH=$PNPM_HOME:$PATH
# Node 26 images no longer bundle corepack; install the pinned toolchain.
# `vite-plus` is needed by the monorepo's `prepare` script before pnpm links it.
RUN apt-get update \
    && apt-get install -y --no-install-recommends git ca-certificates \
    && rm -rf /var/lib/apt/lists/*
RUN npm install --global pnpm@12.26.0 vite-plus@1.9.0

WORKDIR /src
COPY . .

# The product name is compiled into the web bundle and the document title.
ARG APP_BASE_NAME="Polymath Code"
ENV VITE_APP_BASE_NAME=$APP_BASE_NAME

RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store \
    pnpm install --frozen-lockfile
RUN pnpm --filter @t3tools/web build
RUN node apps/server/scripts/cli.ts build
RUN pnpm --filter t3 deploy --prod /out \
    && find /out -name '*.map' -delete

FROM node:26-bookworm-slim AS runtime

RUN apt-get update \
    && apt-get install -y --no-install-recommends \
        bash ca-certificates git openssh-client procps ripgrep tini \
    && rm -rf /var/lib/apt/lists/*

# The DeepSeek Harness is the coding agent the DeepSeek provider drives. Pinning
# it keeps a deployment reproducible; the provider card reports the installed
# version and the harness auto-update path stays the operator's choice.
ARG DSH_VERSION=0.2.2-rc.5
RUN npm install --global "@deepseek-ai/dsh@${DSH_VERSION}"

# The host's signed-in Codex and Claude CLIs are mounted into this image by
# deploy/docker-compose.local-clis.yml. Install the same versions here so their
# stored credentials and state formats match; override with --build-arg.
ARG CODEX_VERSION=0.173.0
ARG CLAUDE_VERSION=2.1.337
RUN npm install --global \
      "@openai/codex@${CODEX_VERSION}" \
      "@anthropic-ai/claude-code@${CLAUDE_VERSION}"

RUN useradd --create-home --uid 10001 t3 \
    && mkdir -p /data /workspaces \
    && chown -R t3:t3 /data /workspaces
WORKDIR /app
# Copy with ownership instead of a recursive chown: the app tree is multi-gigabyte.
COPY --chown=10001:10001 --from=builder /out/ ./

ENV NODE_ENV=production \
    T3CODE_HOME=/data \
    T3CODE_HOST=0.0.0.0 \
    T3CODE_PORT=3773 \
    T3CODE_LOG_LEVEL=Info \
    T3CODE_TELEMETRY_ENABLED=false \
    DO_NOT_TRACK=1

USER t3

EXPOSE 3773
VOLUME ["/data"]

# The documented liveness probe: unauthenticated, 503 while migrations run.
HEALTHCHECK --interval=30s --timeout=5s --start-period=90s --retries=3 \
    CMD node -e "fetch('http://127.0.0.1:'+(process.env.T3CODE_PORT||3773)+'/.well-known/t3/environment').then((r)=>process.exit(r.status===200?0:1)).catch(()=>process.exit(1))"

ENTRYPOINT ["/usr/bin/tini", "--"]
CMD ["node", "dist/bin.mjs", "serve", "--host", "0.0.0.0", "--port", "3773"]
