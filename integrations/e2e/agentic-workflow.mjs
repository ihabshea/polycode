/**
 * A scripted DeepSeek agent that performs a real agentic debugging workflow:
 * inspect the repository and run the tests, fix the first bug, rerun, fix the
 * second bug, rerun, then report what actually happened. It reacts to tool
 * results, so it exercises the harness's tools rather than the mock's knowledge.
 */
export default function scenario(ctx) {
  const bash = (command, description) => ({ name: "bash", input: { command, description } });
  const edit = (file_path, old_string, new_string) => ({
    name: "edit",
    input: { file_path, old_string, new_string },
  });
  const usage = (input, cacheRead, cacheWrite, output, reasoning) => ({
    input,
    cacheRead,
    cacheWrite,
    output,
    reasoning,
  });

  switch (ctx.index) {
    case 0:
      return {
        thinking: "Start by inspecting the repository and running the test suite.",
        toolCalls: [
          bash(
            "ls -la && sed -n 1,80p package.json && sed -n 1,120p src/math.js && sed -n 1,120p test/math.test.js && npm test",
            "Inspect the repository and run the tests",
          ),
        ],
        usage: usage(1200, 0, 400, 90, 40),
        delayMs: 2,
      };
    case 1: {
      const sawFailure = ctx.toolResultTexts.some((text) => /fail|Error/.test(text));
      if (!sawFailure) {
        return {
          text: "The test output did not show a failure, so I stopped without editing anything.",
          usage: usage(900, 400, 0, 20, 5),
        };
      }
      return {
        thinking: "`add` subtracts instead of adding. Fix it, then rerun the tests.",
        toolCalls: [
          edit(
            "src/math.js",
            "export function add(a, b) {\n  return a - b;\n}",
            "export function add(a, b) {\n  return a + b;\n}",
          ),
        ],
        usage: usage(500, 1500, 0, 70, 25),
        delayMs: 2,
      };
    }
    case 2:
      return {
        toolCalls: [bash("npm test 2>&1 || true", "Rerun the test suite")],
        usage: usage(380, 1900, 0, 60, 20),
        delayMs: 2,
      };
    case 3:
      return {
        thinking: "`multiply` adds instead of multiplying. Fix it, then rerun.",
        toolCalls: [
          edit(
            "src/math.js",
            "export function multiply(a, b) {\n  return a + b;\n}",
            "export function multiply(a, b) {\n  return a * b;\n}",
          ),
        ],
        usage: usage(300, 2100, 0, 65, 30),
        delayMs: 2,
      };
    case 4:
      return {
        toolCalls: [bash("npm test 2>&1 || true", "Run the full test suite again")],
        usage: usage(260, 2300, 0, 55, 15),
        delayMs: 2,
      };
    default: {
      const lastResult = ctx.toolResultTexts.at(-1) ?? "";
      const passing = /(?:#|ℹ) fail 0/.test(lastResult) && /(?:#|ℹ) pass 2/.test(lastResult);
      return {
        text: passing
          ? "Both failing tests are fixed: `add` now returns `a + b` and `multiply` returns `a * b`, " +
            "and the full test suite passes (`pass 2`, `fail 0`). Changed file: src/math.js."
          : `I could not get the suite green; the last test run reported: ${lastResult.slice(-400)}`,
        usage: usage(240, 2500, 0, 80, 20),
      };
    }
  }
}
