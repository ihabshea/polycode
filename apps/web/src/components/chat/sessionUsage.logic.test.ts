import { describe, expect, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";

import type { OrchestrationV2ProviderTurn } from "@t3tools/contracts";

import {
  sessionAverageLatencyMs,
  sessionCacheHitPercent,
  summarizeSessionUsage,
} from "./sessionUsage.logic.ts";

const turn = (input: {
  readonly startedAt: string;
  readonly completedAt: string | null;
  readonly usage?: OrchestrationV2ProviderTurn["turnTokenUsage"];
}): OrchestrationV2ProviderTurn =>
  ({
    id: `turn-${input.startedAt}`,
    startedAt: DateTime.makeUnsafe(input.startedAt),
    completedAt: input.completedAt === null ? null : DateTime.makeUnsafe(input.completedAt),
    ...(input.usage === undefined ? {} : { turnTokenUsage: input.usage }),
  }) as OrchestrationV2ProviderTurn;

const usage = {
  usageScope: "main_agent" as const,
  usageStatus: "complete" as const,
  hasSubagents: false,
  inputTokens: 1_000,
  outputTokens: 200,
  cachedInputTokens: 600,
  cacheCreationTokens: 100,
  reasoningTokens: 80,
};

describe("summarizeSessionUsage", () => {
  it("sums provider buckets across turns and derives latency", () => {
    const summary = summarizeSessionUsage({
      turns: [
        turn({
          startedAt: "2026-01-01T00:00:00.000Z",
          completedAt: "2026-01-01T00:00:02.000Z",
          usage,
        }),
        turn({
          startedAt: "2026-01-01T00:01:00.000Z",
          completedAt: "2026-01-01T00:01:04.000Z",
          usage: { ...usage, inputTokens: 2_000, cachedInputTokens: 1_200, outputTokens: 400 },
        }),
      ],
      cost: { amount: 0.0123, currency: "USD" },
    });
    expect(summary.requests).toBe(2);
    expect(summary.inputTokens).toBe(3_000);
    expect(summary.cachedInputTokens).toBe(1_800);
    expect(summary.outputTokens).toBe(600);
    expect(summary.reasoningTokens).toBe(160);
    expect(summary.durationMs).toBe(6_000);
    expect(sessionAverageLatencyMs(summary)).toBe(3_000);
    expect(sessionCacheHitPercent(summary)).toBe(60);
    expect(summary.cost).toEqual({ amount: 0.0123, currency: "USD" });
    expect(summary.reported).toBe(true);
  });

  it("skips turns the provider could not report", () => {
    const summary = summarizeSessionUsage({
      turns: [
        turn({
          startedAt: "2026-01-01T00:00:00.000Z",
          completedAt: "2026-01-01T00:00:01.000Z",
          usage: { usageScope: "main_agent", usageStatus: "unavailable", hasSubagents: false },
        }),
      ],
      cost: null,
    });
    expect(summary.requests).toBe(0);
    expect(sessionCacheHitPercent(summary)).toBeNull();
    expect(sessionAverageLatencyMs(summary)).toBeNull();
  });

  it("keeps a provider's reported partial status", () => {
    const summary = summarizeSessionUsage({
      turns: [
        turn({
          startedAt: "2026-01-01T00:00:00.000Z",
          completedAt: null,
          usage: { ...usage, usageStatus: "partial" },
        }),
      ],
      cost: null,
    });
    expect(summary.requests).toBe(1);
    expect(summary.partial).toBe(true);
    expect(summary.reported).toBe(false);
    expect(sessionAverageLatencyMs(summary)).toBeNull();
  });
});
