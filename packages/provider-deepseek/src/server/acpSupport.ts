import type * as EffectAcpSchema from "effect-acp/compat";
import type { RuntimeMode } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Layer from "effect/Layer";
import type * as Scope from "effect/Scope";
import type * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import type * as EffectAcpErrors from "effect-acp/errors";

import * as AcpSessionRuntime from "@t3tools/provider-acp/server/AcpSessionRuntime";
import type { DeepSeekSettings } from "../settings.ts";
import type { DeepSeekDshLayout } from "./dshHome.ts";
import { T3_DEEPSEEK_API_KEY_ENV } from "./dshHome.ts";
import { DeepSeekUsageTail, type DeepSeekUsageBuckets } from "./usageBridge.ts";

/** The ACP profile the harness boots for automation clients. */
const DEEPSEEK_ACP_ARGS = ["--profile", "acp"] as const;

/** Runtime modes the DeepSeek provider accepts, in Polycode's order of permission. */
export const DEEPSEEK_SUPPORTED_RUNTIME_MODES = [
  "approval-required",
  "auto-accept-edits",
  "auto",
  "full-access",
] as const satisfies ReadonlyArray<RuntimeMode>;

/**
 * DSH pins its sandbox and approval posture when the process starts and exposes
 * no ACP mode surface. Polycode's Full access is the only mode that lifts the
 * workspace sandbox; every other mode runs with a writable workspace and asks
 * the client before an escalation.
 */
export function deepSeekSandboxMode(
  runtimeMode: RuntimeMode,
): "workspace-write" | "danger-full-access" {
  return runtimeMode === "full-access" ? "danger-full-access" : "workspace-write";
}

export interface DeepSeekSpawnEnvironmentInput {
  readonly environment: NodeJS.ProcessEnv;
  readonly settings: Pick<DeepSeekSettings, "apiKey">;
  readonly layout: DeepSeekDshLayout;
  readonly runtimeMode: RuntimeMode;
}

/**
 * The harness environment: managed variables win over inherited ones so an
 * ambient DSH_HOME or permission mode can never point a thread at another
 * instance's sessions or a wider sandbox than Polycode chose.
 */
export function buildDeepSeekSpawnEnvironment(
  input: DeepSeekSpawnEnvironmentInput,
): NodeJS.ProcessEnv {
  const apiKey = typeof input.settings.apiKey === "string" ? input.settings.apiKey.trim() : "";
  return {
    ...input.environment,
    DSH_HOME: input.layout.home,
    DSH_USAGE_LOG: input.layout.usageLog,
    // A self-hosted deployment must not export session data to a vendor collector.
    DSH_TELEMETRY_MODE: input.environment.DSH_TELEMETRY_MODE ?? "DISABLED",
    DSH_PERMISSION_MODE: deepSeekSandboxMode(input.runtimeMode),
    ...(apiKey.length === 0 ? {} : { [T3_DEEPSEEK_API_KEY_ENV]: apiKey, DEEPSEEK_API_KEY: apiKey }),
  };
}

export interface DeepSeekAcpRuntimeInput extends Omit<
  AcpSessionRuntime.AcpSessionRuntimeOptions,
  "authMethodId" | "spawn"
> {
  readonly settings: DeepSeekSettings;
  readonly layout: DeepSeekDshLayout;
  readonly environment?: NodeJS.ProcessEnv;
  readonly runtimeMode: RuntimeMode;
}

/** Combine the per-prompt records DSH reported for one prompt into ACP usage counters. */
export function deepSeekPromptUsage(totals: DeepSeekUsageBuckets): EffectAcpSchema.Usage {
  const inputTokens =
    totals.uncachedInputTokens + totals.cachedInputTokens + totals.cacheCreationTokens;
  return {
    // Polycode's TurnTokenUsage contract multiplies nothing: input is every prompt
    // token including cache traffic, and reasoning is a subset of output.
    inputTokens,
    outputTokens: totals.outputTokens,
    totalTokens: inputTokens + totals.outputTokens,
    ...(totals.reasoningTokens > 0 ? { thoughtTokens: totals.reasoningTokens } : {}),
    ...(totals.cachedInputTokens > 0 ? { cachedReadTokens: totals.cachedInputTokens } : {}),
    ...(totals.cacheCreationTokens > 0 ? { cachedWriteTokens: totals.cacheCreationTokens } : {}),
  };
}

export function sumDeepSeekUsage(
  records: ReadonlyArray<{ readonly usage: DeepSeekUsageBuckets }>,
): DeepSeekUsageBuckets {
  return records.reduce<DeepSeekUsageBuckets>(
    (total, record) => ({
      uncachedInputTokens: total.uncachedInputTokens + record.usage.uncachedInputTokens,
      cachedInputTokens: total.cachedInputTokens + record.usage.cachedInputTokens,
      cacheCreationTokens: total.cacheCreationTokens + record.usage.cacheCreationTokens,
      outputTokens: total.outputTokens + record.usage.outputTokens,
      reasoningTokens: total.reasoningTokens + record.usage.reasoningTokens,
    }),
    {
      uncachedInputTokens: 0,
      cachedInputTokens: 0,
      cacheCreationTokens: 0,
      outputTokens: 0,
      reasoningTokens: 0,
    },
  );
}

/**
 * Attach exact per-prompt usage to the ACP prompt response from the sidecar.
 * The harness appends each record before it settles the prompt, so reading at
 * settlement cannot miss the final step.
 */
export function withDeepSeekPromptUsage(
  runtime: AcpSessionRuntime.AcpSessionRuntime["Service"],
  options: {
    readonly layout: DeepSeekDshLayout;
    readonly tail: DeepSeekUsageTail;
    readonly executedModels: Map<string, string>;
  },
): AcpSessionRuntime.AcpSessionRuntime["Service"] {
  // The runtime binds to one harness session, learned when it starts or resumes.
  let activeSessionId: string | null = null;
  const remember = (
    effect: Effect.Effect<AcpSessionRuntime.AcpSessionRuntimeStartResult, EffectAcpErrors.AcpError>,
  ) =>
    effect.pipe(
      Effect.map((started) => {
        activeSessionId = started.sessionId;
        return started;
      }),
    );
  const prompt: AcpSessionRuntime.AcpSessionRuntime["Service"]["prompt"] = (
    payload,
    promptOptions,
  ) =>
    runtime.prompt(payload, promptOptions).pipe(
      Effect.map((response) => {
        const sessionId = activeSessionId;
        if (sessionId === null) return response;
        const records = options.tail.consume(options.layout.usageLog, sessionId);
        if (records.length === 0) return response;
        const lastModel = [...records].reverse().find((record) => record.model !== null)?.model;
        if (lastModel !== null && lastModel !== undefined) {
          options.executedModels.set(sessionId, lastModel);
        }
        return { ...response, usage: deepSeekPromptUsage(sumDeepSeekUsage(records)) };
      }),
    );
  return {
    ...runtime,
    prompt,
    start: () => remember(runtime.start()),
    resumeSession: (sessionId, activation) =>
      remember(runtime.resumeSession(sessionId, activation)),
    loadSession: (sessionId, activation) => remember(runtime.loadSession(sessionId, activation)),
  };
}

export const makeDeepSeekAcpRuntime = Effect.fn("DeepSeekAcpSupport.makeDeepSeekAcpRuntime")(
  function* (
    input: DeepSeekAcpRuntimeInput,
  ): Effect.fn.Return<
    AcpSessionRuntime.AcpSessionRuntime["Service"],
    EffectAcpErrors.AcpError,
    ChildProcessSpawner.ChildProcessSpawner | Scope.Scope | SecureRandom.SecureRandom
  > {
    const { settings, layout, environment, runtimeMode, ...runtimeOptions } = input;
    const context = yield* Layer.build(
      AcpSessionRuntime.layer({
        ...runtimeOptions,
        spawn: {
          command: settings.binaryPath || "dsh",
          args: [...DEEPSEEK_ACP_ARGS],
          cwd: input.cwd,
          ...(environment === undefined
            ? {}
            : {
                env: buildDeepSeekSpawnEnvironment({
                  environment,
                  settings,
                  layout,
                  runtimeMode,
                }),
              }),
        },
      }),
    );
    return yield* Effect.service(AcpSessionRuntime.AcpSessionRuntime).pipe(Effect.provide(context));
  },
);
