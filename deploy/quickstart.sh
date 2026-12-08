#!/usr/bin/env bash
# One-command local install of Polymath Code on your own machine.
#
#   git clone https://github.com/ihabshea/t3code.git
#   cd t3code
#   ./deploy/quickstart.sh
#
# Builds the image, starts the server on a free local port, prepares a writable
# workspaces folder, and prints a one-time pairing link for this machine.
# It never contacts another user's server; this environment is yours alone.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

step() { printf '\n\033[1m==> %s\033[0m\n' "$*"; }
fail() { printf '\nError: %s\n' "$*" >&2; exit 1; }

command -v docker >/dev/null 2>&1 || fail "Docker is required. Install Docker Desktop or Docker Engine first."
docker compose version >/dev/null 2>&1 || fail "Docker Compose v2 is required (the 'docker compose' plugin)."
docker info >/dev/null 2>&1 || fail "Docker is installed but not running. Start Docker Desktop (or the docker service) and retry."

choose_port() {
  if [ -n "${POLYMATH_PORT:-}" ]; then printf '%s' "$POLYMATH_PORT"; return; fi
  if [ -f .env ] && grep -q '^T3CODE_PORT=' .env; then
    sed -n 's/^T3CODE_PORT=//p' .env | head -1
    return
  fi
  if command -v curl >/dev/null 2>&1; then
    # Curl succeeds only when something already answers on the port.
    for candidate in $(seq 3773 3793); do
      if ! curl -s --max-time 1 -o /dev/null "http://127.0.0.1:${candidate}/" 2>/dev/null; then
        printf '%s' "$candidate"
        return
      fi
    done
  fi
  printf '3773'
}

PORT="$(choose_port)"
if [ -f .env ]; then
  step "Using the existing .env (port $PORT)"
else
  step "Writing .env (port $PORT)"
  cat > .env <<ENV
APP_BASE_NAME=Polymath Code
APP_IMAGE_TAG=latest
T3CODE_PORT=$PORT
WORKSPACES_DIR=$ROOT/workspaces
T3CODE_LOG_LEVEL=Info
T3CODE_MEMORY_LIMIT=4g
T3CODE_LAN=0
T3CODE_SERVER_BROWSER_SANDBOX=0
T3CODE_TELEMETRY_ENABLED=false
T3_PUBLIC_HOST=localhost
ENV
fi

mkdir -p "$ROOT/workspaces"

step "Building the Polymath Code image (first run takes a few minutes)"
docker compose build

# The server runs as uid 10001; make the host folder writable from inside the
# container. On Docker Desktop this is usually a no-op.
step "Preparing the workspaces folder"
docker compose run --rm --no-deps -u root --entrypoint sh t3 \
  -c 'chown -R 10001:10001 /workspaces' >/dev/null 2>&1 || true

step "Starting Polymath Code"
docker compose up -d

step "Waiting for the server"
READY=false
for _ in $(seq 1 120); do
  if curl -fsS -o /dev/null "http://127.0.0.1:${PORT}/.well-known/t3/environment" 2>/dev/null; then
    READY=true
    break
  fi
  sleep 2
done
[ "$READY" = true ] || fail "The server did not become healthy. Check 'docker compose logs t3'."

step "Creating your pairing link"
PAIRING_OUTPUT="$(docker compose exec -T t3 node dist/bin.mjs auth pairing create \
  --ttl 1d \
  --label "$(hostname 2>/dev/null || echo this-machine)" \
  --base-url "http://localhost:${PORT}" 2>/dev/null)"
PAIR_URL="$(printf '%s\n' "$PAIRING_OUTPUT" | awk '/^Pair URL: /{sub(/^Pair URL: /, ""); print; exit}')"
[ -n "$PAIR_URL" ] || { printf '%s\n' "$PAIRING_OUTPUT"; fail "Could not read the pairing link from the command output."; }

cat <<DONE

Polymath Code is running:  http://localhost:${PORT}
Workspaces folder:         ${ROOT}/workspaces

Open this link once, in the browser on this machine, to pair it:
${PAIR_URL}

Next steps
  - Add a DeepSeek API key: Settings -> Providers -> Add provider -> DeepSeek.
  - Add a project: Projects -> Add project, pointing at a folder under workspaces/.
  - Phone on the same network: run \`POLYMATH_PORT=${PORT} ./deploy/quickstart.sh\`
    after setting T3CODE_LAN=1 and T3_PUBLIC_HOST=<your-ip> is not required for
    direct pairing; for HTTPS or access from outside, follow docs/self-hosting.md.
  - Logs: docker compose logs -f t3
  - Stop: docker compose down      Data keeps living in the t3data volume.
  - Update: git pull && docker compose build && docker compose up -d

This environment is yours. Do not share this pairing link; anyone who opens it
pairs with your machine. Friends should run their own copy on their own machine.
DONE
