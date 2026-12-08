#!/usr/bin/env bash
# Copies the host's existing Codex and Claude logins into an isolated directory
# that the container mounts. The agents then run inside Polymath Code with the
# accounts you already signed in on this machine, without exposing the host's
# whole history or competing for its CLI state.
#
# Re-run after signing in again on the host to refresh the copies.
set -euo pipefail

if ! command -v setfacl >/dev/null 2>&1; then
  echo "setfacl is required. On Debian/Ubuntu: sudo apt-get install -y acl" >&2
  exit 1
fi

UID_IN_CONTAINER="${POLYMATH_CONTAINER_UID:-10001}"
HOST_HOME="${HOST_HOME:-$HOME}"
DEST="$HOST_HOME/.polymath-agent-logins"

mkdir -p "$DEST/codex" "$DEST/claude"

copy_if_present() {
  local source="$1" target="$2"
  [ -f "$source" ] || return 0
  cp -f "$source" "$target"
  chmod u+rw,go-rwx "$target" 2>/dev/null || true
  printf 'copied %s\n' "$source"
}

copy_if_present "$HOST_HOME/.codex/auth.json" "$DEST/codex/auth.json"
copy_if_present "$HOST_HOME/.codex/config.toml" "$DEST/codex/config.toml"
copy_if_present "$HOST_HOME/.claude/.credentials.json" "$DEST/claude/.credentials.json"
copy_if_present "$HOST_HOME/.claude/settings.json" "$DEST/claude/settings.json"
copy_if_present "$HOST_HOME/.claude.json" "$DEST/claude.json"

# The container user must be able to read and refresh the copies.
setfacl -R -m "u:${UID_IN_CONTAINER}:rwX" "$DEST"
find "$DEST" -type d -exec setfacl -d -m "u:${UID_IN_CONTAINER}:rwX" {} +
printf 'agent logins are shared with uid %s in %s\n' "$UID_IN_CONTAINER" "$DEST"
