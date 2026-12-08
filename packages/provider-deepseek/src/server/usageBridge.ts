/**
 * Reads the DSH `dsh-usage-bridge` sidecar: one record per model request with
 * exact token buckets and wall-clock duration, which is the only source of
 * per-request counts, latency, and cache accounting the harness exposes.
 */

export interface DeepSeekUsageBuckets {
  readonly uncachedInputTokens: number;
  readonly cachedInputTokens: number;
  readonly cacheCreationTokens: number;
  readonly outputTokens: number;
  readonly reasoningTokens: number;
}

export interface DeepSeekUsageRequest {
  readonly sessionId: string;
  readonly turn: number;
  readonly step: number;
  readonly atMs: number;
  readonly durationMs: number | null;
  readonly provider: string | null;
  readonly model: string | null;
  readonly interrupted: boolean;
  readonly usage: DeepSeekUsageBuckets;
}

const isCount = (value: unknown): value is number =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= 0;

const numberOrNull = (value: unknown): number | null =>
  typeof value === "number" && Number.isFinite(value) ? value : null;

/**
 * Decode one sidecar line. Only `kind: "request"` lines describe billable model
 * work; turn boundaries and selection records are ignored by the parser.
 */
export function parseDeepSeekUsageLine(line: string): DeepSeekUsageRequest | null {
  if (line.trim().length === 0) return null;
  let raw: unknown;
  try {
    raw = JSON.parse(line);
  } catch {
    return null;
  }
  if (typeof raw !== "object" || raw === null) return null;
  const record = raw as Record<string, unknown>;
  if (record.kind !== "request") return null;
  const sessionId = typeof record.sessionId === "string" ? record.sessionId : null;
  const turn = typeof record.turn === "number" ? record.turn : null;
  const step = typeof record.step === "number" ? record.step : null;
  const atMs = numberOrNull(record.at);
  const usage =
    typeof record.usage === "object" && record.usage !== null
      ? (record.usage as Record<string, unknown>)
      : null;
  if (sessionId === null || turn === null || step === null || atMs === null || usage === null) {
    return null;
  }
  const input = numberOrNull(usage.inputTokens);
  const output = numberOrNull(usage.outputTokens);
  if (input === null || output === null) return null;
  const cacheRead = numberOrNull(usage.cacheReadTokens) ?? 0;
  const cacheWrite = numberOrNull(usage.cacheWriteTokens) ?? 0;
  const reasoning = numberOrNull(usage.reasoningTokens) ?? 0;
  return {
    sessionId,
    turn,
    step,
    atMs,
    durationMs: numberOrNull(record.durationMs),
    provider: typeof record.provider === "string" ? record.provider : null,
    model: typeof record.model === "string" ? record.model : null,
    interrupted: record.interrupted === true,
    usage: {
      uncachedInputTokens: isCount(input) ? input : 0,
      cachedInputTokens: isCount(cacheRead) ? cacheRead : 0,
      cacheCreationTokens: isCount(cacheWrite) ? cacheWrite : 0,
      outputTokens: isCount(output) ? output : 0,
      // Reasoning is a subset of output; never let it exceed its parent.
      reasoningTokens: Math.min(isCount(reasoning) ? reasoning : 0, isCount(output) ? output : 0),
    },
  };
}

/** Split complete lines from a possibly torn trailing line. */
export function splitCompleteLines(chunk: string): {
  readonly lines: ReadonlyArray<string>;
  readonly rest: string;
} {
  const lastNewline = chunk.lastIndexOf("\n");
  if (lastNewline < 0) return { lines: [], rest: chunk };
  return {
    lines: chunk
      .slice(0, lastNewline)
      .split("\n")
      .filter((line) => line.length > 0),
    rest: chunk.slice(lastNewline + 1),
  };
}

/**
 * An incremental tail over one sidecar file. `consume` returns the records for
 * one session that appeared since the previous call, which is exactly the work
 * one ACP prompt did.
 */
export class DeepSeekUsageTail {
  private offset = 0;
  private remainder = "";

  private readonly readFile: (path: string) => string | null;

  constructor(readFile: (path: string) => string | null) {
    this.readFile = readFile;
  }

  /** Records for `sessionId` appended since the last call. */
  consume(path: string, sessionId: string): ReadonlyArray<DeepSeekUsageRequest> {
    const records = this.readNew(path);
    return records.filter((record) => record.sessionId === sessionId);
  }

  /** Every complete new record, regardless of session. */
  readNew(path: string): ReadonlyArray<DeepSeekUsageRequest> {
    const content = this.readFile(path);
    if (content === null) return [];
    if (content.length < this.offset) {
      // Truncated or rotated: start over rather than skipping the new records.
      this.offset = 0;
      this.remainder = "";
    }
    if (content.length === this.offset) return [];
    const chunk = this.remainder + content.slice(this.offset);
    this.offset = content.length;
    const { lines, rest } = splitCompleteLines(chunk);
    this.remainder = rest;
    const records: DeepSeekUsageRequest[] = [];
    for (const line of lines) {
      const record = parseDeepSeekUsageLine(line);
      if (record !== null) records.push(record);
    }
    return records;
  }
}
