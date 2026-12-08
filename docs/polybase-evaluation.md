# Polybase as a T3 Code store: evaluation

**Verdict: Polybase is not a drop-in replacement for SQLite in this codebase.** The server's
persistence is SQL-shaped: 246 source files issue SQL against a 72-table / 205-index / 13-trigger
schema with joins, FTS5 search, `ON CONFLICT`, `RETURNING`, and 151 forward migrations. Polybase is
a single-owner, key-prefix document store with conditional single-key writes and atomic CLI/stdio
batches, but no SQL, joins, schema, triggers, or multi-key transactions through its HTTP SDK.

This page records what was tested, where the models fit, and the migration path I recommend. A
rehearsal tool lives in [`integrations/polybase`](../integrations/polybase).

## What was evaluated

- Polybase 1.0.0 "Project Cerberus" Linux x86-64 evaluation build, verified against its published
  SHA-256, run as a loopback console on port 7340.
- `@polymathbase/polybase-client@0.8.3` (MIT) from npm.
- A copy of this instance's `statev2.sqlite`: 4.5 MB, 72 tables, 205 indexes, 13 triggers, 683
  orchestration events, 25 pairing links, 32 client sessions.

Measured on the console (loopback, no tuning):

| Check                     | Result                                                                |
| ------------------------- | --------------------------------------------------------------------- |
| Conditional create/write  | works; revision tokens are returned even for absent keys              |
| Stale revision            | `409` after a newer commit, as documented                             |
| Two writers, one revision | exactly one commit succeeds; the other gets `409`                     |
| Prefix scan               | works; pages with cursors                                             |
| JSON equality filter      | works via a `json` predicate                                          |
| Whole-word text search    | works, but no ranking, snippets, or phrase/boolean query language     |
| Atomic multi-key batch    | works through the CLI (`polybase batch`); not exposed by the HTTP SDK |
| Durability                | values and batches survived a console restart                         |
| Read latency              | ~2.7 ms average over 50 loopback reads                                |

The client passes keys and values as hex bytes, enforces a 128 KiB request bound and an 8 MiB
response bound, and times out requests after five seconds. Writes are never retried automatically;
a timed-out write may still commit, so every write path needs reconciliation.

## Where T3's persistence does not fit

| T3 need                | SQLite today                                         | Polybase                                                                              |
| ---------------------- | ---------------------------------------------------- | ------------------------------------------------------------------------------------- |
| Schema and migrations  | 151 migrations, 72 tables, 205 indexes               | No schema; no migration engine. The application owns every shape and upgrade.         |
| Joins and aggregates   | 599 source files contain `JOIN`                      | None. Joins and counts move to the client or denormalized projections.                |
| Message search         | FTS5 (ranking, snippets, triggers)                   | Prefix-scoped whole-word search only; no BM25 ranking or snippets.                    |
| Multi-row transactions | `BEGIN`/`COMMIT`, `ON CONFLICT`, `RETURNING`         | Single-key conditional writes; atomic batches only through CLI/stdio.                 |
| Event sequencing       | strict per-stream sequence, command receipts, replay | Event records can be stored, but the sequence/append protocol must be rebuilt on CAS. |
| Projections            | SQL upserts into 30+ projection tables               | Every projection update becomes read-modify-write with client-side indexes.           |
| Deployment             | one embedded file, multi-process reads, WAL          | One owner process per directory; loopback only; no HA or multi-process access.        |
| Backups                | `.backup`/VACUUM, well-understood ops                | Own snapshot/backup/verify tools and retention/compaction rules.                      |

The data volume here is tiny, so size is not the problem. The problem is query semantics and the
number of invariants encoded in SQL. A mechanical translation of 246 SQL sites would produce a
slower, less safe store, not a cheaper one.

## What Polybase fits well

- **Auth records**: pairing links and client sessions are small JSON documents keyed by ID, listed
  by prefix, and consumed with a conditional write. The rehearsal copied all 25 links and 32
  sessions into Polybase and read them back byte-for-byte.
- **Event archive / audit**: append-only event documents keyed by stream and sequence, with
  snapshots and retained history, are a natural fit. This can be added beside SQLite without
  changing query paths.
- **Artifacts and large blobs**: values are bytes; attachments and binary outputs can live under a
  separate prefix.
- **A future KV-native persistence layer**: if projections are redesigned around per-thread
  documents, Polybase's snapshots, historical reads, and live queries are attractive.

## Options and effort

1. **Archive events to Polybase (recommended first step).** Dual-write committed orchestration
   events to an embedded `polybase-stdio` sidecar, with a parity checker. SQLite remains the source
   of truth. Roughly 2-4 days including failure handling; no user-visible risk if the sink is
   allowed to lag.
2. **Pilot auth on Polybase.** Implement `AuthPairingLinks` and `AuthSessions` against Polybase
   behind a flag, using single-key CAS for consumption and the stdio batch for multi-record
   changes. 1-2 weeks with security review, revocation tests, and a dual-read parity harness.
   SQLite still serves the rest.
3. **New persistence v3.** KV-native events, thread documents, search index, and projection
   checkpoints, with a migration from SQLite. 6-10 weeks of focused work and a long regression
   tail; needs a compatibility window with both stores.
4. **Full removal of SQLite.** Months, not days. Only sensible after options 2 and 3 prove parity,
   and after Polybase supports the deployment model this server needs (multi-process access or a
   clear single-writer topology, TLS/auth for anything non-loopback, and production licensing).

## Operational and licensing notes

- The 1.0.0 build is an **evaluation preview** with its own license; personal/internal evaluation
  is allowed, production and commercial redistribution are outside those terms. This instance
  would need terms from the Polybase owner before production use.
- The console is loopback-only, has no authentication/TLS, and one process owns the directory.
  A server integration should embed `polybase-stdio` rather than expose the console.
- The evaluation package covers Linux x86-64 and Apple Silicon macOS only.
- There is no encryption at rest beyond the filesystem. Pairing credentials and session records
  must be treated as secrets, exactly as they are in SQLite today.

## Recommendation

Keep SQLite as the source of truth for this release. If the goal is to dogfood Polybase, start
with the **event archive** or the **auth pilot**, both of which leave the relational core intact
and can be validated against the existing database. A wholesale replacement is a persistence
rewrite, and it should be planned as such rather than attempted as a storage swap.
