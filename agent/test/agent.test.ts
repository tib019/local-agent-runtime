import { describe, expect, test } from "bun:test";
import { QueryEngine } from "@/core/agent";
import type { ProviderAdapter, ProviderRequest, ProviderStreamEvent } from "@/provider/core/contracts";
import { createToolRegistry, createToolServices, bashTool, readTool } from "@/runtime/tools";
import { HookEngine } from "@/runtime/hooks";
import { createAppState } from "@/state/app";
import { appendSessionMessage, compactSessionState, createSessionState } from "@/state/session";
import { createStore } from "@/state/store";
import { createAssistantTurnMessage, createToolResultMessage, createUserTextMessage } from "@/shared/messages";
import { asSessionId } from "@/shared/types";
import { tempDir } from "./helpers";

class ScriptedProvider implements ProviderAdapter {
  id = "scripted";
  capabilities = { supported: [] };
  requests: ProviderRequest[] = [];
  constructor(private readonly script: ProviderStreamEvent[][]) {}
  async *stream(request: ProviderRequest): AsyncIterable<ProviderStreamEvent> {
    this.requests.push(request);
    const step = this.script[Math.min(this.requests.length - 1, this.script.length - 1)];
    for (const e of step) yield e;
  }
}

function engineFor(provider: ProviderAdapter, cwd: string, hooks?: HookEngine) {
  const app = createAppState();
  app.permissionContext.mode = "bypassPermissions";
  return new QueryEngine({
    provider,
    toolRegistry: createToolRegistry([bashTool, readTool], { hooks }),
    appStore: createStore(app),
    sessionStore: createStore(createSessionState(asSessionId("s1"), cwd)),
    runtimeContext: { cwd, isGitRepository: false },
    services: createToolServices(),
    hooks,
    systemPrompt: "SYS"
  });
}

const call = (id: string, command: string): ProviderStreamEvent => ({ type: "tool_call", toolName: "bash", toolCallId: id, input: { command } });

describe("Agent-Loop", () => {
  test("mehr als drei Tool-Durchläufe bis zur Antwort", async () => {
    const dir = await tempDir();
    const provider = new ScriptedProvider([
      [call("1", "echo a")], [call("2", "echo b")], [call("3", "echo c")], [call("4", "echo d")], [call("5", "echo e")],
      [{ type: "text_delta", text: "fertig" }, { type: "completed" }]
    ]);
    const result = await engineFor(provider, dir).runTurn({ prompt: "los" });
    expect(result.assistantText).toBe("fertig");
    expect(result.passes).toBe(6);
    const last = provider.requests.at(-1)!;
    expect(last.systemPrompt).toBe("SYS");
    // Tool-Aufruf und Ergebnis paarweise im Verlauf
    const toolMsgs = last.messages.filter((m) => m.role === "tool");
    expect(toolMsgs).toHaveLength(5);
    expect(toolMsgs[4].parts[0].type === "tool_result" && toolMsgs[4].parts[0].output).toContain("e");
  });

  test("Stop-Hook kann den Agenten weiterarbeiten lassen", async () => {
    const dir = await tempDir();
    const flag = `${dir}/stopped`;
    const hooks = new HookEngine({
      Stop: [{ hooks: [{ type: "command", command: `if [ -f ${flag} ]; then exit 0; else touch ${flag}; echo 'Tests fehlen' >&2; exit 2; fi` }] }]
    });
    const provider = new ScriptedProvider([
      [{ type: "text_delta", text: "erste" }],
      [{ type: "text_delta", text: "zweite" }]
    ]);
    const result = await engineFor(provider, dir, hooks).runTurn({ prompt: "x" });
    expect(result.assistantText).toBe("zweite");
    expect(JSON.stringify(provider.requests[1].messages)).toContain("Tests fehlen");
  });
});

describe("Kompaktierung", () => {
  test("schneidet nur an Nutzer-Nachrichten, Tool-Paare bleiben vollständig", () => {
    const id = asSessionId("s");
    let s = createSessionState(id, "/tmp");
    for (let i = 0; i < 20; i += 1) {
      s = appendSessionMessage(s, createUserTextMessage(id, `frage ${i} ${"x".repeat(200)}`));
      s = appendSessionMessage(s, createAssistantTurnMessage(id, "", [{ toolName: "bash", toolCallId: `c${i}`, input: { command: "ls" } }]));
      s = appendSessionMessage(s, createToolResultMessage(id, "bash", `c${i}`, "y".repeat(300)));
    }
    const c = compactSessionState(s, 3000);
    expect(c.messages[0].role).toBe("user");
    expect(c.messages.length).toBeLessThan(s.messages.length);
    expect(c.context.historyDigest).toBeDefined();
    const calls = new Set(c.messages.flatMap((m) => m.parts).filter((p) => p.type === "tool_call").map((p) => (p as { toolCallId: string }).toolCallId));
    for (const r of c.messages.flatMap((m) => m.parts).filter((p) => p.type === "tool_result")) {
      expect(calls.has((r as { toolCallId: string }).toolCallId)).toBe(true);
    }
  });
});
