import * as HostProcess from "@t3tools/shared/HostProcess";
import { resolveSelfInvocation, type SelfInvocation } from "@t3tools/shared/nodeRuntime";
import type { OrchestrationV2ProviderCapabilities } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";
import type * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import type * as SecureRandom from "effect/crypto/SecureRandom";
import type * as FileSystem from "effect/FileSystem";
import type * as Path from "effect/Path";
import type * as EffectAcpSchema from "effect-acp/compat";
import * as EffectAcpErrors from "effect-acp/errors";

import type * as AcpSessionRuntime from "@t3tools/provider-acp/server/AcpSessionRuntime";
import {
  AcpProviderCapabilitiesV2,
  makeAcpAdapterV2,
  type AcpAdapterV2Flavor,
  type AcpAdapterV2RuntimeInput,
} from "@t3tools/provider-acp/server/adapter";
import { findModelConfigOption } from "@t3tools/provider-acp/server/runtimeModel";
import {
  ProviderAdapterDriverCreateError,
  type ProviderAdapterDriver,
  type ProviderAdapterDriverCreateInput,
} from "@t3tools/provider-core/server/adapterDriver";
import { makeProviderFailure } from "@t3tools/provider-core/server/failure";
import type * as IdAllocator from "@t3tools/provider-core/server/IdAllocator";
import { mergeProviderInstanceEnvironment } from "@t3tools/provider-core/server/instanceEnvironment";
import type * as McpProviderSessions from "@t3tools/provider-core/server/McpProviderSessions";
import * as ProviderEventLoggers from "@t3tools/provider-core/server/ProviderEventLoggers";
import type * as ProviderHost from "@t3tools/provider-core/server/ProviderHost";
import { makeAcpNativeLoggerFactory } from "@t3tools/provider-acp/server/nativeLogging";

import {
  DEFAULT_DEEPSEEK_SETTINGS,
  DEEPSEEK_DRIVER_KIND,
  DeepSeekSettings,
  type DeepSeekSettings as DeepSeekSettingsType,
} from "../settings.ts";
import type { DeepSeekDshLayout } from "./dshHome.ts";
import { ensureDeepSeekDshHome, readUsageLog } from "./dshHome.ts";
import { DeepSeekUsageTail } from "./usageBridge.ts";
import { makeDeepSeekAcpRuntime, withDeepSeekPromptUsage } from "./acpSupport.ts";

export const DEEPSEEK_PROVIDER = DEEPSEEK_DRIVER_KIND;

/** DSH's provider route for the DeepSeek API-key adapter. */
const DEEPSEEK_ROUTE = "deepseek-official";
const DEEPSEEK_DEFAULT_MODEL = "default";
const isAcpRequestError = Schema.is(EffectAcpErrors.AcpRequestError);

const DeepSeekProviderCapabilitiesV2 = {
  ...AcpProviderCapabilitiesV2,
  sessions: {
    ...AcpProviderCapabilitiesV2.sessions,
    // `session/set_config_option` switches the model inside a live session.
    supportsModelSwitchInSession: true,
    // DSH pins its sandbox when the process starts; Polycode reopens the session per mode.
    supportsRuntimeModeSwitchInSession: false,
  },
  tools: {
    ...AcpProviderCapabilitiesV2.tools,
    // The harness accepts stdio and streamable-HTTP MCP servers on `session/new`.
    supportsMcpTools: true,
  },
} satisfies OrchestrationV2ProviderCapabilities;

function parseRouteValue(
  value: string,
): { readonly provider: string; readonly model: string } | null {
  try {
    const parsed = JSON.parse(value) as unknown;
    if (
      Array.isArray(parsed) &&
      parsed.every((entry) => typeof entry === "string") &&
      parsed.length === 2
    ) {
      return { provider: parsed[0] as string, model: parsed[1] as string };
    }
  } catch {
    // Not a route value.
  }
  return null;
}

function selectValues(
  option: Extract<EffectAcpSchema.SessionConfigOption, { readonly type: "select" }>,
): ReadonlyArray<{ readonly value: string; readonly name: string }> {
  return option.options.flatMap((entry) => ("value" in entry ? [entry] : entry.options));
}

/**
 * The route value a friendly model id selects. The harness advertises models as
 * opaque `["provider","model"]` JSON values, so a thread's `deepseek-v4-pro`
 * selection has to be matched to the advertised choice instead of sent raw.
 */
export function deepSeekRouteValue(
  requested: string,
  choices: ReadonlyArray<{ readonly value: string; readonly name: string }>,
): string {
  const trimmed = requested.trim();
  if (trimmed.length === 0) return "";
  const exact = choices.find((choice) => choice.value === trimmed);
  if (exact !== undefined) return exact.value;
  const named = choices.find(
    (choice) => choice.name === trimmed || parseRouteValue(choice.value)?.model === trimmed,
  );
  if (named !== undefined) return named.value;
  if (parseRouteValue(trimmed) !== null) return trimmed;
  const provider =
    choices
      .map((choice) => parseRouteValue(choice.value)?.provider)
      .find((value) => value !== undefined) ?? DEEPSEEK_ROUTE;
  return JSON.stringify([provider, trimmed]);
}

export interface DeepSeekAdapterV2Options {
  readonly instanceId: Parameters<typeof makeAcpAdapterV2>[0]["instanceId"];
  readonly settings: DeepSeekSettingsType;
  readonly layout: DeepSeekDshLayout;
  readonly environment: NodeJS.ProcessEnv;
  readonly selfInvocation: SelfInvocation;
  readonly nativeLogging?: Parameters<typeof makeAcpAdapterV2>[0]["nativeLogging"];
  /** Replaces the harness launch (replay tests). The flavor's usage wiring still applies. */
  readonly makeRuntime?: (
    input: AcpAdapterV2RuntimeInput,
  ) => Effect.Effect<
    AcpSessionRuntime.AcpSessionRuntime["Service"],
    EffectAcpErrors.AcpError,
    ChildProcessSpawner.ChildProcessSpawner | Scope.Scope | SecureRandom.SecureRandom
  >;
  readonly testHooks?: Parameters<typeof makeAcpAdapterV2>[0]["testHooks"];
}

/**
 * The model a new thread runs when the thread selects "DeepSeek (default)":
 * the provider setting, else the harness default with no write.
 */
function applyDeepSeekModel(
  settings: DeepSeekSettingsType,
): NonNullable<AcpAdapterV2Flavor["applyModelSelection"]> {
  return ({ runtime, modelSelection }) =>
    Effect.gen(function* () {
      const option = findModelConfigOption(yield* runtime.getConfigOptions);
      const requested = modelSelection.model.trim();
      const desired =
        requested.length === 0 || requested === DEEPSEEK_DEFAULT_MODEL
          ? settings.model.trim()
          : requested;
      if (desired.length === 0) return undefined;
      const choices = option?.type === "select" ? selectValues(option) : [];
      const value = deepSeekRouteValue(desired, choices);
      if (option?.type === "select" && option.currentValue === value) return value;
      yield* runtime.setConfigOption(option?.id ?? "model", value, { allowUnlistedValue: true });
      return value;
    });
}

/**
 * DSH's prompt errors already read as user-facing messages ("no API key for
 * provider route …"), so surface them instead of a generic failure. Redaction
 * and length bounds stay in `makeProviderFailure`.
 */
function deepSeekPromptFailure(cause: unknown) {
  return makeProviderFailure({
    cause,
    ...(isAcpRequestError(cause) ? { message: cause.errorMessage, code: String(cause.code) } : {}),
    class: "provider_error",
  });
}

export function makeDeepSeekAcpAdapterFlavor(
  options: DeepSeekAdapterV2Options,
): AcpAdapterV2Flavor {
  const tail = new DeepSeekUsageTail(readUsageLog);
  const executedModels = new Map<string, string>();
  const makeRuntime =
    options.makeRuntime ??
    ((input: AcpAdapterV2RuntimeInput) => {
      const { runtimePolicy, processEnvironment, ...runtimeInput } = input;
      const environment = { ...options.environment, ...processEnvironment };
      return Effect.suspend(() => {
        ensureDeepSeekDshHome(options.layout, options.settings);
        return makeDeepSeekAcpRuntime({
          ...runtimeInput,
          settings: options.settings,
          layout: options.layout,
          environment,
          runtimeMode: runtimePolicy.runtimeMode,
        }).pipe(
          Effect.map((runtime) =>
            withDeepSeekPromptUsage(runtime, {
              layout: options.layout,
              tail,
              executedModels,
            }),
          ),
        );
      });
    });
  return {
    driver: DEEPSEEK_PROVIDER,
    runtimeHarness: "DeepSeek Harness",
    capabilities: DeepSeekProviderCapabilitiesV2,
    makeRuntime,
    promptFailure: deepSeekPromptFailure,
    applyModelSelection: applyDeepSeekModel(options.settings),
    // The harness returns no usage on `session/prompt`; the flavor wrapper fills
    // it from the same profile's usage bridge before the adapter reads it.
    reportsPerTurnPromptUsage: true,
    executedModel: (sessionId) => Effect.succeed(executedModels.get(sessionId)),
    customModels: options.settings.customModels.flatMap((entry) =>
      typeof entry === "string" ? [entry] : [entry.slug],
    ),
    modelOptionArrivesLate: false,
  };
}

export const makeDeepSeekAdapterV2 = Effect.fn("makeDeepSeekAdapterV2")(function* (
  options: DeepSeekAdapterV2Options,
) {
  return yield* makeAcpAdapterV2({
    instanceId: options.instanceId,
    flavor: makeDeepSeekAcpAdapterFlavor(options),
    selfInvocation: options.selfInvocation,
    ...(options.nativeLogging === undefined ? {} : { nativeLogging: options.nativeLogging }),
    ...(options.testHooks === undefined ? {} : { testHooks: options.testHooks }),
  });
});

export type DeepSeekAdapterV2DriverEnv =
  | ChildProcessSpawner.ChildProcessSpawner
  | SecureRandom.SecureRandom
  | FileSystem.FileSystem
  | Path.Path
  | IdAllocator.IdAllocatorV2
  | McpProviderSessions.McpProviderSessions
  | ProviderEventLoggers.ProviderEventLoggers
  | ProviderHost.ProviderHost;

export const makeDeepSeekAdapterV2Driver = (
  layout: DeepSeekDshLayout,
): ProviderAdapterDriver<DeepSeekSettings, DeepSeekAdapterV2DriverEnv> => ({
  driverKind: DEEPSEEK_PROVIDER,
  configSchema: DeepSeekSettings,
  defaultConfig: (): DeepSeekSettingsType => DEFAULT_DEEPSEEK_SETTINGS,
  create: Effect.fn("DeepSeekAdapterV2Driver.create")(
    function* (input: ProviderAdapterDriverCreateInput<DeepSeekSettingsType>) {
      const hostEnvironment = yield* HostProcess.Environment;
      const selfInvocation = yield* resolveSelfInvocation();
      const providerEventLoggers = yield* ProviderEventLoggers.ProviderEventLoggers;
      const makeNativeLogger = yield* makeAcpNativeLoggerFactory();
      return yield* makeDeepSeekAdapterV2({
        instanceId: input.instanceId,
        settings: { ...input.config, enabled: input.enabled },
        layout,
        environment: yield* mergeProviderInstanceEnvironment(input.environment, hostEnvironment),
        selfInvocation,
        nativeLogging: (threadId) =>
          makeNativeLogger({
            nativeEventLogger: providerEventLoggers.native,
            provider: DEEPSEEK_PROVIDER,
            threadId,
          }),
      });
    },
    (effect, input) =>
      effect.pipe(
        Effect.mapError(
          (cause) =>
            new ProviderAdapterDriverCreateError({
              driver: DEEPSEEK_PROVIDER,
              instanceId: input.instanceId,
              detail: "Failed to create the DeepSeek harness adapter.",
              cause,
            }),
        ),
      ),
  ),
});
