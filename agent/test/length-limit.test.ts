import { describe, expect, test } from "bun:test";
import { QueryEngine, outputReserveTokens } from "@/core/agent";
import { applyRuntimeConfigOverrides } from "@/core/app/runtime";
import { createDefaultConfig } from "@/config/defaults";
import { OpenAICompatibleAdapter } from "@/provider/adapters";
import type { ProviderAdapter, ProviderRequest, ProviderStreamEvent } from "@/provider/core/contracts";
import { createToolRegistry, createToolServices, writeTool } from "@/runtime/tools";
import { createAppState } from "@/state/app";
import { createSessionState } from "@/state/session";
import { createStore } from "@/state/store";
import { asSessionId } from "@/shared/types";
import { tempDir } from "./helpers";

async function sse(chunks: unknown[], request: Partial<ProviderRequest> = {}) {
  let body: Record<string, unknown> = {};
  const server = Bun.serve({
    port: 0,
    async fetch(req) {
      body = await req.json();
      return new Response(chunks.map((c) => `data: ${JSON.stringify(c)}\n\n`).join("") + "data: [DONE]\n\n", { headers: { "content-type": "text/event-stream" } });
    }
  });
  const events: ProviderStreamEvent[] = [];
  const adapter = new OpenAICompatibleAdapter({ baseUrl: `http://localhost:${server.port}/v1` });
  for await (const e of adapter.stream({ model: "m", messages: [], ...request })) events.push(e);
  server.stop();
  return { body, events };
}

describe("Provider: Abbruch am Token-Limit und Denken", () => {
  test("finish_reason length kommt im completed-Ereignis an", async () => {
    const { events } = await sse([{ choices: [{ delta: { reasoning: "hm" } }] }, { choices: [{ delta: {}, finish_reason: "length" }] }]);
    expect(events.at(-1)).toEqual({ type: "completed", finishReason: "length" });
  });
  test("abgeschnittener Tool-Aufruf wird nicht ausgeführt, vollständige schon", async () => {
    const call = (index: number, args: string) => ({ choices: [{ delta: { tool_calls: [{ index, id: `c${index}`, function: { name: "write", arguments: args } }] } }] });
    const { events } = await sse([call(0, '{"file_path":"a"}'), call(1, '{"file_path":"b","content":"hal'), { choices: [{ delta: {}, finish_reason: "length" }] }]);
    expect(events.filter((e) => e.type === "tool_call").map((e) => (e as { toolCallId: string }).toolCallId)).toEqual(["c0"]);
  });
  test("reasoning off und Ausgabelimit stehen in der Anfrage", async () => {
    const { body } = await sse([], { reasoning: "off", maxOutputTokens: 777 });
    expect(body.reasoning_effort).toBe("none");
    expect(body.max_tokens).toBe(777);
  });
  test("Negativ: ohne Angabe wird nichts zum Denken mitgeschickt", async () => {
    const { body } = await sse([]);
    expect("reasoning_effort" in body).toBe(false);
  });
});

class ScriptedProvider implements ProviderAdapter {
  id = "scripted";
  capabilities = { supported: [] };
  requests: ProviderRequest[] = [];
  constructor(private readonly script: ProviderStreamEvent[][]) {}
  async *stream(request: ProviderRequest): AsyncIterable<ProviderStreamEvent> {
    const step = this.script[Math.min(this.requests.length, this.script.length - 1)];
    this.requests.push(request);
    yield* step;
  }
}

async function engineFor(provider: ProviderAdapter, dir: string) {
  const app = createAppState();
  app.permissionContext.mode = "bypassPermissions";
  return new QueryEngine({
    provider, toolRegistry: createToolRegistry([writeTool]), appStore: createStore(app),
    sessionStore: createStore(createSessionState(asSessionId("s"), dir)), runtimeContext: { cwd: dir, isGitRepository: false },
    services: createToolServices(), systemPrompt: "SYS", contextTokens: 32768
  });
}

describe("Agent-Loop: Antwort am Token-Limit", () => {
  const cut: ProviderStreamEvent[] = [{ type: "reasoning_delta", text: "grübel" }, { type: "completed", finishReason: "length" }];
  test("arbeitet ohne Denken weiter und legt die Datei an", async () => {
    const dir = await tempDir();
    const provider = new ScriptedProvider([
      cut,
      [{ type: "tool_call", toolName: "write", toolCallId: "w", input: { file_path: "a.txt", content: "hallo" } }, { type: "completed", finishReason: "tool_calls" }],
      [{ type: "text_delta", text: "fertig" }, { type: "completed", finishReason: "stop" }]
    ]);
    const result = await (await engineFor(provider, dir)).runTurn({ prompt: "baue a.txt" });
    expect(result.assistantText).toBe("fertig");
    expect(await Bun.file(`${dir}/a.txt`).text()).toBe("hallo");
    expect(provider.requests[1].reasoning).toBe("off");
    expect(JSON.stringify(provider.requests[1].messages)).toContain("Token-Limit");
    expect(provider.requests[0].maxOutputTokens).toBe(outputReserveTokens(32768));
  });
  test("Negativ: bricht nach wenigen Versuchen sichtbar ab statt endlos oder stumm", async () => {
    const provider = new ScriptedProvider([cut]);
    const result = await (await engineFor(provider, await tempDir())).runTurn({ prompt: "x" });
    expect(result.stoppedBy).toBe("length");
    expect(result.assistantText).toContain("Token-Limit");
    expect(provider.requests.length).toBeLessThanOrEqual(4);
  });
});

describe("Konfiguration", () => {
  test("Antwortreserve wächst mit dem Fenster, 8k bleibt wie bisher", () => {
    expect(outputReserveTokens(8192)).toBe(1536);
    expect(outputReserveTokens(32768)).toBe(8192);
  });
  test("provider, baseUrl und reasoning kommen aus den Settings, CLI hat Vorrang", () => {
    const settings = { provider: "openai-compatible", baseUrl: "http://x/v1", reasoning: "off" as const };
    const config = applyRuntimeConfigOverrides(createDefaultConfig(), settings);
    expect(config.providerId).toBe("openai-compatible");
    expect(config.providerSettings.openaiCompatible.baseUrl).toBe("http://x/v1");
    expect(config.reasoning).toBe("off");
    expect(applyRuntimeConfigOverrides(createDefaultConfig(), settings, { providerId: "stub-local" }).providerId).toBe("stub-local");
  });
});
