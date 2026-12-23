import { afterEach, describe, expect, test } from "bun:test";
import { QueryEngine, historyBudgetChars, fixedRequestChars, CHARS_PER_TOKEN, MIN_HISTORY_CHARS } from "@/core/agent";
import type { ProviderAdapter, ProviderRequest, ProviderStreamEvent } from "@/provider/core/contracts";
import { createToolRegistry, createToolServices, bashTool, readTool } from "@/runtime/tools";
import { createAppState } from "@/state/app";
import { appendSessionMessage, createSessionState } from "@/state/session";
import { createStore } from "@/state/store";
import { createAssistantTurnMessage, createUserTextMessage } from "@/shared/messages";
import { asSessionId } from "@/shared/types";

const ENV = ["LOCAL_AGENT_CONTEXT_TOKENS", "LOCAL_AGENT_CONTEXT_CHARS", "LOCAL_AGENT_OUTPUT_RESERVE_TOKENS"];
afterEach(() => { for (const k of ENV) delete process.env[k]; });

class RecordingProvider implements ProviderAdapter {
  id = "rec";
  capabilities = { supported: [] };
  requests: ProviderRequest[] = [];
  async *stream(request: ProviderRequest): AsyncIterable<ProviderStreamEvent> {
    this.requests.push(request);
    yield { type: "text_delta", text: "ok" };
  }
}

function historyChars(request: ProviderRequest): number {
  return request.messages.reduce((n, m) => n + m.parts.reduce((k, p) => k + (p.type === "text" ? p.text.length : p.type === "tool_result" ? p.output.length : JSON.stringify(p.input).length), 0), 0);
}

describe("Kontextbudget", () => {
  test("rechnet aus Fenster minus festem Anteil minus Reserve", () => {
    const fixed = 9000; // 3000 Tokens
    expect(historyBudgetChars(fixed, { contextTokens: 8192, outputReserveTokens: 1536 })).toBe((8192 - 3000 - 1536) * CHARS_PER_TOKEN);
  });
  test("größeres Fenster ergibt größeres Budget", () => {
    expect(historyBudgetChars(9000, { contextTokens: 60000 })).toBeGreaterThan(historyBudgetChars(9000, { contextTokens: 8192 }));
  });
  test("liest LOCAL_AGENT_CONTEXT_TOKENS, ungültige Werte fallen auf den Standard zurück", () => {
    process.env.LOCAL_AGENT_CONTEXT_TOKENS = "16384";
    const big = historyBudgetChars(0);
    process.env.LOCAL_AGENT_CONTEXT_TOKENS = "abc";
    expect(big).toBeGreaterThan(historyBudgetChars(0));
  });
  test("LOCAL_AGENT_CONTEXT_CHARS setzt das Budget hart", () => {
    process.env.LOCAL_AGENT_CONTEXT_CHARS = "5000";
    expect(historyBudgetChars(100_000)).toBe(5000);
  });
  test("Negativ: fester Anteil größer als das Fenster ergibt die Untergrenze, nie etwas Negatives", () => {
    expect(historyBudgetChars(1_000_000, { contextTokens: 4096 })).toBe(MIN_HISTORY_CHARS);
  });
  test("fester Anteil zählt System-Prompt und Tool-Schemas", () => {
    const tools = [{ name: "bash", description: "x", inputSchema: { type: "object" } }];
    expect(fixedRequestChars({ systemPrompt: "abc", tools })).toBe(3 + JSON.stringify(tools).length);
  });
});

describe("Agent hält das Fenster ein", () => {
  test("langer Verlauf wird vor dem Aufruf auf das Budget gekürzt", async () => {
    const id = asSessionId("s1");
    let session = createSessionState(id, "/tmp");
    for (let i = 0; i < 40; i += 1) {
      session = appendSessionMessage(session, createUserTextMessage(id, `frage ${i} ${"x".repeat(1000)}`));
      session = appendSessionMessage(session, createAssistantTurnMessage(id, `antwort ${i} ${"y".repeat(1000)}`, []));
    }
    const provider = new RecordingProvider();
    const app = createAppState();
    app.permissionContext.mode = "bypassPermissions";
    const engine = new QueryEngine({
      provider,
      toolRegistry: createToolRegistry([bashTool, readTool]),
      appStore: createStore(app),
      sessionStore: createStore(session),
      runtimeContext: { cwd: "/tmp", isGitRepository: false },
      services: createToolServices(),
      systemPrompt: "SYS",
      contextTokens: 8192
    });
    await engine.runTurn({ prompt: "neue frage" });
    const request = provider.requests[0];
    const budget = historyBudgetChars(fixedRequestChars(request), { contextTokens: 8192 });
    // Verlauf + Digest-Nachricht bleiben im Budget (Digest ist auf 4000 Zeichen begrenzt)
    expect(historyChars(request)).toBeLessThanOrEqual(budget + 4100);
    expect(historyChars(request)).toBeLessThan(80_000);
    expect(JSON.stringify(request.messages)).toContain("neue frage");
  });
});
