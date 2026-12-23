import {
  createAssistantTurnMessage,
  createToolResultMessage,
  createUserTextMessage
} from "@/shared/messages";
import { appendSessionMessage, compactSessionState, historyChars, needsCompaction } from "@/state/session";
import type { AgentExecutionContext, AgentTurnInput, AgentTurnResult } from "./types";
import { createToolInvocationContext, createToolServices } from "@/runtime/tools";
import { buildProviderRequest } from "./contextWindow";
import { CHARS_PER_TOKEN, fixedRequestChars, historyBudgetChars, measuredCharsPerToken } from "./contextBudget";

const DEFAULT_MAX_TURNS = 100;
const MAX_STOP_HOOK_RETRIES = 3;
const MAX_LENGTH_RETRIES = 3;
const MAX_CONNECTION_RETRIES = 2;
/** Verbindung weg oder Server kurz nicht da; ein neuer Versuch lohnt sich. */
const CONNECTION_ERROR = /timed? ?out|ECONNREFUSED|ECONNRESET|socket|unable to connect|connection (closed|refused|reset)|status 50[234]/i;

function reminder(lines: string[]): string {
  return lines.length ? `\n\n<system-reminder>\n${lines.join("\n")}\n</system-reminder>` : "";
}

/**
 * Agent-Loop wie Claude Code: Modell antwortet → Tool-Aufrufe ausführen → Ergebnisse zurück → weiter,
 * bis das Modell ohne Tool-Aufruf antwortet (und kein Stop-Hook widerspricht).
 */
export async function runQueryLoop(
  context: AgentExecutionContext,
  input: AgentTurnInput
): Promise<AgentTurnResult> {
  const sessionId = context.sessionStore.getState().id;
  const cwd = context.runtimeContext.cwd;
  const services = context.services ?? createToolServices();
  const hooks = context.hooks;
  const maxTurns = context.maxTurns ?? DEFAULT_MAX_TURNS;

  // UserPromptSubmit
  const submit = hooks ? await hooks.run("UserPromptSubmit", { session_id: sessionId, cwd, prompt: input.prompt }) : undefined;
  if (submit?.block) {
    return { assistantText: `Prompt durch Hook blockiert: ${submit.reason ?? ""}`.trim(), passes: 0, stoppedBy: "hook" };
  }

  // Budget aus dem echten Kontextfenster: System-Prompt und Tool-Schemas gehen von jedem Aufruf ab.
  const fixedChars = fixedRequestChars(buildProviderRequest(context, input));
  const currentBudget = () => historyBudgetChars(fixedChars, { contextTokens: context.contextTokens, charsPerToken: services.charsPerToken });
  let budget = currentBudget();
  if (needsCompaction(context.sessionStore.getState(), budget) && hooks) {
    await hooks.run("PreCompact", { session_id: sessionId, cwd, source: "auto" }, "auto");
  }
  context.sessionStore.updateState((session) => compactSessionState(session, budget));

  context.sessionStore.updateState((session) =>
    appendSessionMessage(
      session,
      createUserTextMessage(sessionId, input.prompt + reminder(submit?.additionalContext ?? []), {
        source: "user",
        visibility: "normal"
      })
    )
  );

  let lastText = "";
  let stopRetries = 0;
  let lengthRetries = 0;
  let connectionRetries = 0;
  let passes = 0;

  for (; passes < maxTurns; passes += 1) {
    // Auch mitten im Lauf kompaktieren: Viele Tool-Ergebnisse sprengen sonst das Fenster,
    // bevor der Nutzer die nächste Eingabe macht.
    if (passes > 0 && needsCompaction(context.sessionStore.getState(), budget)) {
      if (hooks) await hooks.run("PreCompact", { session_id: sessionId, cwd, source: "auto" }, "auto");
      context.sessionStore.updateState((session) => compactSessionState(session, budget));
    }
    const request = buildProviderRequest(context, input);
    // Nach einem Abbruch am Token-Limit ohne Denken weiter, sonst verbraucht es das Budget gleich wieder.
    if (lengthRetries > 0) request.reasoning = "off";
    let text = "";
    let finishReason: string | undefined;
    let promptTokens: number | undefined;
    let connectionLost: string | undefined;
    const toolCalls: Array<{ toolName: string; toolCallId: string; input: Record<string, unknown> }> = [];

    for await (const event of context.provider.stream(request)) {
      if (event.type === "text_delta") {
        text += event.text;
        context.events?.onText?.(event.text);
      } else if (event.type === "reasoning_delta") {
        context.events?.onReasoning?.(event.text);
      } else if (event.type === "tool_call") {
        toolCalls.push({ toolName: event.toolName, toolCallId: event.toolCallId, input: event.input });
      } else if (event.type === "completed") {
        finishReason = event.finishReason;
        promptTokens = event.promptTokens;
      } else if (event.type === "error" && CONNECTION_ERROR.test(event.message) && connectionRetries < MAX_CONNECTION_RETRIES) {
        connectionLost = event.message;
        break;
      } else if (event.type === "error") {
        context.sessionStore.updateState((s) =>
          appendSessionMessage(s, createAssistantTurnMessage(sessionId, `[Provider-Fehler] ${event.message}`, [], { source: "assistant", visibility: "hidden_from_model" }))
        );
        throw new Error(event.message);
      }
    }

    if (connectionLost) {
      connectionRetries += 1;
      context.events?.onNotice?.(`[Verbindung zum Modell verloren: ${connectionLost} Neuer Versuch ${connectionRetries}/${MAX_CONNECTION_RETRIES}]`);
      await new Promise((r) => setTimeout(r, context.retryDelayMs ?? 5000));
      continue;
    }
    connectionRetries = 0;

    const digestChars = context.sessionStore.getState().context.historyDigest?.length ?? 0;
    const measured = measuredCharsPerToken(fixedChars + digestChars + historyChars(context.sessionStore.getState()), promptTokens);
    if (measured) services.charsPerToken = measured;
    // Ohne Messwert (Abbruch durch den Server) vorsichtiger rechnen, damit der nächste Versuch wirklich Platz hat
    else if (finishReason === "length") services.charsPerToken = Math.max(1, (services.charsPerToken ?? CHARS_PER_TOKEN) * 0.75);
    budget = currentBudget();

    if (text.trim() || toolCalls.length > 0) {
      context.sessionStore.updateState((s) =>
        appendSessionMessage(s, createAssistantTurnMessage(sessionId, text, toolCalls, { source: "assistant", visibility: "normal" }))
      );
    }
    if (text.trim()) lastText = text;

    if (finishReason === "length" && toolCalls.length === 0) {
      if (lengthRetries >= MAX_LENGTH_RETRIES) {
        const notice = `[Abbruch: ${lengthRetries + 1}-mal in Folge am Token-Limit. Aufgabe kleiner schneiden oder contextTokens erhöhen.]`;
        context.events?.onNotice?.(notice);
        return { assistantText: [lastText, notice].filter(Boolean).join("\n\n"), passes: passes + 1, stoppedBy: "length" };
      }
      lengthRetries += 1;
      context.events?.onNotice?.("[Token-Limit erreicht, arbeite in kleineren Schritten weiter]");
      context.sessionStore.updateState((s) =>
        appendSessionMessage(s, createUserTextMessage(sessionId, reminder([
          "Deine letzte Antwort wurde am Token-Limit abgeschnitten; ein unvollständiger Tool-Aufruf wurde nicht ausgeführt.",
          "Mach genau dort weiter, ohne Wiederholung. Arbeite direkt mit Werkzeugen und in kleineren Schritten: große Dateien aufteilen oder erst anlegen und dann mit edit ergänzen."
        ]).trim(), { source: "system", visibility: "normal" }))
      );
      continue;
    }
    if (toolCalls.length > 0) lengthRetries = 0;

    if (toolCalls.length === 0) {
      const eventName = context.isSubagent ? "SubagentStop" : "Stop";
      const stop = hooks
        ? await hooks.run(eventName, { session_id: sessionId, cwd, stop_hook_active: stopRetries > 0 })
        : undefined;
      if (stop?.block && !stop.stop && stopRetries < MAX_STOP_HOOK_RETRIES) {
        stopRetries += 1;
        context.sessionStore.updateState((s) =>
          appendSessionMessage(s, createUserTextMessage(sessionId, reminder([`Stop-Hook: ${stop.reason ?? "weiterarbeiten"}`]).trim(), { source: "system", visibility: "normal" }))
        );
        continue;
      }
      return { assistantText: lastText, passes: passes + 1, stoppedBy: stop?.stop ? "hook" : "end" };
    }

    for (const call of toolCalls) {
      context.events?.onToolStart?.(call.toolName, call.input);
      const toolContext = createToolInvocationContext(
        cwd,
        sessionId,
        context.appStore.getState().config.permissionMode,
        context.appStore.getState().permissionContext,
        services
      );
      const result = await context.toolRegistry.execute(call.toolName, call.input, toolContext);
      context.events?.onToolEnd?.(call.toolName, result);
      context.sessionStore.updateState((s) =>
        appendSessionMessage(
          s,
          createToolResultMessage(sessionId, call.toolName, call.toolCallId, result.content, result.status !== "completed", {
            source: "tool",
            visibility: "normal"
          })
        )
      );
    }
  }

  return { assistantText: lastText || `[Abbruch nach ${maxTurns} Durchläufen]`, passes, stoppedBy: "max_turns" };
}
