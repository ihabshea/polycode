import { TextGenerationError } from "@t3tools/contracts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import * as HttpClient from "effect/http/HttpClient";
import type * as Path from "effect/Path";

import * as ProviderHost from "@t3tools/provider-core/server/ProviderHost";
import {
  defaultProviderContinuationIdentity,
  type ProviderDriver,
  type ProviderInstance,
} from "@t3tools/provider-core/server/driver";
import { ProviderDriverError } from "@t3tools/provider-core/server/errors";
import { mergeProviderInstanceEnvironment } from "@t3tools/provider-core/server/instanceEnvironment";
import { expandHomePath } from "@t3tools/provider-core/server/pathExpansion";
import { withInstanceIdentity } from "@t3tools/provider-core/server/instanceIdentity";
import { makeManualOnlyProviderMaintenanceCapabilities } from "@t3tools/provider-core/server/maintenanceResolver";
import { makeManagedServerProvider } from "@t3tools/provider-core/server/managedProvider";
import {
  haveProviderSnapshotSettingsChanged,
  makeProviderSnapshotSettingsSource,
  type ProviderSnapshotSettings,
} from "@t3tools/provider-core/server/snapshotSettings";
import type { ProviderTextGeneration } from "@t3tools/provider-core/server/textGeneration";

import { DEEPSEEK_DRIVER_KIND, DeepSeekSettings } from "../settings.ts";
import { makeDeepSeekAdapterV2Driver, type DeepSeekAdapterV2DriverEnv } from "./adapter.ts";
import { resolveDeepSeekDshLayout, type DeepSeekDshLayout } from "./dshHome.ts";
import { buildInitialDeepSeekProviderSnapshot, checkDeepSeekProviderStatus } from "./status.ts";
import { deepSeekUsageReader } from "./usage.ts";

const decodeDeepSeekSettings = Schema.decodeSync(DeepSeekSettings);

// The harness updates through npm; Polycode does not run a package manager for it.
const MAINTENANCE = makeManualOnlyProviderMaintenanceCapabilities({
  provider: DEEPSEEK_DRIVER_KIND,
  packageName: null,
});

const unsupportedTextGeneration: ProviderTextGeneration = (() => {
  const unsupported = (operation: string) =>
    Effect.fail(
      new TextGenerationError({
        operation,
        detail: "DeepSeek threads do not provide application text generation.",
      }),
    );
  return {
    generateCommitMessage: () => unsupported("generateCommitMessage"),
    generatePrContent: () => unsupported("generatePrContent"),
    generateBranchName: () => unsupported("generateBranchName"),
    generateThreadTitle: () => unsupported("generateThreadTitle"),
    generateReviewGuide: () => unsupported("generateReviewGuide"),
    generateTranscriptionPostProcessing: () => unsupported("generateTranscriptionPostProcessing"),
  };
})();

export type DeepSeekDriverEnv =
  | DeepSeekAdapterV2DriverEnv
  | ChildProcessSpawner.ChildProcessSpawner
  | SecureRandom.SecureRandom
  | HttpClient.HttpClient
  | ProviderHost.ProviderHost;

export const DeepSeekDriver: ProviderDriver<DeepSeekSettings, DeepSeekDriverEnv, Path.Path> = {
  driverKind: DEEPSEEK_DRIVER_KIND,
  metadata: {
    displayName: "DeepSeek",
    supportsMultipleInstances: true,
  },
  configSchema: DeepSeekSettings,
  defaultConfig: (): DeepSeekSettings => decodeDeepSeekSettings({}),
  usage: deepSeekUsageReader,
  create: Effect.fn("DeepSeekDriver.create")(function* ({
    instanceId,
    displayName,
    accentColor,
    environment,
    enabled,
    config,
  }) {
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
    const crypto = yield* SecureRandom.SecureRandom;
    const httpClient = yield* HttpClient.HttpClient;
    const host = yield* ProviderHost.ProviderHost;
    const homeDirectory = yield* HostProcess.HomeDirectory;
    const processEnv = yield* mergeProviderInstanceEnvironment(
      environment,
      yield* HostProcess.Environment,
    );
    const continuationIdentity = defaultProviderContinuationIdentity({
      driverKind: DEEPSEEK_DRIVER_KIND,
      instanceId,
    });
    const stampIdentity = withInstanceIdentity({
      instanceId,
      driverKind: DEEPSEEK_DRIVER_KIND,
      displayName,
      accentColor,
      continuationGroupKey: continuationIdentity.continuationKey,
    });
    const effectiveConfig = {
      ...config,
      enabled,
      binaryPath: expandHomePath(config.binaryPath, homeDirectory),
    } satisfies DeepSeekSettings;
    const layout: DeepSeekDshLayout = resolveDeepSeekDshLayout({
      settings: effectiveConfig,
      stateDir: host.paths.stateDir,
      instanceId,
      resolvedHomeOverride:
        effectiveConfig.dshHome.trim().length === 0
          ? null
          : expandHomePath(effectiveConfig.dshHome, homeDirectory),
    });
    const snapshotSettings = yield* makeProviderSnapshotSettingsSource(effectiveConfig);
    const snapshot = yield* makeManagedServerProvider<ProviderSnapshotSettings<DeepSeekSettings>>({
      resolveMaintenance: () => Effect.succeed(MAINTENANCE),
      getSettings: snapshotSettings.getSettings,
      streamSettings: snapshotSettings.streamSettings,
      haveSettingsChanged: haveProviderSnapshotSettingsChanged,
      initialSnapshot: (settings) =>
        buildInitialDeepSeekProviderSnapshot(settings.provider).pipe(Effect.map(stampIdentity)),
      checkProvider: checkDeepSeekProviderStatus(effectiveConfig, processEnv, layout).pipe(
        Effect.map(stampIdentity),
        Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner),
        Effect.provideService(SecureRandom.SecureRandom, crypto),
        Effect.provideService(HttpClient.HttpClient, httpClient),
      ),
    }).pipe(
      Effect.mapError(
        (cause) =>
          new ProviderDriverError({
            driver: DEEPSEEK_DRIVER_KIND,
            instanceId,
            detail: "Failed to build the DeepSeek provider snapshot.",
            cause,
          }),
      ),
    );

    const orchestrationAdapter = yield* makeDeepSeekAdapterV2Driver(layout)
      .create({
        instanceId,
        displayName,
        accentColor,
        environment,
        enabled,
        config: effectiveConfig,
      })
      .pipe(
        Effect.mapError(
          (cause) =>
            new ProviderDriverError({
              driver: DEEPSEEK_DRIVER_KIND,
              instanceId,
              detail: "Failed to build the DeepSeek orchestration adapter.",
              cause,
            }),
        ),
      );

    return {
      instanceId,
      driverKind: DEEPSEEK_DRIVER_KIND,
      continuationIdentity,
      displayName,
      accentColor,
      enabled,
      snapshot,
      orchestrationAdapter,
      textGeneration: unsupportedTextGeneration,
    } satisfies ProviderInstance;
  }),
};
