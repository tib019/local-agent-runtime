import { describe, expect, test } from "bun:test";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { QueryEngine, historyBudgetChars, fixedRequestChars } from "@/core/agent";
import type { ProviderAdapter, ProviderRequest, ProviderStreamEvent } from "@/provider/core/contracts";
import { createToolRegistry, createToolServices, bashTool, readTool } from "@/runtime/tools";
import { createAppState } from "@/state/app";
import { appendSessionMessage, compactSessionState, createSessionState, shrinkToolResults, DIGEST_MAX_CHARS } from "@/state/session";
import { createStore } from "@/state/store";
import { createAssistantTurnMessage, createToolResultMessage, createUserTextMessage } from "@/shared/messages";
import { asSessionId, type RuntimeMessage } from "@/shared/types";
import { tempDir } from "./helpers";

const id = asSessionId("s");
const chars = (ms: RuntimeMessage[]) =>
  ms.reduce((n, m) => n + m.parts.reduce((k, p) => k + (p.type === "text" ? p.text.length : p.type === "tool_result" ? p.output.length : JSON.stringify(p.input).length + p.toolName.length), 0), 0);
const outputs = (ms: RuntimeMessage[]) => ms.flatMap((m) => m.parts).filter((p) => p.type === "tool_result").map((p) => (p as { output: string }).output);
const ids = (ms: RuntimeMessage[], type: "tool_call" | "tool_result") =>
  ms.flatMap((m) => m.parts).filter((p) => p.type === type).map((p) => (p as { toolCallId: string }).toolCallId);

function turnWithTools(n: number, size: number): RuntimeMessage[] {
  const ms: RuntimeMessage[] = [createUserTextMessage(id, "analysiere das Projekt")];
  for (let i = 0; i < n; i += 1) {
    ms.push(createAssistantTurnMessage(id, "", [{ toolName: "read", toolCallId: `c${i}`, input: { file_path: `f${i}` } }]));
    ms.push(createToolResultMessage(id, "read", `c${i}`, `ANFANG${i} ${"x".repeat(size)} ENDE${i}`));
  }
  return ms;
}

describe("Tool-Ergebnisse kürzen", () => {
  test("kürzt alte Ergebnisse auf Anfang und Ende, bis das Budget passt", () => {
    const ms = turnWithTools(8, 5000);
    const out = shrinkToolResults(ms, 15_000);
    expect(chars(out)).toBeLessThanOrEqual(15_000);
    const o = outputs(out);
    expect(o[0]).toContain("gekürzt");
    expect(o[0]).toContain("ANFANG0");
    expect(o[0]).toContain("ENDE0");
  });
  test("die letzten zwei Ergebnisse bleiben vollständig, solange das Budget reicht", () => {
    const o = outputs(shrinkToolResults(turnWithTools(8, 5000), 16_000));
    expect(o[7]).not.toContain("gekürzt");
    expect(o[6]).not.toContain("gekürzt");
    expect(o[0]).toContain("gekürzt");
  });
  test("reicht das nicht, werden auch die neuesten gekürzt", () => {
    const out = shrinkToolResults(turnWithTools(4, 20_000), 4000);
    expect(chars(out)).toBeLessThanOrEqual(4000);
    expect(outputs(out)[3]).toContain("ENDE3");
  });
  test("jeder Tool-Aufruf behält sein Ergebnis", () => {
    const out = shrinkToolResults(turnWithTools(8, 5000), 1000);
    expect(ids(out, "tool_result")).toEqual(ids(out, "tool_call"));
  });
  test("Negativ: passt der Verlauf, bleibt alles unverändert", () => {
    const ms = turnWithTools(3, 100);
    expect(shrinkToolResults(ms, 100_000)).toBe(ms);
  });
});

describe("Zusammenfassung", () => {
  test("enthält Antworten, Werkzeuge und Ergebnisse, nicht nur Prompts", () => {
    let s = createSessionState(id, "/tmp");
    for (let i = 0; i < 10; i += 1) {
      s = appendSessionMessage(s, createUserTextMessage(id, `frage ${i} ${"q".repeat(500)}`));
      s = appendSessionMessage(s, createAssistantTurnMessage(id, `antwort ${i}`, [{ toolName: "bash", toolCallId: `b${i}`, input: { command: `make test${i}` } }]));
      s = appendSessionMessage(s, createToolResultMessage(id, "bash", `b${i}`, `ergebnis ${i} ${"r".repeat(500)}`));
    }
    const digest = compactSessionState(s, 5000).context.historyDigest ?? "";
    // begrenzt auf DIGEST_MAX_CHARS, die neuesten Einträge bleiben
    expect(digest).toContain("Antwort: antwort 8");
    expect(digest).toContain("Werkzeug bash");
    expect(digest).toContain("make test8");
    expect(digest).toContain("ergebnis 8");
    expect(digest.length).toBeLessThanOrEqual(DIGEST_MAX_CHARS);
  });
  test("aktuelle Nutzerfrage wird nie weggeschnitten", () => {
    let s = createSessionState(id, "/tmp");
    for (const m of turnWithTools(10, 4000)) s = appendSessionMessage(s, m);
    const c = compactSessionState(s, 6000);
    expect(c.messages[0].role).toBe("user");
    expect(JSON.stringify(c.messages[0])).toContain("analysiere das Projekt");
  });
});

class ReadingProvider implements ProviderAdapter {
  id = "reading";
  capabilities = { supported: [] };
  requests: ProviderRequest[] = [];
  constructor(private readonly reads: number, private readonly file: string) {}
  async *stream(request: ProviderRequest): AsyncIterable<ProviderStreamEvent> {
    this.requests.push(request);
    const n = this.requests.length;
    if (n <= this.reads) yield { type: "tool_call", toolName: "read", toolCallId: `r${n}`, input: { file_path: this.file } };
    else yield { type: "text_delta", text: "fertig" };
  }
}

describe("Kompaktierung mitten im Lauf", () => {
  test("viele große Tool-Ergebnisse in einem Lauf bleiben im Fenster", async () => {
    const dir = await tempDir();
    const file = join(dir, "gross.txt");
    await writeFile(file, Array.from({ length: 400 }, (_, i) => `zeile ${i} ${"z".repeat(40)}`).join("\n"));
    const provider = new ReadingProvider(8, file);
    const app = createAppState();
    app.permissionContext.mode = "bypassPermissions";
    const engine = new QueryEngine({
      provider,
      toolRegistry: createToolRegistry([bashTool, readTool]),
      appStore: createStore(app),
      sessionStore: createStore(createSessionState(id, dir)),
      runtimeContext: { cwd: dir, isGitRepository: false },
      services: createToolServices(),
      systemPrompt: "SYS",
      contextTokens: 8192
    });
    const result = await engine.runTurn({ prompt: "lies die Datei mehrmals" });
    expect(result.assistantText).toBe("fertig");
    const last = provider.requests[provider.requests.length - 1];
    const budget = historyBudgetChars(fixedRequestChars(last), { contextTokens: 8192 });
    expect(chars(last.messages)).toBeLessThanOrEqual(budget);
    expect(JSON.stringify(last.messages)).toContain("gekürzt");
    expect(JSON.stringify(last.messages)).toContain("lies die Datei mehrmals");
    expect(ids(last.messages, "tool_result")).toEqual(ids(last.messages, "tool_call"));
  });
});
