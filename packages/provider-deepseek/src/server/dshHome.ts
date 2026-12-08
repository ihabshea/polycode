// @effect-diagnostics nodeBuiltinImport:off
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import type { DeepSeekSettings } from "../settings.ts";
import { readCustomModelEntries } from "@t3tools/shared/model";
import { DSH_USAGE_BRIDGE_SOURCE } from "./usageBridgePlugin.ts";

/** The credential reference the managed profile uses, so a stray stored key cannot outrank Polycode's. */
export const T3_DEEPSEEK_API_KEY_ENV = "T3_DEEPSEEK_API_KEY";

const PROFILE_BUNDLES = ["@deepseek-ai/dsh-base", "@deepseek-ai/dsh-acp-app"] as const;
const MANAGED_MARKER = "# Managed by Polycode's DeepSeek provider. Local edits are overwritten.\n";
const USAGE_BRIDGE_PACKAGE = "dsh-usage-bridge";

export interface DeepSeekDshLayout {
  /** Instance root inside Polycode's state directory. */
  readonly root: string;
  /** `DSH_HOME`: profiles, sessions, and credentials for this instance. */
  readonly home: string;
  /** The `acp` profile the harness boots. */
  readonly profileDir: string;
  /** The JSONL file the usage bridge appends to. */
  readonly usageLog: string;
}

export interface DeepSeekDshLayoutInput {
  readonly settings: Pick<DeepSeekSettings, "dshHome">;
  readonly stateDir: string;
  readonly instanceId: string;
  /** The server's home directory, after `expandHomePath` resolved the setting. */
  readonly resolvedHomeOverride: string | null;
}

/** Resolve every path the provider owns for one instance. */
export function resolveDeepSeekDshLayout(input: DeepSeekDshLayoutInput): DeepSeekDshLayout {
  const root =
    input.resolvedHomeOverride !== null && input.resolvedHomeOverride.trim().length > 0
      ? NodePath.resolve(input.resolvedHomeOverride.trim())
      : NodePath.join(input.stateDir, "deepseek", input.instanceId);
  const home = NodePath.join(root, "home");
  return {
    root,
    home,
    profileDir: NodePath.join(home, "profiles", "acp"),
    usageLog: NodePath.join(root, "usage.jsonl"),
  };
}

function writeIfChanged(path: string, content: string): void {
  try {
    if (NodeFS.readFileSync(path, "utf8") === content) return;
  } catch {
    // Missing file: write it.
  }
  NodeFS.mkdirSync(NodePath.dirname(path), { recursive: true });
  const temporary = `${path}.t3-tmp`;
  NodeFS.writeFileSync(temporary, content, "utf8");
  NodeFS.renameSync(temporary, path);
}

/** JSON is valid YAML, so a generated value can never be read as a YAML tag. */
const yamlString = (value: string): string => JSON.stringify(value);

interface CatalogEntry {
  readonly id: string;
  readonly name?: string;
}

/**
 * The model catalog the harness should know about. Empty means "keep the
 * harness default", which is what preserves live `/models` discovery on the
 * official endpoint: an explicit catalog disables that follow.
 */
function catalogEntries(settings: DeepSeekSettings): ReadonlyArray<CatalogEntry> {
  const custom = readCustomModelEntries(settings.customModels);
  const entries = new Map<string, CatalogEntry>();
  const defaultModel = settings.model.trim();
  if (defaultModel.length > 0) entries.set(defaultModel, { id: defaultModel });
  for (const entry of custom) {
    entries.set(entry.slug, {
      id: entry.slug,
      ...(entry.name !== entry.slug ? { name: entry.name } : {}),
    });
  }
  return [...entries.values()];
}

/** Build the profile patch that configures the DeepSeek route and the usage bridge. */
export function buildDeepSeekProfilePatch(settings: DeepSeekSettings): string {
  const lines: Array<string> = [MANAGED_MARKER.trimEnd()];
  const routeConfig: Array<string> = [];
  const baseUrl = settings.baseUrl.trim();
  if (baseUrl.length > 0) routeConfig.push(`    baseURL: ${yamlString(baseUrl)}`);
  const apiKey = typeof settings.apiKey === "string" ? settings.apiKey.trim() : "";
  if (apiKey.length > 0) {
    routeConfig.push(`    apiKeyEnv: ${yamlString(T3_DEEPSEEK_API_KEY_ENV)}`);
  }
  const catalog = catalogEntries(settings);
  // An explicit catalog stops the official `/models` follow, so only pin one
  // when the deployment really named models to add.
  if (catalog.length > 0) {
    routeConfig.push(`    models: ${JSON.stringify(catalog.map((entry) => ({ ...entry })))}`);
  }
  if (routeConfig.length > 0) {
    lines.push("- id: llm-deepseek", "  config:", ...routeConfig);
  }
  if (settings.model.trim().length > 0) {
    lines.push(
      "- id: acp",
      "  config:",
      '    provider: "deepseek-official"',
      `    model: ${yamlString(settings.model.trim())}`,
    );
  }
  lines.push(
    "- insert:",
    `    - id: t3-usage-bridge`,
    `      name: ${yamlString(USAGE_BRIDGE_PACKAGE)}`,
  );
  return `${lines.join("\n")}\n`;
}

const PROFILE_PACKAGE = `${JSON.stringify(
  {
    name: "dsh-profile-acp",
    private: true,
    dependencies: {},
    dsh: { profile: { bundles: [...PROFILE_BUNDLES] } },
  },
  null,
  2,
)}\n`;

const CORDIS_ROOT = "# dsh profile root - composed from the bundles in package.json.\n[]\n";
const PNPM_WORKSPACE = "packages:\n  - .\n\nnodeLinker: hoisted\nautoInstallPeers: false\n";

/**
 * Create or refresh the managed harness home. Idempotent and safe to call on
 * every session start: files are rewritten only when their content changed.
 */
export function ensureDeepSeekDshHome(layout: DeepSeekDshLayout, settings: DeepSeekSettings): void {
  NodeFS.mkdirSync(layout.profileDir, { recursive: true });
  writeIfChanged(NodePath.join(layout.profileDir, "package.json"), PROFILE_PACKAGE);
  writeIfChanged(NodePath.join(layout.profileDir, "cordis.yml"), CORDIS_ROOT);
  writeIfChanged(NodePath.join(layout.profileDir, "pnpm-workspace.yaml"), PNPM_WORKSPACE);
  writeIfChanged(
    NodePath.join(layout.profileDir, "cordis.patch.yml"),
    buildDeepSeekProfilePatch(settings),
  );
  const pluginDir = NodePath.join(layout.profileDir, "node_modules", USAGE_BRIDGE_PACKAGE);
  NodeFS.mkdirSync(pluginDir, { recursive: true });
  writeIfChanged(
    NodePath.join(pluginDir, "package.json"),
    `${JSON.stringify(
      {
        name: USAGE_BRIDGE_PACKAGE,
        version: "1.0.0",
        private: true,
        type: "module",
        main: "index.js",
        exports: { ".": "./index.js" },
      },
      null,
      2,
    )}\n`,
  );
  writeIfChanged(NodePath.join(pluginDir, "index.js"), DSH_USAGE_BRIDGE_SOURCE);
  if (!NodeFS.existsSync(layout.usageLog)) {
    NodeFS.mkdirSync(NodePath.dirname(layout.usageLog), { recursive: true });
    NodeFS.writeFileSync(layout.usageLog, "", "utf8");
  }
}

/**
 * Read the sidecar synchronously. The harness writes the final record for a
 * turn before its ACP prompt response is sent, so the prompt path can read the
 * file at settlement without waiting.
 */
export function readUsageLog(path: string): string | null {
  try {
    return NodeFS.readFileSync(path, "utf8");
  } catch {
    return null;
  }
}
