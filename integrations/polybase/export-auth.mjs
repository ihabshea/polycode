#!/usr/bin/env node
/**
 * Rehearsal for a Polybase-backed auth store: copies pairing links and client
 * sessions from a SQLite snapshot into a running Polybase console.
 *
 * This does not run inside the T3 server. It exercises the record shapes and
 * the conditional-write/list primitives that a real adapter would use.
 */
import * as NodeSqlite from "node:sqlite";
import * as NodeUtil from "node:util";
import { Client, hex, unhex } from "@polymathbase/polybase-client";

const TABLES = ["auth_pairing_links", "auth_sessions"];

const { values } = NodeUtil.parseArgs({
  options: {
    sqlite: { type: "string" },
    console: { type: "string", default: "http://127.0.0.1:7340" },
    prefix: { type: "string", default: "t3/rehearsal" },
    "verify-only": { type: "boolean", default: false },
  },
});

const client = new Client(values.console);
const prefix = values.prefix.replace(/\/+$/, "");
const encoder = new TextEncoder();
const decoder = new TextDecoder();

function readRows(path) {
  const db = new NodeSqlite.DatabaseSync(path, { readOnly: true });
  try {
    return Object.fromEntries(
      TABLES.map((table) => [table, db.prepare(`SELECT * FROM ${table}`).all()]),
    );
  } finally {
    db.close();
  }
}

async function writeDocument(key, value) {
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const read = await client.readRevision(key);
    try {
      await client.writeRevision(read.revision, encoder.encode(JSON.stringify(value)));
      return;
    } catch (error) {
      if (error?.status !== 409) throw error;
    }
  }
  throw new Error(`conflict after 5 attempts: ${key}`);
}

async function listPrefix(table) {
  const rows = [];
  let cursor = null;
  for (;;) {
    const page = await client.page(
      { key_prefix: hex(`${prefix}/${table}/`), predicate: "any", value: "" },
      cursor,
      200,
    );
    rows.push(...page.rows);
    if (page.next === null || page.next === undefined) break;
    cursor = page.next;
  }
  return rows;
}

async function exportAll(sqlitePath) {
  const rowsByTable = readRows(sqlitePath);
  for (const table of TABLES) {
    const rows = rowsByTable[table];
    let written = 0;
    for (const row of rows) {
      const id =
        table === "auth_pairing_links" ? row.id : (row.session_id ?? row.sessionId ?? row.id);
      if (id === undefined || id === null) continue;
      await writeDocument(`${prefix}/${table}/${id}`, row);
      written += 1;
    }
    console.log(`${table}: ${written} documents written`);
  }
}

async function verify() {
  for (const table of TABLES) {
    const rows = await listPrefix(table);
    console.log(`${table}: ${rows.length} documents readable`);
    for (const row of rows.slice(0, 2)) {
      console.log(`  ${row.key} => ${decoder.decode(unhex(row.value)).slice(0, 120)}`);
    }
  }
}

if (values["verify-only"]) {
  await verify();
} else {
  if (values.sqlite === undefined) {
    console.error("--sqlite is required");
    process.exit(2);
  }
  await exportAll(values.sqlite);
  await verify();
}
