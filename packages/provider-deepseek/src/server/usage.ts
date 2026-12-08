import * as Effect from "effect/Effect";
import * as Path from "effect/Path";

import * as HostProcess from "@t3tools/shared/HostProcess";
import { expandHomePath } from "@t3tools/provider-core/server/pathExpansion";
import type {
  ProviderUsageReader,
  ProviderUsageScan,
  UsageRecord,
} from "@t3tools/provider-core/server/usage";

import type { DeepSeekSettings } from "../settings.ts";
import { resolveDeepSeekDshLayout, readUsageLog } from "./dshHome.ts";
import { parseDeepSeekUsageLine } from "./usageBridge.ts";

/** Where one instance keeps its usage sidecar, from the same rule the driver uses. */
export function deepSeekUsageLogPath(input: {
  readonly config: DeepSeekSettings | undefined;
  readonly stateDir: string;
  readonly instanceId: string;
  readonly homeDirectory: string;
}): string {
  const configuredHome = input.config?.dshHome.trim() ?? "";
  return resolveDeepSeekDshLayout({
    settings: { dshHome: configuredHome },
    stateDir: input.stateDir,
    instanceId: input.instanceId,
    resolvedHomeOverride:
      configuredHome.length === 0 ? null : expandHomePath(configuredHome, input.homeDirectory),
  }).usageLog;
}

export interface DeepSeekUsageScanFile {
  readonly path: string;
  readonly records: ReadonlyArray<UsageRecord>;
}

/**
 * One record per harness model request. The provider reads its own sidecar
 * rather than the harness session log: the sidecar is append-only JSONL that a
 * profile plugin writes synchronously, while the session log is compressed and
 * versioned.
 */
export function deepSeekUsageRecordsFromLog(input: {
  readonly content: string | null;
  readonly windowStartMs: number;
  readonly sessionIdPrefix?: string;
}): ReadonlyArray<UsageRecord> {
  if (input.content === null || input.content.length === 0) return [];
  const records: UsageRecord[] = [];
  for (const line of input.content.split("\n")) {
    if (line.length === 0) continue;
    const parsed = parseDeepSeekUsageLine(line);
    if (parsed === null || parsed.atMs < input.windowStartMs) continue;
    const model = parsed.model?.trim() ?? "";
    if (model.length === 0) continue;
    const totals = {
      uncachedInputTokens: parsed.usage.uncachedInputTokens,
      cachedInputTokens: parsed.usage.cachedInputTokens,
      cacheCreationTokens: parsed.usage.cacheCreationTokens,
      outputTokens: parsed.usage.outputTokens,
      reasoningTokens: parsed.usage.reasoningTokens,
    };
    const total =
      totals.uncachedInputTokens +
      totals.cachedInputTokens +
      totals.cacheCreationTokens +
      totals.outputTokens;
    if (total === 0) continue;
    records.push({
      provider: "deepseek",
      timestampMs: parsed.atMs,
      model,
      rateModel: `deepseek/${model}`,
      sessionId: parsed.sessionId,
      totals,
      // The harness does not report spend; the shared rate table estimates it.
      reportedCostUsd: null,
      speed: "standard",
      requests: 1,
      ...(parsed.durationMs === null ? {} : { durationMs: parsed.durationMs }),
      dedupeKey: JSON.stringify([
        "deepseek",
        input.sessionIdPrefix ?? "",
        parsed.sessionId,
        parsed.turn,
        parsed.step,
        parsed.atMs,
      ]),
    });
  }
  return records;
}

export const deepSeekUsageReader: ProviderUsageReader<DeepSeekSettings, Path.Path> = {
  kind: "scan",
  provider: "deepseek",
  rateModel: (model) => `deepseek/${model}`,
  scan: Effect.fn("deepSeekUsageReader.scan")(function* (input) {
    const path = yield* Path.Path;
    const homeDirectory = yield* HostProcess.HomeDirectory;
    const windowStartMs = input.windowStartMs;
    const scans: ProviderUsageScan[] = [];
    for (const instance of input.instances) {
      if (!instance.configured) continue;
      const config = instance.config;
      const stateDir = input.stateDir ?? path.join(homeDirectory, ".t3", "userdata", "state");
      const usageLog = deepSeekUsageLogPath({
        config,
        stateDir,
        instanceId: instance.instanceId,
        homeDirectory,
      });
      const content = readUsageLog(usageLog);
      const records = deepSeekUsageRecordsFromLog({ content, windowStartMs });
      scans.push({
        dir: path.dirname(usageLog),
        files: [{ path: usageLog, records }],
        status: content === null ? "missing" : "ok",
        ...(content === null
          ? { message: "No DeepSeek usage has been recorded on this environment yet." }
          : {}),
      });
    }
    return scans;
  }),
};
