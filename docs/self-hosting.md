# Self-hosting Polycode

Polycode is a self-hosted, browser-only build of the T3 Code agent control plane. One Node
process serves the SPA, the HTTP API, and the WebSocket transport on a single origin, runs the
agents' tools on the server, and persists everything under one data directory.

This guide is the operator's reference: deploy it, protect it, back it up, and upgrade it. For
provider setup see [DeepSeek](./providers-deepseek.md).

- [What you are running](#what-you-are-running)
- [Quick start with Docker Compose](#quick-start-with-docker-compose)
- [First-run access](#first-run-access)
- [Configuration](#configuration)
- [Reverse proxy and TLS](#reverse-proxy-and-tls)
- [Cloudflare Tunnel](#cloudflare-tunnel)
- [Data, backup, and restore](#data-backup-and-restore)
- [Upgrades](#upgrades)
- [Health and observability](#health-and-observability)
- [Running without Docker](#running-without-docker)
- [Building from source](#building-from-source)

## What you are running

| Component                 | Runs where                              | Notes                                                                |
| ------------------------- | --------------------------------------- | -------------------------------------------------------------------- |
| Web client                | Served by the server from `dist/client` | SPA, no Electron or extension required                               |
| HTTP API + `/ws`          | Same origin, same port                  | Cookies, pairing, and WebSocket tickets stay first-party             |
| Agents                    | Server host                             | Spawned processes or ACP agents; tools execute as the container user |
| Terminals, Git, worktrees | Server host                             | node-pty, the system `git`, and the mounted workspace                |
| State                     | `T3CODE_HOME` (default `/data`)         | SQLite, signing keys, secrets, sessions, attachments                 |

The agent's tools execute with the server's OS user inside the container. A container is a
deployment boundary, not a per-thread sandbox: anyone who can operate a thread can run commands
there. Read [The security model](./security-model.md) before exposing the app.

## Quick start with Docker Compose

```sh
cp deploy/.env.example .env        # set WORKSPACES_DIR and, if used, T3_PUBLIC_HOST
mkdir -p workspaces
docker compose up -d --build
docker compose ps                  # wait for health: healthy
```

The app listens on `127.0.0.1:3773`. The build stage compiles the web client, bundles the server,
and copies a pruned production dependency tree into the runtime image.

To run the agents with this machine's existing Codex/Claude sign-ins, add the local-CLI override
(see [Use the host's Codex and Claude sign-ins](#use-the-hosts-codex-and-claude-sign-ins)):

```sh
./deploy/share-host-agent-logins.sh
docker compose -f docker-compose.yml -f deploy/docker-compose.local-clis.yml up -d --build
```

For TLS on a public hostname, start the bundled Caddy profile instead of publishing the port:

```sh
T3_PUBLIC_HOST=code.example.com docker compose --profile proxy up -d --build
```

Caddy obtains a certificate, forwards WebSocket upgrades, and sets basic security headers.

## First-run access

There is no password and no admin token in the environment. The environment issues scoped,
expiring sessions and delegates them through one-time pairing links:

```sh
# Inside the container (or on the host for a bare-metal run):
docker compose exec t3 node dist/bin.mjs auth pairing create --base-url https://code.example.com
```

The command prints a `/pair#token=…` link. Open it once; the browser receives a session cookie
(HttpOnly, SameSite=Lax, Secure behind HTTPS) and the link cannot be reused. Pairing tokens expire
after five minutes by default; `--ttl 1d` is available for a rollout window.

### Pairing several people from one link

A normal token pairs exactly one browser. When a few people need access, issue one **shared link**
with a use budget instead of generating a token for each person:

```sh
docker compose exec -t t3 node dist/bin.mjs auth pairing create \
  --base-url https://code.example.com --ttl 7d --uses 5 --label "team"
```

The link pairs five browsers and then stops working.
The budget is enforced atomically server-side (concurrent redemptions cannot overdraw it), capped at
100, and every use creates an independent session with its own row under **Settings → Sharing &
access**. Remove the link early with `auth pairing revoke <id>`; `auth pairing list` shows the uses
left for unspent links.

Share it over a channel you would trust with a password, and choose the smallest budget and TTL that
works. A shared link is a bearer credential for N sessions.

Operational rules:

- Treat pairing links like passwords. They are one-time, but anyone who opens one gets the scopes
  printed next to it.
- Sessions unused for 30 days must re-pair. Revoke devices under **Settings → Sharing & access**
  or with `polycode auth session revoke <id>`.
- `polycode auth pairing create` must run against the same `T3CODE_HOME` as the server.
- The bundled web client needs no build-time server URL: it talks to the origin that served it.

## Configuration

| Variable                        | Default                                 | Meaning                                                       |
| ------------------------------- | --------------------------------------- | ------------------------------------------------------------- |
| `T3CODE_HOME`                   | `/data` in the image, `~/.t3` on a host | Data directory: SQLite, secrets, sessions, attachments        |
| `T3CODE_PORT`                   | `3773`                                  | HTTP/WebSocket port inside the container                      |
| `T3CODE_HOST`                   | `127.0.0.1` (`0.0.0.0` in the image)    | Bind address                                                  |
| `T3CODE_LOG_LEVEL`              | `Info`                                  | `Trace`…`Fatal`; logs go to stdout                            |
| `T3CODE_LAN`                    | unset                                   | Accept LAN/tailnet connections. Prefer a proxy                |
| `T3CODE_SERVER_BROWSER_SANDBOX` | unset                                   | Set `0` in containers where Chromium's sandbox is unavailable |
| `T3CODE_TELEMETRY_ENABLED`      | `false` in the image                    | Product analytics; the image and unit disable them            |
| `DO_NOT_TRACK`                  | `1` in the image                        | Overrides telemetry on, including for tools that honor it     |
| `T3CODE_OTLP_*`                 | unset                                   | Optional OTLP tracing/metrics export                          |

Provider credentials do **not** belong in this file. A DeepSeek API key typed into
**Settings → Providers → DeepSeek** is stored in the server's secret store under `T3CODE_HOME` and
is never sent to browsers. A key may instead be supplied as the instance environment variable
`DEEPSEEK_API_KEY` for environments that inject secrets.

Docker Compose reads `deploy/.env.example`. The image also accepts the flags of the `t3` command
(`serve --host --port --base-dir`), and the Compose file passes the bind address explicitly.

## Use the host's Codex and Claude sign-ins

The image installs Codex and Claude Code CLIs, but a fresh container has no accounts. If this
machine is already signed in to those CLIs, you can lend the container the same logins without
copying over its history:

```sh
# 1. Copy the host's login files into an isolated folder the container mounts.
./deploy/share-host-agent-logins.sh

# 2. Start with the local-CLI override.
docker compose -f docker-compose.yml -f deploy/docker-compose.local-clis.yml up -d
```

`share-host-agent-logins.sh` copies `~/.codex/auth.json` plus `config.toml`, and
`~/.claude/.credentials.json`, `settings.json`, and `.claude.json` into
`~/.polymath-agent-logins/`, then grants the container user (uid 10001) access with ACLs. The
override mounts that folder at the container user's home. Host histories, session databases, and
locks stay out of the container, and the copies keep their own state.

- Re-run the script after signing in again on the host, or when a token expires.
- Set `HOST_HOME` in `.env` if Compose runs as a different user than the one whose logins you want.
- Codex and Claude then show **Authenticated** in **Settings → Providers** and are usable for
  threads immediately.
- **DeepSeek** needs its own credential: paste a DeepSeek API key in **Settings → Providers →
  DeepSeek**. The harness itself is installed in the image; the host's interactive DeepSeek
  account sign-in is not an API key and is not consumed by this provider.

## Reverse proxy and TLS

Any proxy that supports HTTP/1.1 upgrades works. Requirements:

1. **One origin.** Serve the SPA and the API from the same hostname. Cookie authentication is
   deliberately not usable cross-origin (`SameSite=Lax`, wildcard CORS without credentials), so a
   split static/client deployment must use bearer/DPoP credentials and is not the supported
   composition.
2. **Forward WebSocket upgrades** for `/ws` and long timeouts for streaming responses.
3. **Send `X-Forwarded-Proto: https`** so the session cookie is marked `Secure`.
4. Preserve `Host` or set `X-Forwarded-Host`; cookie-authenticated requests require
   `Sec-Fetch-Site: same-origin` or an `Origin` matching the forwarded host.

A minimal Caddyfile is in [`deploy/caddy/Caddyfile`](../deploy/caddy/Caddyfile). For nginx:

```nginx
location / {
  proxy_pass http://127.0.0.1:3773;
  proxy_http_version 1.1;
  proxy_set_header Upgrade $http_upgrade;
  proxy_set_header Connection "upgrade";
  proxy_set_header Host $host;
  proxy_set_header X-Forwarded-Proto $scheme;
  proxy_set_header X-Forwarded-Host $host;
  proxy_read_timeout 3600s;
  proxy_buffering off;
}
```

## Cloudflare Tunnel

A tunnel exposes the loopback-bound server without opening a port:

```sh
cloudflared tunnel create polymath-code
cloudflared tunnel route dns polymath-code code.example.com
cloudflared tunnel run --token "$TUNNEL_TOKEN"
```

The published hostname must point at `http://127.0.0.1:3773`. Cloudflare passes WebSocket
upgrades, sets `X-Forwarded-Proto: https`, and preserves the host, so pairing and cookies work
unchanged. Keep `T3CODE_HOST=127.0.0.1`; the tunnel is the only ingress.

## Data, backup, and restore

`T3CODE_HOME` is the whole product state:

```
/data
├── userdata/
│   ├── statev2.sqlite{,-wal,-shm}   # projects, threads, runs, approvals, usage
│   ├── settings.json                # environment settings
│   ├── secrets/                     # signing keys, session secrets, encrypted provider keys
│   ├── deepseek/                    # per-instance harness homes, sessions, usage sidecars
│   ├── logs/                        # always-on NDJSON trace
│   └── attachments/                 # uploads and generated images
├── caches/                          # provider status caches (rebuildable)
└── worktrees/                       # Git worktrees created for threads
```

Stop the server or use a cold SQLite copy; a file copy of a live WAL database can be inconsistent.

```sh
docker compose stop t3
docker run --rm -v polymath_t3data:/data -v "$PWD/backups:/backups:ro" alpine \
  tar -czf /backups/$(date +%F)-t3data.tgz -C /data .
docker compose start t3
```

To restore, stop the app, replace the volume contents from the newest archive, and start it. The
data directory carries the environment identity, its signing keys, and every session; losing it
signs every paired device out and invalidates pending pairing links.

Workspaces are **not** part of that volume when mounted separately, and agent-created Git worktrees
inside the data directory are recreated lazily. Back up your repositories separately.

## Upgrades

```sh
git pull
docker compose build
docker compose run --rm t3 node dist/bin.mjs doctor   # optional preflight on a copy
docker compose up -d
```

Migrations run transactionally at startup and verify their history. Downgrades are not supported:
if you need to roll back, restore the pre-upgrade volume backup and the previous image tag. Take a
cold backup before every upgrade.

## Health and observability

- `GET /.well-known/t3/environment` — unauthenticated liveness/readiness probe. `200` when the
  server is serving; `503` while migrations run or during shutdown.
- `docker compose ps` uses the same endpoint through the image's `HEALTHCHECK`.
- Logs go to stdout (`docker compose logs -f t3`) and to
  `userdata/logs/server.trace.ndjson`. Credentials and secret values are redacted before logging.
- Graceful shutdown drains WebSockets and exits within seconds; Compose allows 30 s.

## Running without Docker

```sh
corepack enable && corepack prepare pnpm@12.26.0 --activate   # Node 26 required
pnpm install --frozen-lockfile
VITE_APP_BASE_NAME="Polycode" pnpm --filter @t3tools/web build
node apps/server/scripts/cli.ts build        # bundles the server and copies dist/client
T3CODE_HOME=/srv/polymath node apps/server/dist/bin.mjs serve --host 127.0.0.1 --port 3773
```

The server requires `git`, `ca-certificates`, and a Node 26 runtime. The bundled browser feature
additionally needs Chromium's shared libraries; agents' own commands are unaffected.

A minimal systemd unit is in [`deploy/systemd/polymath-code.service`](../deploy/systemd/polymath-code.service).

## Building from source

- Development: see the [development runbook](./operations/00_development.md). `pnpm run dev` starts
  the server and Vite with HMR.
- Verification: `pnpm test`, `pnpm typecheck`, and the integration harness in
  [`integrations/`](../integrations) (see [Testing](./testing.md)).
- Production image: `docker build -t polymath-code .`.
