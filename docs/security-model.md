# The security model

Polycode is a remotely accessible development environment. Its agents can read files, write
files, and run commands as the server's OS user. This document states the trust boundaries an
operator must understand before exposing it, and the controls the product provides at each one.

- [Trust boundaries](#trust-boundaries)
- [Authentication and sessions](#authentication-and-sessions)
- [Authorization](#authorization)
- [Credentials and secrets](#credentials-and-secrets)
- [Execution and filesystem boundaries](#execution-and-filesystem-boundaries)
- [Cross-session isolation](#cross-session-isolation)
- [Network and data egress](#network-and-data-egress)
- [Logging and redaction](#logging-and-redaction)
- [Deployment hardening checklist](#deployment-hardening-checklist)
- [Explicitly out of scope](#explicitly-out-of-scope)

## Trust boundaries

```
browser  ──HTTPS/WSS──▶  T3 Code server  ──spawn──▶  agents / shell / git
   │                         │
   │                         ├── T3CODE_HOME (SQLite, secrets, sessions)
   │                         └── workspaces (project files, worktrees)
   │
   └── receives: UI, projections, redacted settings, usage
```

1. **The browser is untrusted.** It holds a scoped session, never provider credentials or raw
   secrets. Everything it receives is a projection filtered by authorization.
2. **The server is the trust anchor.** It owns credentials, sessions, processes, files, and the
   database. Compromising the server is compromising every workspace it can reach.
3. **Agents are semi-trusted code.** They run with the server's OS user inside the deployment
   boundary (a container or host). T3 Code constrains their _tools_ and asks the user for
   approvals, but a shell command is a shell command: it can do whatever that OS user can do.
4. **Provider services are external.** Requests go only to the configured endpoint (DeepSeek by
   default). Agent telemetry from the DeepSeek Harness is disabled by the provider.

The intended deployment is **one operator or a small trusted team per environment**. It is not a
multi-tenant SaaS boundary: threads of one environment share the same OS user and data directory.

## Authentication and sessions

- **Pairing, not passwords.** The environment issues one-time pairing tokens (`polycode auth pairing
  create`), exchanged for a scoped session cookie. Tokens expire in five minutes by default and
  cannot be reused.
- **Scoped sessions.** A session carries explicit scopes (`orchestration:read`,
  `orchestration:operate`, `providers:manage`, `terminal:operate`, `filesystem:read`, …). Pairing
  can narrow a grant, never widen it.
- **Cookies.** `HttpOnly`, `SameSite=Lax`, `Secure` when the request is HTTPS via
  `X-Forwarded-Proto`. Unused sessions expire after 30 days.
- **WebSocket tickets.** Long-lived bearer credentials are never placed in socket URLs; clients
  mint short-lived tickets over authenticated HTTP. Ticket-authenticated sockets are bound to the
  ticket; cookie-authenticated sockets validate the request origin.
- **Origin enforcement.** Cookie-authenticated HTTP requires `Sec-Fetch-Site: same-origin` or an
  `Origin` matching the forwarded host, which blocks cross-site request forgery without a separate
  token.
- **DPoP.** Bearer/DPoP clients (CLI, desktop, mobile, outside agents) bind tokens to a key pair;
  an invalid proof fails closed instead of degrading to bearer auth.
- **Per-RPC authorization.** A successful handshake grants nothing by itself: every RPC declares
  and checks its required scope server-side.

## Authorization

- Threads, projects, terminals, and filesystem operations are authorized per call against the
  caller's scopes; a socket connection is not an authorization for every method on it.
- **Guest links** are not sessions. They are HMAC tokens bound to one share and one thread, cannot
  be used for any RPC, and are revoked when the share closes.
- **Outside agents (MCP)** authenticate separately through OAuth with a read-only or
  runtime-mode-ceiling grant; they cannot reach the rest of the HTTP/WebSocket API.
- **Administrator policy** can cap runtime modes, allowed providers, models, and features for an
  environment. A thread recorded above the ceiling is treated as below it.

## Credentials and secrets

- Provider credentials typed into settings are written to the server's secret store under
  `T3CODE_HOME/userdata/secrets/` and are **never returned to clients**; reads are redacted to a
  configured/not-configured marker.
- Secret references can point at an external secret manager (for example 1Password) instead of
  storing a value locally. Answering a request with a reference requires the provider-management
  scope.
- Instance environment variables marked sensitive follow the same path and never appear in
  projections.
- Provider credentials are passed only to the provider process (for DeepSeek: the harness's
  environment), never to agent tool calls and never into workspace files.
- The DeepSeek provider pins a private key reference inside the managed harness home and rejects
  endpoint values containing credentials, query strings, or fragments.

## Execution and filesystem boundaries

- **The environment is the filesystem boundary.** `filesystem:read` may read any file the server's
  OS user can read (projects are organizational, not sandboxes). Writes stay inside the workspace
  root, symlinks included. Signed asset URLs are bearer credentials for one canonical file.
- **Shell execution is privileged.** Terminal and agent tools run as the server user. Run the
  server as a dedicated non-root user and keep it inside a container or VM.
- **Workspace isolation.** Threads work in their project folder or in a per-thread Git worktree;
  worktrees keep concurrent threads from overwriting each other's files.
- **Path traversal.** Workspace file APIs canonicalize and confine paths to the workspace root.
- **Git hooks.** Pushing a thread's branch runs the repository's hooks as the server user. Below
  Full access, hooks only run after the user approves their exact contents, and a push they refuse
  pushes nothing.
- **Project scripts** (`t3.json`) run as the server user and only after a client with terminal
  scope approved the exact command text.
- **Provider-specific sandboxes.** The DeepSeek provider maps Supervised/Auto threads to the
  harness's workspace-write sandbox and Full access to its unrestricted sandbox; the harness asks
  the client before an escalation.

## Cross-session isolation

- Provider instances own their credentials, harness homes, session stores, and model catalogs. Two
  DeepSeek instances never share a `DSH_HOME` or a usage log.
- Streaming subscriptions are per thread; a client cannot receive another thread's deltas.
- Agent-created attachments stay outside the project workspace and are resolved by opaque IDs.
- Usage and telemetry are attributed by instance, thread, and model; nothing is keyed globally by a
  native provider ID.

## Network and data egress

- The server only opens outbound connections to configured providers, model endpoints, Git
  remotes, and optional observability endpoints.
- The DeepSeek provider launches the harness with `DSH_TELEMETRY_MODE=DISABLED`; only model
  requests go to the configured DeepSeek-compatible endpoint.
- Product telemetry from the web client is controlled by the environment's settings/policy; a
  self-hosted deployment can turn it off entirely.
- Public deployments should be HTTPS-only; HSTS is set by the bundled Caddy profile.

## Logging and redaction

- Logs go to stdout and to a bounded NDJSON trace. Credentials, environment values marked
  sensitive, pairing tokens, cookies, and provider keys are redacted before any log line, native
  protocol log, or error surface is written.
- Provider error text is bounded and redacted before it reaches the client; request bodies are not
  logged.
- Usage sidecars contain token counts, model IDs, timestamps, and durations — no prompt or
  response text.

## Deployment hardening checklist

- [ ] Bind the app to loopback (`127.0.0.1`) and put a TLS proxy or tunnel in front of it.
- [ ] Run as a dedicated non-root user (the image uses uid 10001).
- [ ] Keep `T3CODE_HOME` on encrypted storage and back it up cold; it contains signing keys.
- [ ] Distribute pairing links over a trusted channel, one per person, with a short TTL.
- [ ] Revoke devices you no longer recognise under **Settings → Sharing & access**.
- [ ] Keep the host, Node runtime, the harness, and the image patched.
- [ ] Add rate limiting for `/pair` and authentication failures at the proxy.
- [ ] Review third-party ACP agents and MCP servers before enabling them.
- [ ] Do not mount host directories the agents must not modify; mount only workspaces.
- [ ] Prefer Auto/Supervised threads when Full access is not required.

## Explicitly out of scope

- Isolation between multiple untrusted users of one environment.
- Protection against a malicious repository/agent that escapes its sandbox by design (for example
  a container escape through a kernel bug).
- Protection of workspace contents from a user who is authorized to operate the environment.
- Confidentiality of data on a host whose root account is compromised.
