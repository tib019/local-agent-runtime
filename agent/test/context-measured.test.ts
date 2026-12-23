import { describe, expect, test } from "bun:test";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { parseCliArgs } from "@/client/cli/args";
import { QueryEngine, historyBudgetChars, measuredCharsPerToken } from "@/core/agent";
import { loadOrCreateRuntimeState } from "@/persistence/session";
import { OpenAICompatibleAdapter } from "@/provider/adapters";
import type { ProviderAdapter, ProviderRequest, ProviderStreamEvent } from "@/provider/core/contracts";
import { bashTool, createToolRegistry, createToolServices, readTool } from "@/runtime/tools";
import { createAppState } from "@/state/app";
import { createSessionState } from "@/state/session";
import { createStore } from "@/state/store";
import { asSessionId } from "@/shared/types";
import { ctx, tempDir } from "./helpers";

const sizeOf = (r: ProviderRequest) => (r.systemPrompt?.length ?? 0) + JSON.stringify(r.tools ?? []).length + JSON.stringify(r.messages.flatMap((m) => m.parts)).length;

/** Zählt wie ein Modell, bei dem Code nur 2 Zeichen je Token hat. */
class DenseProvider implements ProviderAdapter {
  id = "dense";
  capabilities = { supported: [] };
  tokens: number[] = [];
  constructor(private readonly file: string, private readonly reads: number) {}
  async *stream(request: ProviderRequest): AsyncIterable<ProviderStreamEvent> {
    const promptTokens = Math.ceil(sizeOf(request) / 2);
    this.tokens.push(promptTokens);
    if (this.tokens.length <= this.reads) yield { type: "tool_call", toolName: "read", toolCallId: `r${this.tokens.length}`, input: { file_path: this.file } };
    else yield { type: "text_delta", text: "fertig" };
    yield { type: "completed", finishReason: "stop", promptTokens };
  }
}

describe("Kontext nach gemessenen Tokens", () => {
  test("dichter Code ergibt ein kleineres Budget, Ausreißer werden begrenzt", () => {
    expect(measuredCharsPerToken(20_000, 10_000)).toBeCloseTo(1.9);
    expect(measuredCharsPerToken(1_000_000, 1000)).toBe(4);
    expect(measuredCharsPerToken(100, 20)).toBeUndefined();
    expect(historyBudgetChars(9000, { contextTokens: 32768, charsPerToken: 2 })).toBeLessThan(historyBudgetChars(9000, { contextTokens: 32768 }));
  });
  test("langer Lauf mit Code bleibt im Fenster und lässt Platz für die Antwort", async () => {
    const dir = await tempDir();
    const file = join(dir, "code.ts");
    await writeFile(file, Array.from({ length: 150 }, (_, i) => `const a${i} = { b: [${i}], c: "${"x".repeat(30)}" };`).join("\n"));
    const provider = new DenseProvider(file, 14);
    const app = createAppState();
    app.permissionContext.mode = "bypassPermissions";
    const engine = new QueryEngine({
      provider, toolRegistry: createToolRegistry([readTool]), appStore: createStore(app), sessionStore: createStore(createSessionState(asSessionId("s"), dir)),
      runtimeContext: { cwd: dir, isGitRepository: false }, services: createToolServices(), systemPrompt: "SYS", contextTokens: 32768
    });
    expect((await engine.runTurn({ prompt: "lies" })).assistantText).toBe("fertig");
    expect(Math.max(...provider.tokens)).toBeLessThan(32768 - 4000);
  });
});

describe("Abgeschnittener Tool-Aufruf als Serverfehler", () => {
  const message = 'llama-server returned invalid tool call arguments for "bash": unexpected end of JSON input';
  const run = async (response: () => Response) => {
    const server = Bun.serve({ port: 0, fetch: response });
    const events: ProviderStreamEvent[] = [];
    for await (const e of new OpenAICompatibleAdapter({ baseUrl: `http://localhost:${server.port}/v1` }).stream({ model: "m", messages: [] })) events.push(e);
    server.stop(true);
    return events;
  };
  test("HTTP 500 und Fehler im Stream gelten als Token-Limit", async () => {
    expect(await run(() => Response.json({ error: { message } }, { status: 500 }))).toEqual([{ type: "completed", finishReason: "length" }]);
    const streamed = await run(() => new Response(`data: ${JSON.stringify({ error: { message } })}\n\n`, { headers: { "content-type": "text/event-stream" } }));
    expect(streamed[0]).toMatchObject({ type: "completed", finishReason: "length" });
  });
  test("Negativ: andere Serverfehler bleiben Fehler", async () => {
    expect((await run(() => Response.json({ error: { message: "model not found" } }, { status: 404 })))[0].type).toBe("error");
  });
  test("Token-Zahl der Anfrage kommt an", async () => {
    const events = await run(() => new Response(`data: ${JSON.stringify({ choices: [], usage: { prompt_tokens: 1234 } })}\n\ndata: [DONE]\n\n`, { headers: { "content-type": "text/event-stream" } }));
    expect(events.at(-1)).toMatchObject({ type: "completed", promptTokens: 1234 });
  });
});

test("nach langer Pause beginnt eine neue Sitzung statt der alten", async () => {
  const dir = await tempDir();
  const first = await loadOrCreateRuntimeState(dir);
  const old = { ...first.sessionState, context: { ...first.sessionState.context, lastUpdatedAt: new Date(Date.now() - 5 * 3_600_000).toISOString() } };
  await first.repository.saveSessionState(old);
  const later = await loadOrCreateRuntimeState(dir);
  expect(later.resumed).toBe(false);
  expect(later.sessionState.id).not.toBe(first.sessionState.id);
  expect((await loadOrCreateRuntimeState(dir)).resumed).toBe(true);
});

test("--new beginnt eine neue Sitzung, ohne Option wird fortgesetzt", async () => {
  const dir = await tempDir();
  const first = await loadOrCreateRuntimeState(dir);
  expect((await loadOrCreateRuntimeState(dir)).sessionState.id).toBe(first.sessionState.id);
  const fresh = await loadOrCreateRuntimeState(dir, true);
  expect(fresh.sessionState.id).not.toBe(first.sessionState.id);
  expect(fresh.resumed).toBe(false);
  expect((await loadOrCreateRuntimeState(dir)).sessionState.id).toBe(fresh.sessionState.id);
  expect(parseCliArgs(["--new", "--prompt", "x"]).fresh).toBe(true);
});

test.if(process.platform === "win32")("PowerShell liest und schreibt Umlaute richtig", async () => {
  const dir = await tempDir();
  await writeFile(join(dir, "a.txt"), "Plattdüütsch ─ „Moin“", "utf8");
  const c = ctx(dir);
  expect((await bashTool.execute({ command: "Get-Content a.txt" }, c)).content).toBe("Plattdüütsch ─ „Moin“");
  await bashTool.execute({ command: "Get-Content a.txt | Set-Content b.txt" }, c);
  expect((await Bun.file(join(dir, "b.txt")).text()).replace(/^\uFEFF/, "").trim()).toBe("Plattdüütsch ─ „Moin“");
});
