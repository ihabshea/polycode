import type { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { useGT } from "gt-react";

import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { useQuietThreadProjection } from "../../state/entities";
import { useFormattingLocale } from "../../i18n/I18nProvider";
import {
  sessionAverageLatencyMs,
  sessionCacheHitPercent,
  summarizeSessionUsage,
} from "./sessionUsage.logic";
import { ThreadDetailsSection } from "./ThreadDetailsSection";

function formatExact(value: number, locale: string | undefined): string {
  return value.toLocaleString(locale);
}

function formatDurationMs(ms: number): string {
  if (ms < 1_000) return `${Math.round(ms)} ms`;
  if (ms < 60_000) return `${(ms / 1_000).toFixed(1)} s`;
  const minutes = Math.floor(ms / 60_000);
  return `${minutes}m ${Math.round((ms - minutes * 60_000) / 1_000)}s`;
}

function formatMoney(cost: { readonly amount: number; readonly currency: string }): string {
  try {
    return new Intl.NumberFormat(undefined, {
      style: "currency",
      currency: cost.currency,
      maximumFractionDigits: 4,
    }).format(cost.amount);
  } catch {
    return `${cost.amount.toFixed(4)} ${cost.currency}`;
  }
}

/**
 * Session-level usage for the thread details panel: provider-reported tokens,
 * cache hit share, request count, latency, and a provider-reported cost when
 * the agent sends one. Distinct from the usage page, which aggregates history
 * across environments.
 */
export function ThreadDetailsSessionUsage(props: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
}) {
  const gt = useGT();
  const locale = useFormattingLocale();
  const ref = scopeThreadRef(props.environmentId, props.threadId);
  const projection = useQuietThreadProjection(ref)?.projection ?? null;
  const turns = projection?.providerTurns ?? [];
  const cost =
    projection?.providerThreads.find((thread) => thread.contextUsage?.cost != null)?.contextUsage
      ?.cost ?? null;
  const usage = summarizeSessionUsage({ turns, cost });
  if (usage.requests === 0) return null;
  const reportedLabel = usage.partial
    ? gt({ context: "session usage source" })`Partially reported`
    : gt({ context: "session usage source" })`Reported by provider`;
  const cacheHit = sessionCacheHitPercent(usage);
  const averageDuration = sessionAverageLatencyMs(usage);
  const rows: ReadonlyArray<{ readonly label: string; readonly value: string }> = [
    {
      label: gt({ context: "session usage row" })`Input`,
      value: formatExact(usage.inputTokens, locale),
    },
    {
      label: gt({ context: "session usage row" })`Cached input`,
      value: `${formatExact(usage.cachedInputTokens, locale)}${
        cacheHit === null ? "" : ` · ${cacheHit}%`
      }`,
    },
    ...(usage.cacheCreationTokens > 0
      ? [
          {
            label: gt({ context: "session usage row" })`Cache write`,
            value: formatExact(usage.cacheCreationTokens, locale),
          },
        ]
      : []),
    {
      label: gt({ context: "session usage row" })`Output`,
      value: `${formatExact(usage.outputTokens, locale)}${
        usage.reasoningTokens > 0
          ? ` · ${gt`${{ reasoning: formatExact(usage.reasoningTokens, locale) }} reasoning`}`
          : ""
      }`,
    },
    {
      label: gt({ context: "session usage row" })`Requests`,
      value: formatExact(usage.requests, locale),
    },
    ...(averageDuration === null
      ? []
      : [
          {
            label: gt({ context: "session usage row" })`Latency`,
            value: gt`${{ duration: formatDurationMs(averageDuration) }} avg`,
          },
        ]),
  ];
  return (
    <ThreadDetailsSection
      headingId="thread-details-session-usage-heading"
      title={gt`Session usage`}
    >
      <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-1 text-xs">
        {rows.map((row) => (
          <div key={row.label} className="contents">
            <span className="truncate text-muted-foreground">{row.label}</span>
            <span className="tabular-nums">{row.value}</span>
          </div>
        ))}
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-2xs text-muted-foreground">
        <span>{reportedLabel}</span>
        {usage.cost !== null ? (
          <>
            <span aria-hidden>·</span>
            <span>{gt`Cost ${{ cost: formatMoney(usage.cost) }}`}</span>
          </>
        ) : null}
        <span aria-hidden>·</span>
        <span>{gt`Cache hit ${{ percent: cacheHit ?? 0 }}%`}</span>
      </div>
    </ThreadDetailsSection>
  );
}
