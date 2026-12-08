# Polybase migration rehearsal

This is an evaluation tool, not part of the server runtime. It copies the SQLite
auth tables (`auth_pairing_links`, `auth_sessions`) into a local Polybase
console so the data model, conditional writes, and listing behavior can be
measured against real records.

Read [the evaluation](../../docs/polybase-evaluation.md) first; it records why a
drop-in replacement is not possible and what a staged migration would involve.

## Run

```sh
# 1. Install a Polybase 1.0 Linux/macOS evaluation build.
#    https://github.com/ihabshea/polybase-downloads/releases/tag/v1.0.0
./bin/polybase init /tmp/polybase-t3
./bin/polybase-console /tmp/polybase-t3 7340

# 2. Install this rehearsal's client dependency.
npm install --prefix integrations/polybase

# 3. Copy a consistent SQLite snapshot (never point this at a live WAL file).
sqlite3 /data/userdata/statev2.sqlite ".backup /tmp/statev2.snapshot.sqlite"
node integrations/polybase/export-auth.mjs \
  --sqlite /tmp/statev2.snapshot.sqlite \
  --console http://127.0.0.1:7340 \
  --prefix t3/rehearsal

# 4. Inspect the copied documents.
node integrations/polybase/export-auth.mjs --verify-only --console http://127.0.0.1:7340 --prefix t3/rehearsal
```

The Polybase console is loopback-only and single-owner. Stop it before running
the CLI against the same directory.
