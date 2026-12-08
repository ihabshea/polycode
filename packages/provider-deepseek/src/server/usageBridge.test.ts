import { describe, expect, it } from "@effect/vitest";

import { DeepSeekUsageTail, parseDeepSeekUsageLine, splitCompleteLines } from "./usageBridge.ts";

const line = (overrides: Record<string, unknown> = {}) =>
  JSON.stringify({
    v: 1,
    kind: "request",
    sessionId: "session-1",
    turn: 2,
    step: 3,
    at: 1_700_000_000_000,
    startedAt: 1_699_999_999_500,
    durationMs: 500,
    provider: "deepseek-official",
    model: "deepseek-v4-flash",
    interrupted: false,
    usage: {
      inputTokens: 1000,
      outputTokens: 200,
      totalTokens: 1220,
      cacheReadTokens: 300,
      cacheWriteTokens: 0,
      reasoningTokens: 120,
    },
    ...overrides,
  });

describe("parseDeepSeekUsageLine", () => {
  it("decodes exact provider buckets", () => {
    const record = parseDeepSeekUsageLine(line());
    expect(record).not.toBeNull();
    expect(record?.usage).toEqual({
      uncachedInputTokens: 1000,
      cachedInputTokens: 300,
      cacheCreationTokens: 0,
      outputTokens: 200,
      reasoningTokens: 120,
    });
    expect(record?.durationMs).toBe(500);
    expect(record?.model).toBe("deepseek-v4-flash");
  });

  it("ignores non-request and malformed lines", () => {
    expect(parseDeepSeekUsageLine(JSON.stringify({ kind: "turn-end", turn: 1 }))).toBeNull();
    expect(parseDeepSeekUsageLine("{not json")).toBeNull();
    expect(parseDeepSeekUsageLine("")).toBeNull();
  });

  it("never reports reasoning above output", () => {
    const record = parseDeepSeekUsageLine(
      line({ usage: { inputTokens: 1, outputTokens: 2, reasoningTokens: 5 } }),
    );
    expect(record?.usage.reasoningTokens).toBe(2);
  });
});

describe("splitCompleteLines", () => {
  it("keeps a torn trailing line for the next read", () => {
    expect(splitCompleteLines('{"a":1}\n{"b"')).toEqual({
      lines: ['{"a":1}'],
      rest: '{"b"',
    });
  });
});

describe("DeepSeekUsageTail", () => {
  it("consumes only new records for one session", () => {
    let content = `${line({ sessionId: "a" })}\n`;
    const tail = new DeepSeekUsageTail(() => content);
    expect(tail.consume("/usage.jsonl", "a")).toHaveLength(1);
    expect(tail.consume("/usage.jsonl", "a")).toHaveLength(0);
    content += `${line({ sessionId: "b", at: 1_700_000_001_000 })}\n`;
    content += `${line({ sessionId: "a", at: 1_700_000_002_000 })}\n`;
    const next = tail.consume("/usage.jsonl", "a");
    expect(next).toHaveLength(1);
    expect(next[0]?.atMs).toBe(1_700_000_002_000);
  });

  it("restarts when the log is rotated", () => {
    let content = `${line({ sessionId: "a" })}\n${line({ sessionId: "a", at: 1_700_000_001_000 })}\n`;
    const tail = new DeepSeekUsageTail(() => content);
    expect(tail.consume("/usage.jsonl", "a")).toHaveLength(2);
    content = `${line({ sessionId: "a", at: 1_700_000_005_000 })}\n`;
    expect(tail.consume("/usage.jsonl", "a")).toHaveLength(1);
  });

  it("returns nothing when the file is absent", () => {
    const tail = new DeepSeekUsageTail(() => null);
    expect(tail.consume("/missing.jsonl", "a")).toHaveLength(0);
  });
});
