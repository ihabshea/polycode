/**
 * The DSH profile plugin installed into every managed harness home, embedded so
 * the provider bundle needs no runtime asset lookup. `integrations/dsh-usage-bridge/index.js`
 * is the canonical copy and a unit test keeps the two byte-identical.
 */
export const DSH_USAGE_BRIDGE_SOURCE = `/**
 * dsh-usage-bridge: a zero-dependency DSH profile plugin.
 *
 * DSH's ACP surface only carries context occupancy (\`usage_update\` used/size).
 * This plugin observes the committed session event stream and appends one
 * JSON record per model request (and turn boundary) to the file named by
 * \`DSH_USAGE_LOG\`, so an ACP client such as Polycode can attribute exact token
 * usage (including cache-read/cache-write and reasoning buckets) to the
 * turn it belongs to.
 *
 * Records are append-only, newline-delimited JSON. The client is expected to
 * track byte offsets and tolerate a partially written trailing line.
 */

import * as NodeFS from "node:fs";

export const name = "t3-usage-bridge";

/**
 * The plugin has no services of its own; it only observes the session event
 * stream, which every DSH profile that persists sessions publishes.
 */
export const inject = [];

/** @param {import("@deepseek-ai/cordis").Context} ctx */
export function apply(ctx) {
  const target = process.env.DSH_USAGE_LOG;
  if (!target || target.length === 0) return;
  /** @type {Map<string, { turn: number, step: number, startedAt: number }>} */
  const openSteps = new Map();
  let failed = false;

  const append = (record) => {
    if (failed) return;
    try {
      NodeFS.appendFileSync(target, JSON.stringify(record) + "\\n", "utf8");
    } catch (error) {
      // Never break a session because the sidecar is unwritable; report once.
      failed = true;
      // stdout belongs to ACP, so report failures on stderr only.
      console.error("[dsh-usage-bridge] cannot append to " + target + ": " + String(error));
    }
  };

  const sessionIdOf = (session) => String(session?.id ?? "");
  const base = (session) => ({ v: 1, sessionId: sessionIdOf(session), cwd: session?.cwd });

  ctx.on("session/event", (session, event) => {
    const data = event?.data;
    if (data === undefined) return;
    switch (event.type) {
      case "step/start":
        openSteps.set(sessionIdOf(session) + ":" + data.turn + ":" + data.step, {
          turn: data.turn,
          step: data.step,
          startedAt: event.time ?? Date.now(),
        });
        return;
      case "assistant/message": {
        const usage = data.usage;
        if (usage === undefined) return;
        const key = sessionIdOf(session) + ":" + data.turn + ":" + data.step;
        const open = openSteps.get(key);
        openSteps.delete(key);
        append({
          ...base(session),
          kind: "request",
          turn: data.turn,
          step: data.step,
          seq: event.seq,
          startedAt: open?.startedAt ?? null,
          at: event.time ?? Date.now(),
          durationMs: open === undefined ? null : (event.time ?? Date.now()) - open.startedAt,
          interrupted: data.interrupted === true,
          provider: data.message?.source?.provider ?? null,
          model: data.message?.source?.model ?? null,
          usage: {
            inputTokens: usage.inputTokens ?? null,
            outputTokens: usage.outputTokens ?? null,
            totalTokens: usage.totalTokens ?? null,
            cacheReadTokens: usage.cacheReadTokens ?? null,
            cacheWriteTokens: usage.cacheWriteTokens ?? null,
            reasoningTokens: usage.reasoningTokens ?? null,
          },
        });
        return;
      }
      case "turn/end":
        append({
          ...base(session),
          kind: "turn-end",
          turn: data.turn,
          seq: event.seq,
          at: event.time ?? Date.now(),
          reason: data.reason?.kind ?? null,
        });
        return;
      case "model/selection":
        append({
          ...base(session),
          kind: "model-selection",
          provider: data.provider ?? null,
          model: data.model ?? null,
          reasoningEffort: data.reasoningEffort ?? null,
          at: event.time ?? Date.now(),
        });
        return;
      default:
        return;
    }
  });
}
`;
