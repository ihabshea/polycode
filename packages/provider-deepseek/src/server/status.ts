// @effect-diagnostics nodeBuiltinImport:off
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import {
  type ModelCapabilities,
  type ProviderOptionDescriptor,
  type ServerProviderAuth,
  type ServerProviderModel,
} from "@t3tools/contracts";
import { createModelCapabilities } from "@t3tools/shared/model";
import type * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as HttpClient from "effect/http/HttpClient";
import { ChildProcess } from "effect/process";
import type * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

import {
  buildSelectOptionDescriptor,
  buildServerProvider,
  isCommandMissingCause,
  parseCliVersionResult,
  providerModelsFromSettings,
  providerProbeEnvironment,
  resolveProviderProbeTimeoutMs,
  spawnAndCollect,
  type ProviderProbeResult,
  type ServerProviderDraft,
} from "@t3tools/provider-core/server/snapshotProbe";
import { resolveSpawnCommand } from "@t3tools/shared/shell";

import type { DeepSeekSettings } from "../settings.ts";
import { DEFAULT_DEEPSEEK_BASE_URL, DEEPSEEK_DRIVER_KIND } from "../settings.ts";
import { ensureDeepSeekDshHome, type DeepSeekDshLayout } from "./dshHome.ts";
import { makeDeepSeekAcpRuntime } from "./acpSupport.ts";

const DEEPSEEK_PRESENTATION = {
  displayName: "DeepSeek",
  showInteractionModeToggle: false,
  // ACP `usage_update` carries context occupancy, so the contexts meter works.
  reportsContextWindow: true,
} as const;

const VERSION_PROBE_TIMEOUT_MS = 10_000;
const MODEL_PROBE_TIMEOUT_MS = 30_000;
const HEALTH_PROBE_TIMEOUT_MS = 8_000;
const EMPTY_CAPABILITIES: ModelCapabilities = createModelCapabilities({ optionDescriptors: [] });
const DEFAULT_MODEL_SLUG = "default";

const builtInModels: ReadonlyArray<ServerProviderModel> = [
  {
    slug: DEFAULT_MODEL_SLUG,
    name: "DeepSeek (harness default)",
    isCustom: false,
    isDefault: true,
    capabilities: EMPTY_CAPABILITIES,
  },
];

export interface DeepSeekDiscoveredModels {
  readonly models: ReadonlyArray<ServerProviderModel>;
  readonly reasoning: ProviderOptionDescriptor | null;
}

interface SelectConfigOption {
  readonly type: "select";
  readonly id: string;
  readonly name?: string;
  readonly category?: string;
  readonly currentValue?: string;
  readonly options: ReadonlyArray<unknown>;
}

const isSelect = (option: unknown): option is SelectConfigOption =>
  typeof option === "object" &&
  option !== null &&
  (option as { type?: unknown }).type === "select" &&
  Array.isArray((option as { options?: unknown }).options);

function flattenChoices(option: { readonly options: ReadonlyArray<unknown> }): ReadonlyArray<{
  readonly value: string;
  readonly name: string;
  readonly description?: string;
}> {
  const out: Array<{
    readonly value: string;
    readonly name: string;
    readonly description?: string;
  }> = [];
  for (const entry of option.options) {
    if (typeof entry !== "object" || entry === null) continue;
    const record = entry as Record<string, unknown>;
    if (typeof record.value === "string") {
      out.push({
        value: record.value,
        name: typeof record.name === "string" ? record.name : record.value,
        ...(typeof record.description === "string" ? { description: record.description } : {}),
      });
      continue;
    }
    if (Array.isArray(record.options)) {
      for (const nested of record.options) {
        if (typeof nested !== "object" || nested === null) continue;
        const choice = nested as Record<string, unknown>;
        if (typeof choice.value !== "string") continue;
        out.push({
          value: choice.value,
          name: typeof choice.name === "string" ? choice.name : choice.value,
          ...(typeof choice.description === "string" ? { description: choice.description } : {}),
        });
      }
    }
  }
  return out;
}

function routeModel(value: string): string | null {
  try {
    const parsed = JSON.parse(value) as unknown;
    if (Array.isArray(parsed) && parsed.length === 2 && typeof parsed[1] === "string") {
      return parsed[1];
    }
  } catch {
    // Not an opaque route value.
  }
  return null;
}

/**
 * Read the models and reasoning levels an ACP session advertises. The harness
 * publishes opaque `["provider","model"]` route values; Polycode stores the model id as
 * the slug and lets the flavor map it back to the route value.
 */
export function deepSeekModelsFromConfigOptions(
  configOptions: ReadonlyArray<unknown>,
): DeepSeekDiscoveredModels {
  let reasoning: ProviderOptionDescriptor | null = null;
  const models: ServerProviderModel[] = [];
  for (const option of configOptions) {
    if (!isSelect(option)) continue;
    const id = option.id;
    const category = option.category ?? "";
    const choices = flattenChoices(option);
    if (choices.length === 0) continue;
    if (id === "reasoning_effort" || category === "thought_level") {
      const current = option.currentValue;
      reasoning = buildSelectOptionDescriptor({
        id,
        label: option.name ?? "Reasoning effort",
        options: choices.map((choice) => ({
          value: choice.value,
          label: choice.name,
          ...(choice.description === undefined ? {} : { description: choice.description }),
          ...(choice.value === current ? { isDefault: true } : {}),
        })),
      });
      continue;
    }
    if (category !== "model") continue;
    const current = option.currentValue;
    for (const choice of choices) {
      const slug = routeModel(choice.value) ?? choice.name.trim();
      if (slug.length === 0 || models.some((model) => model.slug === slug)) continue;
      models.push({
        slug,
        name: choice.name.trim().length > 0 ? choice.name : slug,
        isCustom: false,
        ...(choice.value === current ? { isDefault: true } : {}),
        capabilities: EMPTY_CAPABILITIES,
      });
    }
  }
  return { models, reasoning };
}

const deepSeekModels = (
  settings: DeepSeekSettings,
  listed: ReadonlyArray<ServerProviderModel>,
  reasoning: ProviderOptionDescriptor | null,
): ReadonlyArray<ServerProviderModel> =>
  providerModelsFromSettings(listed, settings.customModels, EMPTY_CAPABILITIES).map((model) => {
    if (reasoning === null) return model;
    const descriptors = model.capabilities?.optionDescriptors ?? [];
    if (descriptors.some((descriptor) => descriptor.id === reasoning.id)) return model;
    return {
      ...model,
      capabilities: createModelCapabilities({ optionDescriptors: [...descriptors, reasoning] }),
    };
  });

const snapshot = (
  settings: DeepSeekSettings,
  checkedAt: string,
  probe: ProviderProbeResult,
  listed: ReadonlyArray<ServerProviderModel> = builtInModels,
  reasoning: ProviderOptionDescriptor | null = null,
) =>
  buildServerProvider({
    driver: DEEPSEEK_DRIVER_KIND,
    presentation: DEEPSEEK_PRESENTATION,
    enabled: settings.enabled,
    checkedAt,
    models: deepSeekModels(settings, listed, reasoning),
    probe,
  });

export const buildInitialDeepSeekProviderSnapshot = Effect.fn(
  "DeepSeekProvider.buildInitialDeepSeekProviderSnapshot",
)(function* (settings: DeepSeekSettings): Effect.fn.Return<ServerProviderDraft> {
  const now = yield* DateTime.now;
  return snapshot(settings, DateTime.formatIso(now), {
    installed: settings.enabled,
    version: null,
    status: "warning",
    auth: { status: "unknown" },
    message: settings.enabled
      ? "Checking DeepSeek Harness availability..."
      : "DeepSeek is disabled in Polycode settings.",
  });
});

const runDeepSeekCli = Effect.fn("DeepSeekProvider.runDeepSeekCli")(function* (
  settings: DeepSeekSettings,
  environment: NodeJS.ProcessEnv,
) {
  const command = settings.binaryPath || "dsh";
  const spawnCommand = yield* resolveSpawnCommand(command, ["--version"], { env: environment });
  return yield* spawnAndCollect(
    command,
    ChildProcess.make(spawnCommand.command, spawnCommand.args, {
      env: environment,
      shell: spawnCommand.shell,
    }),
  );
});

const probeDeepSeekModels = Effect.fn("DeepSeekProvider.probeDeepSeekModels")(function* (
  settings: DeepSeekSettings,
  environment: NodeJS.ProcessEnv,
  layout: DeepSeekDshLayout,
): Effect.fn.Return<
  DeepSeekDiscoveredModels | undefined,
  never,
  ChildProcessSpawner.ChildProcessSpawner | SecureRandom.SecureRandom
> {
  const probeRoot = yield* Effect.sync(() => {
    NodeFS.mkdirSync(layout.root, { recursive: true });
    return NodeFS.mkdtempSync(NodePath.join(layout.root, "probe-"));
  });
  const cleanup = Effect.sync(() => {
    NodeFS.rmSync(probeRoot, { recursive: true, force: true });
  });
  const probeLayout: DeepSeekDshLayout = {
    root: probeRoot,
    home: NodePath.join(probeRoot, "home"),
    profileDir: NodePath.join(probeRoot, "home", "profiles", "acp"),
    usageLog: NodePath.join(probeRoot, "unused.jsonl"),
  };
  return yield* Effect.gen(function* () {
    ensureDeepSeekDshHome(probeLayout, settings);
    const runtime = yield* makeDeepSeekAcpRuntime({
      settings,
      layout: probeLayout,
      environment,
      runtimeMode: "approval-required",
      cwd: probeRoot,
      clientInfo: { name: "t3-code-provider-probe", version: "0.0.0" },
    });
    yield* runtime.initialize();
    const started = yield* runtime.start();
    const configOptions = started.sessionSetupResult.configOptions ?? [];
    yield* runtime.closeSession(started.sessionId).pipe(Effect.catch(() => Effect.void));
    return deepSeekModelsFromConfigOptions(configOptions);
  }).pipe(
    Effect.ensuring(cleanup),
    Effect.scoped,
    Effect.timeoutOption(
      resolveProviderProbeTimeoutMs("deepseek", MODEL_PROBE_TIMEOUT_MS, environment),
    ),
    Effect.map(Option.getOrUndefined),
    Effect.catch(() =>
      Effect.void.pipe(Effect.as(undefined as DeepSeekDiscoveredModels | undefined)),
    ),
  );
});

/** Origin of a configured or default Messages endpoint, without its path. */
function endpointOrigin(settings: DeepSeekSettings, environment: NodeJS.ProcessEnv): string {
  const typed = typeof settings.baseUrl === "string" ? settings.baseUrl.trim() : "";
  const configured = typed.length > 0 ? typed : (environment.DEEPSEEK_BASE_URL?.trim() ?? "");
  const raw = configured.length > 0 ? configured : DEFAULT_DEEPSEEK_BASE_URL;
  try {
    return new URL(raw).origin;
  } catch {
    return raw;
  }
}

const BalanceResponse = Schema.Struct({
  is_available: Schema.optional(Schema.Boolean),
});
const decodeBalance = Schema.decodeUnknownOption(Schema.fromJsonString(BalanceResponse));

/**
 * A passive credential check against DeepSeek's documented balance endpoint.
 * Runs only for the official endpoint, needs no model call, and reports nothing
 * about the key itself.
 */
const checkDeepSeekEndpoint = (
  apiKey: string,
  origin: string,
): Effect.Effect<boolean | undefined, never, HttpClient.HttpClient> => {
  if (new URL(origin).hostname !== "api.deepseek.com") {
    return Effect.void.pipe(Effect.as(undefined as boolean | undefined));
  }
  return Effect.gen(function* () {
    const response = yield* HttpClient.get(`${origin}/user/balance`, {
      headers: { authorization: `Bearer ${apiKey}`, accept: "application/json" },
    });
    if (response.status === 401 || response.status === 403) return false;
    if (response.status < 200 || response.status >= 300) return undefined;
    const decoded = decodeBalance(yield* response.text);
    return Option.isSome(decoded) ? decoded.value.is_available !== false : true;
  }).pipe(Effect.catch(() => Effect.void.pipe(Effect.as(undefined as boolean | undefined))));
};

export const checkDeepSeekProviderStatus = Effect.fn("checkDeepSeekProviderStatus")(function* (
  settings: DeepSeekSettings,
  environment: NodeJS.ProcessEnv,
  layout: DeepSeekDshLayout,
): Effect.fn.Return<
  ServerProviderDraft,
  never,
  ChildProcessSpawner.ChildProcessSpawner | SecureRandom.SecureRandom | HttpClient.HttpClient
> {
  const checkedAt = DateTime.formatIso(yield* DateTime.now);
  if (!settings.enabled) {
    return snapshot(settings, checkedAt, {
      installed: false,
      version: null,
      status: "warning",
      auth: { status: "unknown" },
      message: "DeepSeek is disabled in Polycode settings.",
    });
  }
  const probeEnvironment = providerProbeEnvironment(environment);
  const versionResult = yield* runDeepSeekCli(settings, probeEnvironment).pipe(
    Effect.timeoutOption(
      resolveProviderProbeTimeoutMs("deepseek", VERSION_PROBE_TIMEOUT_MS, environment),
    ),
    Effect.result,
  );
  if (Result.isFailure(versionResult) || Option.isNone(versionResult.success)) {
    const missing = Result.isFailure(versionResult) && isCommandMissingCause(versionResult.failure);
    return snapshot(settings, checkedAt, {
      installed: !missing,
      version: null,
      status: "error",
      auth: { status: "unknown" },
      message: missing
        ? "DeepSeek Harness (`dsh`) is not installed or not on PATH. Install @deepseek-ai/dsh or set the harness binary path."
        : "Failed to run `dsh --version`.",
    });
  }
  const versionOutput = versionResult.success.value;
  const version = parseCliVersionResult(versionOutput);
  if (versionOutput.code !== 0) {
    return snapshot(settings, checkedAt, {
      installed: true,
      version,
      status: "error",
      auth: { status: "unknown" },
      message: "DeepSeek Harness is installed but `dsh --version` failed.",
    });
  }

  const apiKey =
    (typeof settings.apiKey === "string" ? settings.apiKey.trim() : "") ||
    environment.DEEPSEEK_API_KEY?.trim() ||
    "";
  const origin = endpointOrigin(settings, environment);
  const official = origin === new URL(DEFAULT_DEEPSEEK_BASE_URL).origin;
  const auth: ServerProviderAuth =
    apiKey.length > 0
      ? {
          status: "authenticated",
          type: "api_key",
          label: "DeepSeek API key",
          ...(official ? {} : { endpoint: origin }),
        }
      : { status: "unauthenticated", ...(official ? {} : { endpoint: origin }) };
  const discoveredModels: Effect.Effect<
    DeepSeekDiscoveredModels | undefined,
    never,
    ChildProcessSpawner.ChildProcessSpawner | SecureRandom.SecureRandom
  > =
    apiKey.length === 0
      ? Effect.void.pipe(Effect.as(undefined))
      : probeDeepSeekModels(settings, probeEnvironment, layout);
  const endpointHealth: Effect.Effect<boolean | undefined, never, HttpClient.HttpClient> =
    apiKey.length === 0
      ? Effect.void.pipe(Effect.as(undefined))
      : checkDeepSeekEndpoint(apiKey, origin).pipe(
          Effect.timeoutOption(
            resolveProviderProbeTimeoutMs("deepseek", HEALTH_PROBE_TIMEOUT_MS, environment),
          ),
          Effect.map((result) => (Option.isSome(result) ? result.value : undefined)),
        );
  const [discovered, endpointOk] = yield* Effect.all([discoveredModels, endpointHealth], {
    concurrency: "unbounded",
  });
  if (apiKey.length === 0) {
    return snapshot(settings, checkedAt, {
      installed: true,
      version,
      status: "warning",
      auth,
      message: official
        ? "Add a DeepSeek API key to start. It is stored on this environment and never sent to browsers."
        : `Endpoint ${origin} is configured. Add a DeepSeek API key to start.`,
    });
  }
  if (endpointOk === false) {
    return snapshot(settings, checkedAt, {
      installed: true,
      version,
      status: "error",
      auth: { ...auth, status: "unauthenticated" },
      message: "DeepSeek rejected the stored API key. Update it in provider settings.",
    });
  }
  const listed = discovered === undefined ? builtInModels : discovered.models;
  const reasoning = discovered?.reasoning ?? null;
  return snapshot(
    settings,
    checkedAt,
    {
      installed: true,
      version,
      status: "ready",
      auth,
      ...(official ? {} : { message: `Using the DeepSeek-compatible endpoint ${origin}.` }),
    },
    listed,
    reasoning,
  );
});
