# Run your own Polymath Code

This page is for **friends and collaborators who want their own environment**. Each person runs
Polymath Code on their own machine and pairs only their own browsers and phone with it. Nothing is
shared between installations: your projects, sessions, credentials, agents, and Git worktrees stay
on your machine.

> The host at `t3.polymathlabs.xyz` belongs to its owner. Do not ask that owner for a pairing link;
> run your own copy with the steps below.

## What you need

- Docker Desktop (macOS / Windows) or Docker Engine + Compose v2 (Linux), running.
- About 5 GB of free disk for the image and its dependencies, and 4 GB of RAM.
- Git.
- A DeepSeek API key if you want to use the DeepSeek provider (`Settings → Providers → DeepSeek`).
  Other upstream providers (Codex, Claude, …) work exactly as they do in T3 Code.

Windows: run the steps inside **WSL 2** (Ubuntu) or Git Bash with Docker Desktop's WSL integration.
macOS Apple Silicon and Intel, and Linux x86_64/arm64 build natively.

## Prebuilt executable (Linux x64)

The [latest release](https://github.com/ihabshea/t3code/releases/latest) publishes a self-contained
Linux x64 archive. It includes the web client, the DeepSeek Harness, Codex, and Claude Code; Node,
Docker, and compilers are not required on the target machine.

```sh
curl -LO https://github.com/ihabshea/t3code/releases/download/v0.1.15-polymath.1/t3-0.1.15-polymath.1-linux-x64.tar.gz
tar -xzf t3-0.1.15-polymath.1-linux-x64.tar.gz
cd t3-0.1.15-polymath.1-linux-x64
./t3 serve --host 127.0.0.1 --port 3773
```

Open `http://localhost:3773` for the product page, then mint your own link and pair this browser:

```sh
./t3 auth pairing create --base-url http://localhost:3773
```

The archive is built for x86_64 Linux. macOS and Windows builds come from source (or Docker) until
signed artifacts are published; the download cards on the landing page point at the same guide.

## One command

```sh
git clone https://github.com/ihabshea/t3code.git
cd t3code
./deploy/quickstart.sh
```

The script:

1. checks Docker and Compose,
2. builds the Polymath Code image (first run: a few minutes),
3. starts the server on the first free port from `3773`,
4. makes the `workspaces/` folder writable by the container,
5. waits for the health endpoint, and
6. prints a **one-time pairing link for this machine**.

Open the printed `http://localhost:3773/pair#token=…` link once in the browser on that machine.
That browser is now paired. Use `POLYMATH_PORT=4000 ./deploy/quickstart.sh` to choose a port, and
re-run the script any time to start the stack again or mint another link.

## Pair your phone on the same network

1. Set `T3CODE_LAN=1` in `.env` and restart: `docker compose up -d`.
2. Find your machine's LAN IP (`ip addr` / `ipconfig getifaddr en0`).
3. Mint a link for the phone, replacing the address:

   ```sh
   docker compose exec -T t3 node dist/bin.mjs auth pairing create \
     --ttl 1h --label phone --base-url http://192.168.1.20:3773
   ```

4. Open the printed link on the phone, on the same network.

This is plain HTTP on your LAN, which browsers accept for a cookie session; use it only on a network
you trust. For HTTPS, access from outside your network, or a stable hostname, follow
[self-hosting](./self-hosting.md) (Caddy profile or Cloudflare Tunnel) and mint the link with the
public `https://` base URL.

## Add DeepSeek

The image ships a pinned DeepSeek Harness. Add your own key:

1. **Settings → Providers → Add provider → DeepSeek**.
2. Paste your `DEEPSEEK_API_KEY`.
3. Start a thread and pick a DeepSeek model in the composer.

The key is stored on your machine, never sent to the browser, and never shared with the owner of
any other environment. Usage is reported per thread and on the Usage page; the harness runs tools on
your machine under your thread's permission mode.

## Use your existing Codex and Claude logins

If Codex or Claude Code is already signed in on this machine, the container can use those accounts:

```sh
./deploy/share-host-agent-logins.sh
docker compose -f docker-compose.yml -f deploy/docker-compose.local-clis.yml up -d
```

The script copies only the login files into `~/.polymath-agent-logins/` and grants the container user
access; the override mounts them. Codex and Claude then report **Authenticated** in
**Settings → Providers**. Re-run the script after re-signing in on the host.

DeepSeek is separate: the harness is installed in the image, but you connect it with your own API key
in **Settings → Providers → DeepSeek**. The host's interactive DeepSeek account sign-in is not an API
key.

## Projects and data

- Put repositories under `workspaces/` (or add any folder the container can reach).
- **Settings → Projects → Add project** points the server at it.
- State lives in the Docker volume `t3code-fork_t3data`: threads, sessions, secrets, settings,
  attachments, and Git worktrees. `docker compose down` keeps it; `docker compose down -v` deletes it.
- Pairing and data are local to your installation. Back up the volume before upgrades:

  ```sh
  docker compose stop t3
  docker run --rm -v t3code-fork_t3data:/data:ro -v "$PWD/backups:/backup" alpine \
    tar -czf /backup/t3data-$(date +%F).tgz -C /data .
  docker compose start t3
  ```

## Update

```sh
git pull
docker compose build && docker compose up -d
```

Migrations run at startup. Take a backup first; downgrades are not supported.

## House rules

- **Pair only your own devices.** A pairing link is a password: whoever opens it controls the
  environment and runs commands on the machine.
- **This is a development environment.** Agents run commands as the container user and can edit the
  folders you give them. Do not point it at code or credentials you would not run locally.
- **Do not expose it without TLS.** Use Caddy or a Cloudflare Tunnel for anything beyond localhost
  or a trusted LAN.
- **Each person runs their own instance.** Do not share your pairing link with friends; send them
  this page instead.

## Troubleshooting

| Symptom                                   | Fix                                                                                                     |
| ----------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| `port is already allocated`               | Another stack uses the port; run `POLYMATH_PORT=4000 ./deploy/quickstart.sh`                            |
| Agents cannot write files                 | Re-run the quickstart (it fixes `workspaces/` ownership), or `chown -R 10001:10001 workspaces` on Linux |
| `docker compose` not found                | Install Docker Desktop, or the Compose v2 plugin                                                        |
| Health never turns healthy                | `docker compose logs t3`; on a first run the image may still be building                                |
| Browser says the pairing token is invalid | Links are single-use and expire; mint another with the command above                                    |
| Phone cannot reach the server             | Check `T3CODE_LAN=1`, the LAN IP, and your firewall                                                     |
