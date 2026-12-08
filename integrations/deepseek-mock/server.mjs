/**
 * A contract-accurate mock of DeepSeek's Anthropic-format Messages API
 * (`POST {base}/v1/messages`, `x-api-key`, SSE). A scenario decides the blocks
 * each request returns; it is a test double, not a model emulator.
 */

import * as NodeHttp from "node:http";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";

const DEFAULT_API_KEY = "mock-deepseek-key";

/** @param {{ port?: number, host?: string, apiKey?: string, scenario?: string|ReadonlyArray<MockReply>|((ctx: any) => MockReply|Promise<MockReply>) }} [options] */
export function createMockDeepSeek(options = {}) {
  const apiKey = options.apiKey ?? DEFAULT_API_KEY;
  const scenario = options.scenario ?? [{ text: "Mock DeepSeek response." }];
  const requests = [];
  let requestIndex = 0;
  const server = NodeHttp.createServer(async (req, res) => {
    try {
      await handle(req, res);
    } catch (error) {
      if (!res.headersSent) {
        res.writeHead(500, { "content-type": "application/json" });
        res.end(
          JSON.stringify({ type: "error", error: { type: "api_error", message: String(error) } }),
        );
      } else {
        res.end();
      }
    }
  });

  async function handle(req, res) {
    const url = new URL(req.url ?? "/", "http://localhost");
    if (req.method === "GET" && (url.pathname === "/health" || url.pathname === "/")) {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ ok: true, requests: requestIndex }));
      return;
    }
    if (!url.pathname.endsWith("/messages") || req.method !== "POST") {
      res.writeHead(404, { "content-type": "application/json" });
      res.end(
        JSON.stringify({ type: "error", error: { type: "not_found_error", message: "not found" } }),
      );
      return;
    }
    if (req.headers["x-api-key"] !== apiKey) {
      res.writeHead(401, { "content-type": "application/json" });
      res.end(
        JSON.stringify({
          type: "error",
          error: { type: "authentication_error", message: "invalid x-api-key" },
        }),
      );
      return;
    }
    const raw = await readBody(req);
    let body;
    try {
      body = JSON.parse(raw);
    } catch {
      res.writeHead(400, { "content-type": "application/json" });
      res.end(
        JSON.stringify({
          type: "error",
          error: { type: "invalid_request_error", message: "invalid JSON" },
        }),
      );
      return;
    }
    const index = requestIndex++;
    const ctx = {
      index,
      body,
      apiKey,
      model: body.model,
      tools: Array.isArray(body.tools) ? body.tools : [],
      messages: Array.isArray(body.messages) ? body.messages : [],
      toolNames: (Array.isArray(body.tools) ? body.tools : [])
        .map((tool) => tool?.name)
        .filter(Boolean),
      toolResultTexts: collectToolResults(body.messages),
      lastUserText: lastUserText(body.messages),
    };
    requests.push(ctx);
    const reply = await resolveReply(scenario, ctx);
    if (reply.status !== undefined && reply.status !== 200) {
      res.writeHead(reply.status, { "content-type": "application/json" });
      res.end(
        JSON.stringify({
          type: "error",
          error: { type: "api_error", message: reply.errorMessage ?? "mock failure" },
        }),
      );
      return;
    }
    if (body.stream === false) {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify(nonStreamingMessage(reply, body.model, ctx)));
      return;
    }
    res.writeHead(200, {
      "content-type": "text/event-stream; charset=utf-8",
      "cache-control": "no-cache",
      connection: "keep-alive",
      "x-request-id": `mock-${index}`,
    });
    await streamReply(res, reply, ctx);
  }

  function nonStreamingMessage(reply, model, ctx) {
    const content = [];
    if (reply.thinking)
      content.push({ type: "thinking", thinking: reply.thinking, signature: "mock-signature" });
    if (reply.text) content.push({ type: "text", text: reply.text });
    for (const [callIndex, call] of (reply.toolCalls ?? []).entries()) {
      content.push({
        type: "tool_use",
        id: `toolu_mock_${ctx.index}_${callIndex}`,
        name: call.name,
        input: call.input ?? {},
      });
    }
    return {
      id: `msg_mock_${ctx.index}`,
      type: "message",
      role: "assistant",
      model,
      content,
      stop_reason:
        reply.stopReason ?? ((reply.toolCalls ?? []).length > 0 ? "tool_use" : "end_turn"),
      stop_sequence: null,
      usage: usageFor(reply, ctx),
    };
  }

  async function streamReply(res, reply, ctx) {
    const send = (eventName, data) => {
      res.write(`event: ${eventName}\ndata: ${JSON.stringify(data)}\n\n`);
    };
    send("message_start", {
      type: "message_start",
      message: {
        id: `msg_mock_${ctx.index}`,
        type: "message",
        role: "assistant",
        model: ctx.model,
        content: [],
        stop_reason: null,
        stop_sequence: null,
        usage: usageFor(reply, ctx, true),
      },
    });
    let blockIndex = 0;
    if (reply.thinking) {
      send("content_block_start", {
        type: "content_block_start",
        index: blockIndex,
        content_block: { type: "thinking", thinking: "" },
      });
      for (const piece of chunkText(reply.thinking, 96)) {
        await wait(reply.delayMs ?? 0);
        send("content_block_delta", {
          type: "content_block_delta",
          index: blockIndex,
          delta: { type: "thinking_delta", thinking: piece },
        });
      }
      send("content_block_delta", {
        type: "content_block_delta",
        index: blockIndex,
        delta: { type: "signature_delta", signature: "mock-signature" },
      });
      send("content_block_stop", { type: "content_block_stop", index: blockIndex++ });
    }
    if (reply.text) {
      send("content_block_start", {
        type: "content_block_start",
        index: blockIndex,
        content_block: { type: "text", text: "" },
      });
      for (const piece of chunkText(reply.text, 64)) {
        await wait(reply.delayMs ?? 0);
        send("content_block_delta", {
          type: "content_block_delta",
          index: blockIndex,
          delta: { type: "text_delta", text: piece },
        });
      }
      send("content_block_stop", { type: "content_block_stop", index: blockIndex++ });
    }
    for (const [callIndex, call] of (reply.toolCalls ?? []).entries()) {
      const id = `toolu_mock_${ctx.index}_${callIndex}`;
      send("content_block_start", {
        type: "content_block_start",
        index: blockIndex,
        content_block: { type: "tool_use", id, name: call.name, input: {} },
      });
      const json = JSON.stringify(call.input ?? {});
      for (const piece of chunkText(json, 48)) {
        await wait(0);
        send("content_block_delta", {
          type: "content_block_delta",
          index: blockIndex,
          delta: { type: "input_json_delta", partial_json: piece },
        });
      }
      send("content_block_stop", { type: "content_block_stop", index: blockIndex++ });
    }
    send("message_delta", {
      type: "message_delta",
      delta: {
        stop_reason:
          reply.stopReason ?? ((reply.toolCalls ?? []).length > 0 ? "tool_use" : "end_turn"),
        stop_sequence: null,
      },
      usage: usageFor(reply, ctx),
    });
    send("message_stop", { type: "message_stop" });
    res.end();
  }

  return {
    server,
    requests,
    get requestCount() {
      return requestIndex;
    },
    listen() {
      return new Promise((resolve) => {
        server.listen(options.port ?? 0, options.host ?? "127.0.0.1", () => {
          const address = server.address();
          resolve({
            port: typeof address === "object" && address !== null ? address.port : 0,
            url: `http://${options.host ?? "127.0.0.1"}:${typeof address === "object" && address !== null ? address.port : 0}`,
          });
        });
      });
    },
    close() {
      return new Promise((resolve) => server.close(() => resolve()));
    },
  };
}

function usageFor(reply, ctx, start = false) {
  const usage = reply.usage ?? {};
  const input = usage.input ?? estimateInput(ctx);
  const cacheRead = usage.cacheRead ?? 0;
  const cacheWrite = usage.cacheWrite ?? 0;
  return {
    input_tokens: input,
    output_tokens: start ? 0 : (usage.output ?? 42),
    ...(cacheRead > 0 ? { cache_read_input_tokens: cacheRead } : {}),
    ...(cacheWrite > 0 ? { cache_creation_input_tokens: cacheWrite } : {}),
  };
}

function estimateInput(ctx) {
  const text = JSON.stringify(ctx?.body?.messages ?? []);
  return Math.max(1, Math.ceil(text.length / 4));
}

function collectToolResults(messages) {
  const out = [];
  for (const message of messages ?? []) {
    if (!Array.isArray(message?.content)) continue;
    for (const block of message.content) {
      if (block?.type === "tool_result") out.push(textOf(block.content));
    }
  }
  return out;
}

function lastUserText(messages) {
  const list = messages ?? [];
  for (let i = list.length - 1; i >= 0; i -= 1) {
    const message = list[i];
    if (message?.role !== "user") continue;
    if (typeof message.content === "string") return message.content;
    if (Array.isArray(message.content)) {
      const texts = message.content
        .filter((block) => block?.type === "text")
        .map((block) => block.text);
      if (texts.length > 0) return texts.join("\n");
    }
  }
  return "";
}

function textOf(content) {
  if (typeof content === "string") return content;
  if (Array.isArray(content))
    return content.map((block) => (typeof block?.text === "string" ? block.text : "")).join("\n");
  return "";
}

function chunkText(text, size) {
  const chunks = [];
  for (let index = 0; index < text.length; index += size)
    chunks.push(text.slice(index, index + size));
  return chunks;
}

function wait(ms) {
  return ms > 0 ? new Promise((resolve) => setTimeout(resolve, ms)) : Promise.resolve();
}

async function resolveReply(scenario, ctx) {
  if (typeof scenario === "function") return (await scenario(ctx)) ?? { text: "" };
  if (Array.isArray(scenario))
    return scenario[Math.min(ctx.index, scenario.length - 1)] ?? { text: "" };
  if (typeof scenario === "string") {
    const loaded = await import(NodeURL.pathToFileURL(NodePath.resolve(scenario)).href);
    return resolveReply(loaded.default ?? loaded, ctx);
  }
  return { text: "" };
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on("data", (chunk) => chunks.push(chunk));
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

const isMain =
  process.argv[1] !== undefined &&
  import.meta.url === NodeURL.pathToFileURL(NodePath.resolve(process.argv[1])).href;
if (isMain) {
  const scenarioPath = process.argv[2] ?? undefined;
  const port = Number(process.env.MOCK_PORT ?? 8137);
  const apiKey = process.env.MOCK_API_KEY ?? DEFAULT_API_KEY;
  const mock = createMockDeepSeek({ port, apiKey, scenario: scenarioPath });
  const { url } = await mock.listen();
  console.log(
    `mock DeepSeek Messages API listening on ${url} (api key ${apiKey.length} chars, scenario ${scenarioPath ?? "default"})`,
  );
  for (const signal of ["SIGINT", "SIGTERM"]) {
    process.on(signal, async () => {
      await mock.close();
      process.exit(0);
    });
  }
}
