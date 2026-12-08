# Integration harness

Deterministic end-to-end tests for the parts of this fork that cannot be unit tested: the DeepSeek
provider's process/ACP/tool loop, token accounting, session persistence, concurrent sessions, and
authentication.

| Path                                                       | Purpose                                                                                                                                                                                                    |
| ---------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [`deepseek-mock/`](./deepseek-mock/server.mjs)             | Contract-accurate mock of DeepSeek's Anthropic-compatible Messages API (SSE, tool calls, cache token fields, auth failures)                                                                                |
| [`dsh-usage-bridge/`](./dsh-usage-bridge/index.js)         | The zero-dependency harness plugin every managed DeepSeek home installs; the provider embeds the same source                                                                                               |
| [`e2e/deepseek-workflow.mjs`](./e2e/deepseek-workflow.mjs) | One command that proves the whole product: repository investigation, file edits, test execution, failure diagnosis, fix, session restoration, usage persistence, concurrent sessions, and auth regressions |

## Run it

```sh
# Node 26, pnpm install, a built server bundle, and `dsh` installed on PATH.
pnpm --filter t3 build:bundle
node integrations/e2e/deepseek-workflow.mjs
```

The harness prints one line per check and exits non-zero on the first failure. It uses only
temporary directories and a free TCP port, and it kills every process it starts.

## Live DeepSeek verification

The mock proves the harness _contract_. A live check requires a real key:

```sh
DEEPSEEK_API_KEY=sk-... node integrations/e2e/deepseek-live.mjs
```

That script sends one real turn through the harness, asserts that the reply is non-empty and that
provider-reported usage reached the turn projection, and reports what it actually observed. It is
not run in CI and its results are not reproducible without credentials.
