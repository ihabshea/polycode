# dsh-usage-bridge

A zero-dependency [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) profile plugin used by
T3 Code's DeepSeek provider.

DSH's ACP bridge reports context occupancy (`usage_update` with `used`/`size`) but not the exact
per-request token buckets a billing view needs. This plugin subscribes to the committed session
event stream (`ctx.on("session/event")`) and appends newline-delimited JSON records to
`$DSH_USAGE_LOG`:

| `kind`            | Payload                                                                                              |
| ----------------- | ---------------------------------------------------------------------------------------------------- |
| `request`         | `turn`, `step`, `provider`, `model`, `usage` buckets, `startedAt`, `at`, `durationMs`, `interrupted` |
| `turn-end`        | `turn`, `at`, `reason`                                                                               |
| `model-selection` | `provider`, `model`, `reasoningEffort`                                                               |

The writer never throws into the harness: a failed append is reported once on stderr and then
disabled for the session. Stdout stays reserved for ACP frames.
