#!/usr/bin/env node
/**
 * Live DeepSeek verification: one real turn through the harness, then the reply,
 * model, and persisted token buckets it actually observed. Needs DEEPSEEK_API_KEY;
 * exits non-zero when no provider-reported usage reaches T3 Code.
 */
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeHttp from "node:http";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeSqlite from "node:sqlite";

const ROOT = NodePath.resolve(import.meta.dirname, "../..");
const BIN = NodePath.join(ROOT, "apps/server/dist/bin.mjs");
const API_KEY = process.env.DEEPSEEK_API_KEY?.trim() ?? "";
const MODEL = process.env.DEEPSEEK_LIVE_MODEL?.trim() || "default";

if (API_KEY.length === 0) {
  console.error("DEEPSEEK_API_KEY is not set. A live check needs a real key; nothing was run.");
  process.exit(2);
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

function run(command, args, env) {
  return new Promise((resolve) => {
    const child = NodeChildProcess.spawn(command, args, {
      env: { ...process.env, ...env },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => (stdout += chunk));
    child.stderr.on("data", (chunk) => (stderr += chunk));
    const timer = setTimeout(() => child.kill("SIGKILL"), 600_000);
    child.on("exit", (code) => {
      clearTimeout(timer);
      resolve({ code, stdout, stderr });
    });
  });
}

async function waitForHealth(baseUrl) {
  const deadline = Date.now() + 120_000;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(`${baseUrl}/.well-known/t3/environment`, {
        signal: AbortSignal.timeout(2_000),
      });
      if (response.status === 200) return true;
    } catch {
      // Not up yet.
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  return false;
}

const redact = (text) => text.split(API_KEY).join("<redacted>");

async function main() {
  const dsh = findDsh();
  if (dsh === undefined) {
    console.error("dsh is not installed; install @deepseek-ai/dsh or set T3_DSH_BINARY.");
    process.exit(2);
  }
  if (!NodeFS.existsSync(BIN)) {
    console.error("The server bundle is missing; run `pnpm --filter t3 build:bundle` first.");
    process.exit(2);
  }
  const root = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "polymath-live-"));
  const workspace = NodePath.join(root, "workspace");
  const home = NodePath.join(root, "home");
  NodeFS.mkdirSync(workspace, { recursive: true });
  NodeFS.mkdirSync(NodePath.join(home, "userdata"), { recursive: true });
  NodeFS.writeFileSync(NodePath.join(workspace, "README.md"), "# live check\n");
  const gitInit = NodeChildProcess.spawn("git", ["init", "-q", "."], { cwd: workspace });
  await new Promise((resolve) => gitInit.on("exit", resolve));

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
              baseUrl: process.env.DEEPSEEK_BASE_URL?.trim() ?? "",
              model: MODEL === "default" ? "" : MODEL,
              customModels: MODEL === "default" ? [] : [MODEL],
              dshHome: "",
            },
          },
        },
      },
      null,
      2,
    )}\n`,
  );

  const port = await freePort();
  const baseUrl = `http://127.0.0.1:${port}`;
  const env = { T3CODE_HOME: home, T3CODE_LOG_LEVEL: "Warn" };
  const server = NodeChildProcess.spawn(
    process.execPath,
    [BIN, "serve", "--host", "127.0.0.1", "--port", String(port)],
    { cwd: workspace, env: { ...process.env, ...env }, stdio: ["ignore", "pipe", "pipe"] },
  );
  let serverLog = "";
  server.stdout.on("data", (chunk) => (serverLog += chunk));
  server.stderr.on("data", (chunk) => (serverLog += chunk));
  const stop = async () => {
    if (server.exitCode !== null) return;
    server.kill("SIGTERM");
    await new Promise((resolve) => {
      const timer = setTimeout(() => {
        server.kill("SIGKILL");
        resolve();
      }, 15_000);
      server.on("exit", () => {
        clearTimeout(timer);
        resolve();
      });
    });
  };

  try {
    const healthy = await waitForHealth(baseUrl);
    if (!healthy) {
      console.error(redact(serverLog.slice(-3000)));
      throw new Error("server did not become healthy");
    }
    await run(process.execPath, [BIN, "project", "add", workspace], env);
    const started = await run(
      process.execPath,
      [
        BIN,
        "thread",
        "start",
        workspace,
        "Create a file named LIVE-CHECK.txt whose only content is OK, then read it back and tell me exactly what it contains.",
        "--provider",
        "deepseek",
        "--model",
        MODEL,
        "--title",
        "Live DeepSeek check",
        "--wait",
        "--json",
      ],
      env,
    );
    let result = null;
    try {
      result = JSON.parse(started.stdout.slice(started.stdout.indexOf("{")));
    } catch {
      console.error(redact(started.stderr.slice(-3000)));
      throw new Error("the thread did not return JSON");
    }
    if (result.status !== "completed") {
      console.error(redact(JSON.stringify(result)));
      throw new Error(`live turn failed: ${result.error ?? result.status}`);
    }
    console.log(`Reply: ${String(result.reply).slice(0, 400)}`);
    const created = NodeFS.existsSync(NodePath.join(workspace, "LIVE-CHECK.txt"));
    console.log(`File created by the agent's tool: ${created ? "yes" : "no"}`);

    const database = new NodeSqlite.DatabaseSync(NodePath.join(home, "userdata/statev2.sqlite"), {
      readOnly: true,
    });
    const turns = database
      .prepare("select payload_json from orchestration_v2_projection_provider_turns")
      .all()
      .map((row) => JSON.parse(row.payload_json));
    database.close();
    const reported = turns.filter((turn) => turn.turnTokenUsage?.usageStatus === "complete");
    if (reported.length === 0) {
      console.error("No provider-reported token usage reached the turn projection.");
      process.exitCode = 1;
      return;
    }
    const usage = reported[0].turnTokenUsage;
    console.log("Provider-reported usage:");
    console.log(`  model: ${(usage.models ?? []).join(", ") || "(unreported)"}`);
    console.log(
      `  input: ${usage.inputTokens ?? 0} (cached ${usage.cachedInputTokens ?? 0}, cache write ${usage.cacheCreationTokens ?? 0})`,
    );
    console.log(`  output: ${usage.outputTokens ?? 0} (reasoning ${usage.reasoningTokens ?? 0})`);
    const sidecar = NodePath.join(home, "userdata/deepseek/deepseek/usage.jsonl");
    const requests = NodeFS.existsSync(sidecar)
      ? NodeFS.readFileSync(sidecar, "utf8")
          .split("\n")
          .filter(Boolean)
          .map((line) => JSON.parse(line))
          .filter((record) => record.kind === "request")
      : [];
    console.log(`Request records: ${requests.length}`);
    if (requests.length === 0 || (usage.inputTokens ?? 0) <= 0) process.exitCode = 1;
  } finally {
    await stop();
    NodeFS.rmSync(root, { recursive: true, force: true });
  }
}

main().catch((error) => {
  console.error(redact(String(error?.stack ?? error)));
  process.exitCode = 1;
});
