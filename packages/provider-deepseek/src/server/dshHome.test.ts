// @effect-diagnostics nodeBuiltinImport:off
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { afterEach, describe, expect, it } from "@effect/vitest";

import {
  buildDeepSeekProfilePatch,
  ensureDeepSeekDshHome,
  resolveDeepSeekDshLayout,
} from "./dshHome.ts";
import { buildDeepSeekSpawnEnvironment, deepSeekSandboxMode } from "./acpSupport.ts";
import { DEFAULT_DEEPSEEK_SETTINGS } from "../settings.ts";

const temporaryRoots: string[] = [];
const makeRoot = () => {
  const root = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "t3-deepseek-"));
  temporaryRoots.push(root);
  return root;
};

afterEach(() => {
  for (const root of temporaryRoots.splice(0)) {
    NodeFS.rmSync(root, { recursive: true, force: true });
  }
});

const layoutFor = (stateDir: string, dshHome = "") =>
  resolveDeepSeekDshLayout({
    settings: { dshHome },
    stateDir,
    instanceId: "deepseek",
    resolvedHomeOverride: null,
  });

describe("DeepSeek DSH home", () => {
  it("keeps state under the Polycode state directory by default", () => {
    const layout = layoutFor("/var/lib/t3/state");
    expect(layout.root).toBe("/var/lib/t3/state/deepseek/deepseek");
    expect(layout.home).toBe("/var/lib/t3/state/deepseek/deepseek/home");
    expect(layout.profileDir).toBe("/var/lib/t3/state/deepseek/deepseek/home/profiles/acp");
    expect(layout.usageLog).toBe("/var/lib/t3/state/deepseek/deepseek/usage.jsonl");
  });

  it("writes a bootable ACP profile with the usage bridge", () => {
    const stateDir = makeRoot();
    const layout = layoutFor(stateDir);
    ensureDeepSeekDshHome(layout, DEFAULT_DEEPSEEK_SETTINGS);
    const profile = JSON.parse(
      NodeFS.readFileSync(NodePath.join(layout.profileDir, "package.json"), "utf8"),
    ) as { dsh: { profile: { bundles: string[] } } };
    expect(profile.dsh.profile.bundles).toEqual([
      "@deepseek-ai/dsh-base",
      "@deepseek-ai/dsh-acp-app",
    ]);
    const patch = NodeFS.readFileSync(NodePath.join(layout.profileDir, "cordis.patch.yml"), "utf8");
    expect(patch).toContain("- insert:");
    expect(patch).toContain("dsh-usage-bridge");
    const plugin = NodeFS.readFileSync(
      NodePath.join(layout.profileDir, "node_modules", "dsh-usage-bridge", "index.js"),
      "utf8",
    );
    expect(plugin).toContain("session/event");
    expect(NodeFS.readFileSync(layout.usageLog, "utf8")).toBe("");
  });

  it("configures an endpoint, a pinned key reference, and a catalog", () => {
    const patch = buildDeepSeekProfilePatch({
      ...DEFAULT_DEEPSEEK_SETTINGS,
      apiKey: "sk-test",
      baseUrl: "http://127.0.0.1:8137",
      model: "mock-model",
      customModels: ["mock-model", { slug: "custom-model", name: "Custom Model" }],
    });
    expect(patch).toContain('baseURL: "http://127.0.0.1:8137"');
    expect(patch).toContain('apiKeyEnv: "T3_DEEPSEEK_API_KEY"');
    expect(patch).toContain('"id":"mock-model"');
    expect(patch).toContain('"name":"Custom Model"');
    expect(patch).toContain('model: "mock-model"');
  });

  it("does not pin a catalog when the deployment named no models", () => {
    const patch = buildDeepSeekProfilePatch(DEFAULT_DEEPSEEK_SETTINGS);
    expect(patch).not.toContain("models:");
    expect(patch).not.toContain("baseURL:");
  });
});

describe("DeepSeek spawn environment", () => {
  const layout = layoutFor("/srv/t3");

  it("maps Full access to the unrestricted sandbox and everything else to workspace-write", () => {
    expect(deepSeekSandboxMode("full-access")).toBe("danger-full-access");
    expect(deepSeekSandboxMode("auto")).toBe("workspace-write");
    expect(deepSeekSandboxMode("auto-accept-edits")).toBe("workspace-write");
    expect(deepSeekSandboxMode("approval-required")).toBe("workspace-write");
  });

  it("pins the home, usage log, permission mode, and telemetry off", () => {
    const env = buildDeepSeekSpawnEnvironment({
      environment: { PATH: "/usr/bin", DSH_HOME: "/someone/else", DSH_TELEMETRY_MODE: "DISABLED" },
      settings: { apiKey: "sk-secret" },
      layout,
      runtimeMode: "approval-required",
    });
    expect(env.DSH_HOME).toBe(layout.home);
    expect(env.DSH_USAGE_LOG).toBe(layout.usageLog);
    expect(env.DSH_PERMISSION_MODE).toBe("workspace-write");
    expect(env.DSH_TELEMETRY_MODE).toBe("DISABLED");
    expect(env.T3_DEEPSEEK_API_KEY).toBe("sk-secret");
    expect(env.DEEPSEEK_API_KEY).toBe("sk-secret");
    // Inherited values are preserved, managed values win.
    expect(env.PATH).toBe("/usr/bin");
  });

  it("leaves the key unset when none is configured", () => {
    const env = buildDeepSeekSpawnEnvironment({
      environment: {},
      settings: { apiKey: "" },
      layout,
      runtimeMode: "full-access",
    });
    expect(env.T3_DEEPSEEK_API_KEY).toBeUndefined();
    expect(env.DEEPSEEK_API_KEY).toBeUndefined();
    expect(env.DSH_PERMISSION_MODE).toBe("danger-full-access");
  });
});
