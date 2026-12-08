# Testing

The usual checks run from the repository root:

```sh
pnpm typecheck                      # effect-tsgo across packages
pnpm test                           # unit and integration suites
pnpm lint                           # oxlint with the repo's custom rules
pnpm run --filter polycode build:bundle   # production server bundle
```

## DeepSeek end-to-end acceptance

`integrations/e2e/deepseek-workflow.mjs` is the acceptance test for this fork's central claim: that
DeepSeek is a real agentic coding provider on a self-hosted server. It needs Node 26, an installed
`dsh`, and a built server bundle:

```sh
pnpm --filter polycode build:bundle
node integrations/e2e/deepseek-workflow.mjs
```

It builds a disposable repository with two real bugs, starts a contract-accurate mock of DeepSeek's
Messages API, starts the built server with a DeepSeek provider pointed at both, and drives one
complete workflow through the real CLI, provider process, ACP transport, and harness tools:

1. inspect the repository and run the failing tests,
2. edit `src/math.js` through the `edit` tool,
3. rerun the suite, observe the second failure, edit again,
4. rerun to green and report what actually happened,
5. assert the sidecar recorded every model request with cache buckets and latency,
6. assert T3 Code persisted provider-reported `turnTokenUsage` with model attribution,
7. restart the server and assert the thread and its usage survive,
8. run two DeepSeek threads concurrently and assert both complete on independent sessions,
9. assert pairing tokens are one-time, foreign-origin cookies are rejected, and anonymous
   requests are unauthenticated.

The mock is a test double for the _service_, not for the provider: the HTTP client, harness process,
ACP bridge, tool execution, approvals, usage bridge, persistence, and UI contracts are the real
ones.

### Live provider verification

A live check needs a real key:

```sh
DEEPSEEK_API_KEY=sk-... node integrations/e2e/deepseek-live.mjs
```

It sends one real turn, prints the reply, executed model, and token buckets, and exits non-zero if
no provider-reported usage reached T3 Code. Results depend on the account, the model, and the
network and are not reproducible without credentials.

## What is covered where

| Area                                                               | Tests                                                                |
| ------------------------------------------------------------------ | -------------------------------------------------------------------- |
| Provider settings, spawn environment, profile patch                | `packages/provider-deepseek/src/server/*.test.ts`                    |
| Sidecar parsing, tailing, rotation                                 | `packages/provider-deepseek/src/server/usageBridge.test.ts`          |
| Session usage aggregation and cache-hit/latency math               | `apps/web/src/components/chat/sessionUsage.logic.test.ts`            |
| Usage aggregation, merging, pricing                                | `apps/server/src/usage/**`, `packages/shared/src/usageMerge.test.ts` |
| Provider protocol and orchestration contracts                      | `apps/server/src/orchestration-v2/**`, `packages/provider-acp/**`    |
| Authentication and authorization                                   | `apps/server/src/auth/**`                                            |
| Full agentic workflow, usage persistence, restoration, concurrency | `integrations/e2e/deepseek-workflow.mjs`                             |
