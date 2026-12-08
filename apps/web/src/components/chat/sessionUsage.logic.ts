import type { OrchestrationV2ProviderTurn } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";

export interface SessionUsage {
  readonly requests: number;
  readonly inputTokens: number;
  readonly cachedInputTokens: number;
  readonly cacheCreationTokens: number;
  readonly outputTokens: number;
  readonly reasoningTokens: number;
  readonly durationMs: number | null;
  readonly turnsWithDuration: number;
  readonly reported: boolean;
  readonly partial: boolean;
  readonly cost: { readonly amount: number; readonly currency: string } | null;
}

const EMPTY: SessionUsage = {
  requests: 0,
  inputTokens: 0,
  cachedInputTokens: 0,
  cacheCreationTokens: 0,
  outputTokens: 0,
  reasoningTokens: 0,
  durationMs: null,
  turnsWithDuration: 0,
  reported: false,
  partial: false,
  cost: null,
};

/**
 * Sum the provider's per-turn token reports for one thread.
 *
 * Provider turns persist `turnTokenUsage` (input includes cache reads and
 * writes; output includes reasoning), which is the same contract the usage page
 * prices. A thread whose provider reported nothing renders no section.
 */
export function summarizeSessionUsage(input: {
  readonly turns: ReadonlyArray<OrchestrationV2ProviderTurn>;
  readonly cost: { readonly amount: number; readonly currency: string } | null;
}): SessionUsage {
  let usage = EMPTY;
  for (const turn of input.turns) {
    const tokenUsage = turn.turnTokenUsage;
    if (tokenUsage === undefined || tokenUsage.usageStatus === "unavailable") continue;
    const inputTokens = tokenUsage.inputTokens ?? 0;
    const outputTokens = tokenUsage.outputTokens ?? 0;
    usage = {
      requests: usage.requests + 1,
      inputTokens: usage.inputTokens + inputTokens,
      cachedInputTokens: usage.cachedInputTokens + (tokenUsage.cachedInputTokens ?? 0),
      cacheCreationTokens: usage.cacheCreationTokens + (tokenUsage.cacheCreationTokens ?? 0),
      outputTokens: usage.outputTokens + outputTokens,
      reasoningTokens: usage.reasoningTokens + (tokenUsage.reasoningTokens ?? 0),
      durationMs: usage.durationMs,
      turnsWithDuration: usage.turnsWithDuration,
      reported: usage.reported || tokenUsage.usageStatus === "complete",
      partial: usage.partial || tokenUsage.usageStatus === "partial",
      cost: usage.cost,
    };
    const completedAt = turn.completedAt === null ? null : DateTime.toEpochMillis(turn.completedAt);
    const startedAt = turn.startedAt === null ? null : DateTime.toEpochMillis(turn.startedAt);
    if (
      completedAt !== null &&
      startedAt !== null &&
      Number.isFinite(completedAt) &&
      Number.isFinite(startedAt)
    ) {
      usage = {
        ...usage,
        durationMs: (usage.durationMs ?? 0) + Math.max(0, completedAt - startedAt),
        turnsWithDuration: usage.turnsWithDuration + 1,
      };
    }
  }
  return { ...usage, cost: input.cost };
}

/** Cache-hit share of every prompt token: reads plus writes count as input. */
export function sessionCacheHitPercent(usage: SessionUsage): number | null {
  return usage.inputTokens > 0
    ? Math.round((usage.cachedInputTokens / usage.inputTokens) * 100)
    : null;
}

/** Mean wall-clock duration of the turns that reported both timestamps. */
export function sessionAverageLatencyMs(usage: SessionUsage): number | null {
  return usage.durationMs !== null && usage.turnsWithDuration > 0
    ? usage.durationMs / usage.turnsWithDuration
    : null;
}
