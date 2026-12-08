<p align="center">
  <img src="./assets/dev/blueprint-web-icon-192x192.png" width="80" height="80" alt="Polycode logo" />
</p>

<h1 align="center">Polycode</h1>

<p align="center">
  A self-hosted, browser-only control plane for coding agents.<br/>
  Run Claude, Codex, DeepSeek, and any ACP agent on your own machine, then drive them from a desktop
  dashboard or your phone.
</p>

<p align="center">
  <a href="https://code.polymathlabs.xyz">Live site</a> ·
  <a href="https://github.com/ihabshea/polycode/releases/latest">Downloads</a> ·
  <a href="./docs/run-your-own.md">Run your own</a> ·
  <a href="./docs/self-hosting.md">Self-hosting</a>
</p>

> **Credit and independence.** Polycode is an independent, self-hosted fork of
> [T3 Code](https://github.com/pingdotgg/t3code), which is MIT licensed and maintained by T3 Tools,
> Inc. T3 Code and its marks belong to T3 Tools, Inc. Polycode is not affiliated with or endorsed by
> T3 Tools. The upstream project supplies the foundation; the DeepSeek Harness integration, Polycode
> branding, landing page, dashboard, and deployment tooling live in this fork.

## What it does

Polycode runs the coding agents on your machine and gives them one fast interface. Start a thread at
your desk, then approve the next step from your phone.

- **Bring your own agents.** Claude Code, Codex, DeepSeek Harness, and any ACP-compatible agent.
- **Desktop dashboard and mobile client.** Manage devices, sessions, and permissions from the
  desktop; keep threads, approvals, and terminals on the phone.
- **Real access control.** Pair a phone or teammate with exactly the scopes they need, and revoke
  any session from the dashboard.
- **Self-hosted.** Your files, credentials, and agent state stay on your hardware. No vendor cloud
  and no resold tokens.

Polycode does not resell subscriptions. It drives the agents you are already signed in to.

## Install

### Linux executable (no Docker)

Download the [latest release](https://github.com/ihabshea/polycode/releases/latest), extract it, and
run:

```sh
tar -xzf polycode-0.1.15-linux-x64.tar.gz
cd polycode-0.1.15-linux-x64
./polycode serve --host 127.0.0.1 --port 3773
./polycode auth pairing create --base-url http://localhost:3773
```

Open the printed pairing link. The archive bundles the server, web client, DeepSeek Harness, Codex,
and Claude Code; Node, Docker, and compilers are not required on the target.

### Docker

```sh
git clone https://github.com/ihabshea/polycode.git
cd t3code
./deploy/quickstart.sh
```

The quickstart builds the image, starts the server on a free port, and prints a one-time pairing
link for your machine. See [Run your own copy](./docs/run-your-own.md) for macOS and Windows, phone
pairing on a LAN, provider setup, backups, and upgrades. For a public hostname with TLS, use
[Self-hosting](./docs/self-hosting.md).

## Providers

The image installs the DeepSeek Harness, Codex, and Claude Code. Add your own credentials in
**Settings → Providers**:

- **DeepSeek:** paste a DeepSeek API key.
- **Codex / Claude:** sign in with your existing subscription, or mount this machine's logins with
  `deploy/share-host-agent-logins.sh`.
- **ACP:** point the provider at any compatible agent.

The server discovers models from each agent. Agent tools run on your machine under the thread's
permission mode.

## Development

Requires Node 26 and pnpm 12.

```sh
pnpm install
pnpm --filter @t3tools/web dev
pnpm --filter t3 test
```

The web app is served by the Node server in production. The container build is
`docker compose build`; the standalone executable is built with
`node apps/server/scripts/cli.ts build-exe` followed by
`node scripts/build-cli-archive.ts --platform linux --arch x64 --version <version>`.

## License and marks

The source code is MIT licensed, inherited from T3 Code. The MIT license grants no rights to T3
Tools, Inc.'s trademarks, branding, or trade dress, including the **T3 Code** name, wordmark, logos,
and application icons. Polycode uses its own name and marks. T3 Code is credited here and in
**Settings → About**; its authors do not endorse this deployment.
