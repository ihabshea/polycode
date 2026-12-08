#!/usr/bin/env node
/**
 * End-to-end acceptance: a disposable repository with two real bugs, a mock
 * DeepSeek Messages API, the built server, and one complete agentic workflow
 * through the real CLI, provider, ACP, harness tools, and persistence. Then
 * restoration, concurrency, usage persistence, and auth regressions.
 */
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeHttp from "node:http";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeSqlite from "node:sqlite";

import { createMockDeepSeek } from "../deepseek-mock/server.mjs";

const ROOT = NodePath.resolve(import.meta.dirname, "../..");
const BIN = NodePath.join(ROOT, "apps/server/dist/bin.mjs");
const SCENARIO = NodePath.join(import.meta.dirname, "agentic-workflow.mjs");
const API_KEY = "mock-deepseek-key";
const MODEL = "mock-model";
const PROMPT =
  "Investigate the failing tests in this repository, fix the implementation, and run the tests until they pass.";

const checks = [];
const failures = [];
function check(name, condition, detail = "") {
  const ok = Boolean(condition);
  checks.push({ name, ok, detail });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? ` — ${detail}` : ""}`);
  if (!ok) failures.push({ name, detail });
}

function freePort() {
  return new Promise((resolve, reject) => {
    const server = NodeHttp.createServer();
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      const port = typeof address === "object" && address !== null ? address.port : 0;
      server.close(() => resolve(port));
    });
    server.on("error", reject);
  });
}

function findDsh() {
  if (process.env.T3_DSH_BINARY) return process.env.T3_DSH_BINARY;
  const candidates = [
    ...(process.env.PATH ?? "").split(":").map((dir) => NodePath.join(dir, "dsh")),
    NodePath.join(NodeOS.homedir(), ".nvm/versions/node/v22.23.5/bin/dsh"),
  ];
  return candidates.find((candidate) => {
    try {
      NodeFS.accessSync(candidate, NodeFS.constants.X_OK);
      return true;
    } catch {
      return false;
    }
  });
}

function run(command, args, options = {}) {
  return new Promise((resolve) => {
    const child = NodeChildProcess.spawn(command, args, {
      cwd: options.cwd ?? ROOT,
      env: { ...process.env, ...options.env },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => (stdout += chunk));
    child.stderr.on("data", (chunk) => (stderr += chunk));
    const timer = setTimeout(() => child.kill("SIGKILL"), options.timeoutMs ?? 180_000);
    child.on("exit", (code, signal) => {
      clearTimeout(timer);
      resolve({ code, signal, stdout, stderr });
    });
  });
}

async function waitForHealth(baseUrl, timeoutMs = 120_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(`${baseUrl}/.well-known/t3/environment`);
      if (response.status === 200) return true;
    } catch {
      // Not listening yet.
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  return false;
}

function writeDemoRepository(directory) {
  NodeFS.mkdirSync(NodePath.join(directory, "src"), { recursive: true });
  NodeFS.mkdirSync(NodePath.join(directory, "test"), { recursive: true });
  NodeFS.writeFileSync(
    NodePath.join(directory, "package.json"),
    `${JSON.stringify({ name: "t3-deepseek-demo", private: true, type: "module", scripts: { test: "node --test" } }, null, 2)}\n`,
  );
  NodeFS.writeFileSync(
    NodePath.join(directory, "src/math.js"),
    "export function add(a, b) {\n  return a - b;\n}\n\nexport function multiply(a, b) {\n  return a + b;\n}\n",
  );
  NodeFS.writeFileSync(
    NodePath.join(directory, "test/math.test.js"),
    'import assert from "node:assert/strict";\nimport { test } from "node:test";\n\nimport { add, multiply } from "../src/math.js";\n\ntest("add adds two numbers", () => {\n  assert.equal(add(2, 3), 5);\n});\n\ntest("multiply multiplies two numbers", () => {\n  assert.equal(multiply(2, 3), 6);\n});\n',
  );
  return run("git", ["init", "-q", "."], { cwd: directory })
    .then(() => run("git", ["add", "-A"], { cwd: directory }))
    .then(() =>
      run(
        "git",
        [
          "-c",
          "user.email=e2e@example.com",
          "-c",
          "user.name=e2e",
          "commit",
          "-qm",
          "failing arithmetic",
        ],
        { cwd: directory },
      ),
    );
}

async function main() {
  const dsh = findDsh();
  check(
    "DeepSeek Harness binary is available",
    dsh !== undefined,
    dsh ?? "install @deepseek-ai/dsh",
  );
  if (dsh === undefined) return finish();
  check("Built server bundle exists", NodeFS.existsSync(BIN), BIN);
  if (!NodeFS.existsSync(BIN)) return finish();

  const root = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "polymath-e2e-"));
  const workspace = NodePath.join(root, "workspace");
  const home = NodePath.join(root, "home");
  NodeFS.mkdirSync(workspace, { recursive: true });
  NodeFS.mkdirSync(NodePath.join(home, "userdata"), { recursive: true });
  await writeDemoRepository(workspace);

  const port = await freePort();
  const mockPort = await freePort();
  const baseUrl = `http://127.0.0.1:${port}`;
  const mock = createMockDeepSeek({ port: mockPort, apiKey: API_KEY, scenario: SCENARIO });
  await mock.listen();

  NodeFS.writeFileSync(
    NodePath.join(home, "userdata/settings.json"),
    `${JSON.stringify(
      {
        providerInstances: {
          deepseek: {
            driver: "deepseek",
            displayName: "DeepSeek",
            enabled: true,
            usageAccess: "allowed",
            config: {
              enabled: true,
              binaryPath: dsh,
              apiKey: API_KEY,
              baseUrl: `http://127.0.0.1:${mockPort}`,
              model: MODEL,
              customModels: [MODEL],
              dshHome: "",
            },
          },
        },
      },
      null,
      2,
    )}\n`,
  );

  const env = { T3CODE_HOME: home, T3CODE_LOG_LEVEL: "Warn" };
  const startServer = () => {
    const child = NodeChildProcess.spawn(
      process.execPath,
      [BIN, "serve", "--host", "127.0.0.1", "--port", String(port)],
      { cwd: workspace, env: { ...process.env, ...env }, stdio: ["ignore", "pipe", "pipe"] },
    );
    let log = "";
    child.stdout.on("data", (chunk) => (log += chunk));
    child.stderr.on("data", (chunk) => (log += chunk));
    return { child, log: () => log };
  };
  const stopServer = async (server) => {
    if (server.child.exitCode !== null) return;
    server.child.kill("SIGTERM");
    await new Promise((resolve) => {
      const timer = setTimeout(() => {
        server.child.kill("SIGKILL");
        resolve();
      }, 15_000);
      server.child.on("exit", () => {
        clearTimeout(timer);
        resolve();
      });
    });
  };

  let server = startServer();
  let serverReady = await waitForHealth(baseUrl);
  check("Server starts and serves the liveness endpoint", serverReady);
  if (!serverReady) {
    console.error(server.log().slice(-2000));
    await stopServer(server);
    await mock.close();
    return finish();
  }

  const mintPairing = async () => {
    const result = await run(
      process.execPath,
      [BIN, "auth", "pairing", "create", "--json", "--ttl", "1h"],
      { env },
    );
    try {
      return JSON.parse(result.stdout.slice(result.stdout.indexOf("{"))).credential;
    } catch {
      return null;
    }
  };
  const pairing = await mintPairing();
  check("Pairing token can be minted", typeof pairing === "string" && pairing.length > 0);

  console.log("== adding the workspace as a project");
  const project = await run(process.execPath, [BIN, "project", "add", workspace], { env });
  check(
    "Project can be added non-interactively",
    project.code === 0 || /already exists/i.test(project.stderr),
    project.stderr.slice(0, 160),
  );

  console.log("== running the agentic workflow");
  const thread = await run(
    process.execPath,
    [
      BIN,
      "thread",
      "start",
      workspace,
      PROMPT,
      "--provider",
      "deepseek",
      "--model",
      MODEL,
      "--title",
      "E2E fix arithmetic",
      "--wait",
      "--json",
    ],
    { env, timeoutMs: 240_000 },
  );
  let threadResult = null;
  try {
    threadResult = JSON.parse(thread.stdout.slice(thread.stdout.indexOf("{")));
  } catch {
    // Reported by the checks below.
  }
  check(
    "Agent turn completes",
    threadResult?.status === "completed",
    threadResult?.error ? String(threadResult.error) : `status=${threadResult?.status}`,
  );
  const reply = String(threadResult?.reply ?? "");
  check(
    "Agent reports the verified fix",
    /pass 2/.test(reply) && /fail 0/.test(reply) && /src\/math\.js/.test(reply),
    reply.slice(0, 120),
  );
  const diff = await run("git", ["diff"], { cwd: workspace });
  check(
    "Agent edited both bugs through tools",
    /return a \+ b;/.test(diff.stdout) && /return a \* b;/.test(diff.stdout),
  );
  const tests = await run("npm", ["test"], { cwd: workspace });
  check("Repository test suite passes", /fail 0/.test(tests.stdout) && /pass 2/.test(tests.stdout));
  check(
    "The mock model served the whole workflow",
    mock.requestCount >= 6,
    `${mock.requestCount} requests`,
  );

  console.log("== checking usage");
  const usageLog = NodePath.join(home, "userdata/deepseek/deepseek/usage.jsonl");
  const usageLines = NodeFS.existsSync(usageLog)
    ? NodeFS.readFileSync(usageLog, "utf8")
        .split("\n")
        .filter(Boolean)
        .map((line) => JSON.parse(line))
    : [];
  const requests = usageLines.filter((record) => record.kind === "request");
  check(
    "Usage sidecar records every model request",
    requests.length === mock.requestCount,
    `${requests.length} records`,
  );
  check(
    "Usage sidecar carries cache and reasoning buckets",
    requests.some((record) => (record.usage.cacheReadTokens ?? 0) > 0) &&
      requests.some((record) => (record.usage.cacheWriteTokens ?? 0) > 0),
  );
  check(
    "Usage sidecar carries per-request latency",
    requests.every((record) => typeof record.durationMs === "number" && record.durationMs >= 0),
  );

  const queryTurns = () => {
    const database = new NodeSqlite.DatabaseSync(NodePath.join(home, "userdata/statev2.sqlite"), {
      readOnly: true,
    });
    try {
      return database
        .prepare("select payload_json from orchestration_v2_projection_provider_turns")
        .all()
        .map((row) => JSON.parse(row.payload_json));
    } finally {
      database.close();
    }
  };
  const turns = queryTurns();
  const reported = turns.filter((turn) => turn.turnTokenUsage?.usageStatus === "complete");
  check(
    "T3 Code persisted provider-reported turn usage",
    reported.length >= 1,
    `${reported.length} turns`,
  );
  const reportedUsage = reported[0]?.turnTokenUsage ?? {};
  check(
    "Persisted usage has input, output, and cache buckets",
    (reportedUsage.inputTokens ?? 0) > 0 &&
      (reportedUsage.outputTokens ?? 0) > 0 &&
      (reportedUsage.cachedInputTokens ?? 0) > 0,
    JSON.stringify(reportedUsage).slice(0, 160),
  );
  check(
    "Persisted usage names the executed model",
    JSON.stringify(reportedUsage.models ?? []).includes(MODEL),
  );

  console.log("== restarting the server");
  const threadId = String(threadResult?.threadId ?? "");
  await stopServer(server);
  server = startServer();
  serverReady = await waitForHealth(baseUrl);
  check("Server restarts on the same data directory", serverReady);
  const shown = await run(
    process.execPath,
    [BIN, "thread", "show", threadId, "--json", "--messages", "20"],
    { env },
  );
  check(
    "Thread survives the restart",
    shown.code === 0 && shown.stdout.includes("pass 2"),
    shown.stderr.slice(0, 120),
  );
  check("Usage survives the restart", queryTurns().length >= turns.length);

  console.log("== running concurrent sessions");
  mock.requests.length = 0;
  const concurrent = await Promise.all([
    run(
      process.execPath,
      [
        BIN,
        "thread",
        "start",
        workspace,
        PROMPT,
        "--provider",
        "deepseek",
        "--model",
        MODEL,
        "--title",
        "E2E concurrent A",
        "--wait",
        "--json",
      ],
      { env, timeoutMs: 240_000 },
    ),
    run(
      process.execPath,
      [
        BIN,
        "thread",
        "start",
        workspace,
        PROMPT,
        "--provider",
        "deepseek",
        "--model",
        MODEL,
        "--title",
        "E2E concurrent B",
        "--wait",
        "--json",
      ],
      { env, timeoutMs: 240_000 },
    ),
  ]);
  const concurrentResults = concurrent.map((result) => {
    try {
      return JSON.parse(result.stdout.slice(result.stdout.indexOf("{")));
    } catch {
      return null;
    }
  });
  check(
    "Two concurrent DeepSeek threads both complete",
    concurrentResults.every((result) => result?.status === "completed"),
    concurrentResults.map((result) => result?.status).join(","),
  );
  const allRecords = NodeFS.readFileSync(usageLog, "utf8")
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line))
    .filter((record) => record.kind === "request");
  const sessionIds = new Set(allRecords.map((record) => record.sessionId));
  check(
    "Concurrent sessions use independent harness sessions",
    sessionIds.size >= 3,
    `${sessionIds.size} sessions`,
  );

  console.log("== checking authentication");
  const exchange = async (credential, headers = {}) => {
    const response = await fetch(`${baseUrl}/api/auth/browser-session`, {
      method: "POST",
      headers: { "content-type": "application/json", ...headers },
      body: JSON.stringify({ credential }),
      signal: AbortSignal.timeout(15_000),
    });
    return {
      status: response.status,
      cookie: response.headers.getSetCookie().find((value) => value.startsWith("t3_session_")),
    };
  };
  const first = await exchange(pairing);
  check(
    "Pairing token exchanges for a session",
    first.status === 200 && first.cookie !== undefined,
    `status=${first.status}`,
  );
  const second = await exchange(pairing);
  check("Pairing token cannot be reused", second.status !== 200, `status=${second.status}`);

  const cookieHeader = first.cookie?.split(";", 1)[0] ?? "";
  const sessionResponse = await fetch(`${baseUrl}/api/auth/session`, {
    headers: { cookie: cookieHeader, origin: baseUrl },
  });
  check("Authenticated session is accepted for its origin", sessionResponse.status === 200);
  const crossOrigin = await fetch(`${baseUrl}/api/auth/session`, {
    headers: { cookie: cookieHeader, origin: "https://evil.example" },
  });
  const crossBody = await crossOrigin.json().catch(() => ({}));
  check(
    "A foreign origin cannot reuse the session cookie",
    crossOrigin.status === 401 || crossBody.authenticated === false,
    `status=${crossOrigin.status}`,
  );
  const anonymous = await fetch(`${baseUrl}/api/auth/session`);
  const anonymousBody = await anonymous.json().catch(() => ({}));
  check(
    "Requests without a session are unauthenticated",
    anonymous.status === 401 || anonymousBody.authenticated === false,
  );

  console.log("== checking shared pairing links");
  const sharedLinkResult = await run(
    process.execPath,
    [BIN, "auth", "pairing", "create", "--uses", "2", "--ttl", "1h", "--label", "team", "--json"],
    { env },
  );
  let sharedLink = null;
  try {
    sharedLink = JSON.parse(sharedLinkResult.stdout.slice(sharedLinkResult.stdout.indexOf("{")));
  } catch {
    // Reported below.
  }
  check(
    "A shared pairing link can carry several uses",
    sharedLink?.uses === 2 && typeof sharedLink?.credential === "string",
    `uses=${sharedLink?.uses}`,
  );
  const sharedFirst = await exchange(sharedLink?.credential ?? "");
  const sharedSecond = await exchange(sharedLink?.credential ?? "");
  check(
    "Two people pair through one shared link",
    sharedFirst.status === 200 &&
      sharedSecond.status === 200 &&
      sharedFirst.cookie !== undefined &&
      sharedFirst.cookie !== sharedSecond.cookie,
    `${sharedFirst.status}/${sharedSecond.status}`,
  );
  const sharedThird = await exchange(sharedLink?.credential ?? "");
  check(
    "A shared link stops after its last use",
    sharedThird.status !== 200,
    `status=${sharedThird.status}`,
  );

  const pairingList = await run(process.execPath, [BIN, "auth", "pairing", "list", "--json"], {
    env,
  });
  check(
    "An exhausted shared link leaves the active pairings",
    !pairingList.stdout.includes(String(sharedLink?.id ?? "missing-id")),
  );

  await stopServer(server);
  await mock.close();
  NodeFS.rmSync(root, { recursive: true, force: true });
  return finish();
}

function finish() {
  const failed = checks.filter((entry) => !entry.ok);
  console.log(`\n${checks.length - failed.length}/${checks.length} checks passed`);
  if (failed.length > 0) {
    console.error(
      `\nFailures:\n${failed.map((entry) => ` - ${entry.name}${entry.detail ? `: ${entry.detail}` : ""}`).join("\n")}`,
    );
    process.exitCode = 1;
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
