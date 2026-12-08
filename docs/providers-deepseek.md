# DeepSeek

Polymath Code ships DeepSeek as a first-class provider. It drives the official
[DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) (`dsh`) as an Agent Client
Protocol agent, so DeepSeek runs as a real coding agent: it reads and edits files, runs shell
commands, explores repositories, runs tests, and iterates — on your server, under T3 Code's
approvals, with its token usage reported back into the same usage views as every other provider.

- [Why the harness](#why-the-harness)
- [Setup](#setup)
- [Settings](#settings)
- [Models and reasoning](#models-and-reasoning)
- [Permissions](#permissions)
- [Usage and cost](#usage-and-cost)
- [How the provider launches the harness](#how-the-provider-launches-the-harness)
- [Security notes](#security-notes)
- [Limitations](#limitations)
- [Troubleshooting](#troubleshooting)

## Why the harness

T3 Code already supports any ACP agent, including a manually added local ACP command. That
stopgap appears as a generic "ACP Registry" card, has no typed DeepSeek settings, no model
discovery, no usage reporting, and no permission mapping.

The built-in DeepSeek provider is a dedicated ACP flavor (`packages/provider-deepseek`). It owns the
harness's launch, configuration, session storage, sandbox mapping, and usage bridge while the shared
ACP adapter owns protocol, streaming, tool projection, approvals, cancellation, and persistence.
DeepSeek-specific behavior never leaks into shared components.

## Setup

1. Install the harness on the **server host** (the machine running the container or the `t3`
   process), not on the browser's machine:

   ```sh
   npm install -g @deepseek-ai/dsh
   dsh --version
   ```

   In Docker, add it to the image or mount an executable and point **Harness binary path** at it.
   A managed image extension is a one-line layer:

   ```dockerfile
   FROM polymath-code:latest
   USER root
   RUN npm install -g @deepseek-ai/dsh@<version>
   USER t3
   ```

2. Open **Settings → Providers → Add provider → DeepSeek** and paste a DeepSeek API key. The key is
   stored in the server's secret store; the browser only ever sees "configured".
3. Optionally change the endpoint for a gateway or a self-hosted DeepSeek-compatible Messages API.
4. Start a thread and choose a DeepSeek model in the composer.

DeepSeek is opt-in by default, because unlike the signed-in CLIs it needs the harness installed and a
key entered before it can run.

## Settings

| Setting             | Meaning                                                                                                  |
| ------------------- | -------------------------------------------------------------------------------------------------------- |
| Harness binary path | `dsh` on `PATH`, or an absolute path to the harness launcher                                             |
| DeepSeek API key    | Typed secret field; overrides `DEEPSEEK_API_KEY` for this instance                                       |
| API endpoint        | Messages API root. Blank uses the official `https://api.deepseek.com/anthropic` (or `DEEPSEEK_BASE_URL`) |
| Default model       | Model a new thread starts on. Blank keeps the harness default                                            |
| Harness home path   | Optional `DSH_HOME` override; blank keeps state under `T3CODE_HOME/userdata/deepseek/<instance>`         |

Environment alternatives are available in the instance's environment section:
`DEEPSEEK_API_KEY` (marked sensitive) and `DEEPSEEK_BASE_URL`. A typed key wins over the environment.

## Models and reasoning

Model discovery is live, not hardcoded:

- The provider opens one short ACP session (no prompt, no model call) and reads the models the
  harness advertises: its configured catalog, or the official `/models` listing when the endpoint
  is the official API and an API key is present.
- The model picker shows those models; **Custom models** accepts IDs the harness does not list.
- The harness advertises a reasoning-effort option (`off`, `low`, `high`, `max`); it appears as the
  per-model reasoning control and is written with `session/set_config_option` per thread.
- Changing the model inside a thread is supported by the harness and does not restart the session.

The provider never assumes model names, context windows, pricing, or reasoning support; every one of
those comes from the harness or from the shared rate table.

## Permissions

The harness pins its sandbox when the process starts and exposes no ACP mode surface. The provider
maps T3 Code's thread mode to the harness's own posture at launch:

| T3 Code thread mode | `DSH_PERMISSION_MODE` | Effect                                               |
| ------------------- | --------------------- | ---------------------------------------------------- |
| Supervised          | `workspace-write`     | Writes inside the workspace; escalations ask in chat |
| Auto-accept edits   | `workspace-write`     | T3 approves in-workspace edits automatically         |
| Auto                | `workspace-write`     | T3 approves routine work automatically               |
| Full access         | `danger-full-access`  | No sandbox, no approval prompts                      |

Because the harness cannot switch posture mid-session, changing the thread mode reopens the
provider session with the new environment and resumes the native session; the next turn continues
the same conversation. Routine work in **Auto** or **Full access** is never re-confirmed, while
**Supervised** threads surface the harness's approval requests in chat with Allow/Deny choices.
The harness offers one-shot approvals only, so the provider never shows an "always allow" that it
cannot enforce.

## Usage and cost

Every completed harness turn reports exact token buckets through T3 Code's normal per-turn usage
contract:

- input tokens (including cache reads and cache writes),
- cache-hit input tokens and cache-miss input tokens,
- cache-write tokens,
- output tokens and reasoning tokens when the API reports them,
- request count and per-request latency,
- session-level and aggregate totals, persisted across restarts.

The numbers are **provider-reported**; T3 Code labels them as such. Cost is different: the harness
does not bill, so cost is **estimated** from the shared LiteLLM rate table when a model is priced
there, and shown as **Unpriced** otherwise. Set an explicit price under **Usage → Model prices**
(or **Set price** on an unpriced model) to include it in the estimate. A provider-reported session
cost with a currency is displayed separately when an agent sends one.

The agent writes its exact per-request records to a sidecar (`userdata/deepseek/<instance>/usage.jsonl`)
through a zero-dependency harness plugin the provider installs. The same records feed the **Session
usage** card in thread details and the aggregate **Usage** page.

## How the provider launches the harness

For each provider instance the driver creates an isolated harness home under
`T3CODE_HOME/userdata/deepseek/<instance>/home` containing:

- `profiles/acp/package.json` — bundles `dsh-base` and `dsh-acp-app`,
- `profiles/acp/cordis.patch.yml` — pins the endpoint, the key reference, and an explicit model
  catalog when one is configured,
- `profiles/acp/node_modules/dsh-usage-bridge/` — the usage sidecar plugin.

It then runs `dsh --profile acp` with:

```
DSH_HOME=<instance home>
DSH_USAGE_LOG=<instance>/usage.jsonl
DSH_PERMISSION_MODE=workspace-write | danger-full-access
DSH_TELEMETRY_MODE=DISABLED
T3_DEEPSEEK_API_KEY=<typed key, when set>
DEEPSEEK_API_KEY=<typed key, when set>
DEEPSEEK_BASE_URL=<inherited, when set>
```

The managed variables win over inherited ones, so an ambient `DSH_HOME` or permission mode can
never point a thread at another instance's sessions or a wider sandbox. Harness telemetry is
disabled by default; a deployment that wants it can set `DSH_TELEMETRY_MODE` in the instance
environment.

## Security notes

- The API key never reaches the browser. It is stored server-side, resolved into the harness
  process environment, and redacted from logs and settings reads.
- The harness's own credential store (`$DSH_HOME/.credentials.yaml`) is isolated per instance; the
  provider also pins a private key reference so a stray stored key cannot silently override the
  T3-managed one.
- The endpoint validator rejects URLs with credentials, query strings, or fragments, so a pasted
  URL cannot smuggle a token into logs.
- Sessions, attachments, and harness homes are per instance; two DeepSeek instances never share
  state.
- See [The security model](./security-model.md) for the full trust-boundary description.

## Limitations

- The harness's ACP surface is automation-only: no plan cards, no native to-do UI, no terminal
  hand-off, and no conversation fork/rollback. T3 Code degrades cleanly — those controls are not
  offered for this provider.
- Image attachments depend on the harness build's ACP prompt capabilities. Text, file references,
  and commands are always available.
- `session/list` returns only inactive sessions, and the harness has no session delete; native
  session import is therefore re-opening existing sessions, not browsing every session ever run.
- Startup is cold: the first turn of a fresh harness process takes a few seconds while it composes
  its profile. Later turns on the same provider session are fast.
- `dsh` must be installed inside the runtime that runs the server. Pointing at a host binary from a
  container does not work; install it in the image.
- Full access maps to the harness's unrestricted sandbox. If you do not want that, keep threads in
  Auto or Supervised.

## Troubleshooting

| Symptom                                       | Cause and fix                                                                                 |
| --------------------------------------------- | --------------------------------------------------------------------------------------------- |
| Card says "not installed or not on PATH"      | Install `@deepseek-ai/dsh` in the server's runtime, or set the absolute binary path           |
| "Add a DeepSeek API key to start"             | Type a key in provider settings or set `DEEPSEEK_API_KEY` in the instance environment         |
| "DeepSeek rejected the stored API key"        | The `/user/balance` health probe returned 401/403; replace the key                            |
| A turn fails with `llm-deepseek: no API key…` | The harness process did not receive a key: re-save the setting and reopen the thread          |
| A turn fails on a custom endpoint             | The endpoint must speak the Messages API under `/v1/messages`; check the URL and TLS          |
| Usage card empty                              | The thread predates the provider or the turn reported no tokens; new turns appear immediately |
| Model missing from the picker                 | The harness does not advertise it; add it under Custom models                                 |
