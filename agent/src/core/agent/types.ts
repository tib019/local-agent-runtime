import type { ProviderAdapter } from "@/provider/core/contracts";
import type { RuntimeContext } from "@/core/context";
import type { ToolRegistry, ToolExecutionResult, ToolServices } from "@/runtime/tools";
import type { HookEngine } from "@/runtime/hooks";
import type { Store } from "@/state/store";
import type { AppState } from "@/state/app/types";
import type { SessionState } from "@/state/session/types";

export interface AgentTurnInput {
  prompt: string;
  systemPrompt?: string;
}

export interface AgentTurnResult {
  assistantText: string;
  /** Anzahl Modell-Durchläufe in diesem Turn */
  passes: number;
  stoppedBy?: "end" | "max_turns" | "hook" | "error" | "length";
}

/** Rückmeldungen während eines Turns – fürs Terminal und für die Sprachausgabe (ADR-008). */
export interface AgentEventSink {
  onText?(text: string): void;
  onReasoning?(text: string): void;
  /** Hinweis der Runtime an den Nutzer, nicht vom Modell */
  onNotice?(text: string): void;
  onToolStart?(toolName: string, input: Record<string, unknown>): void;
  onToolEnd?(toolName: string, result: ToolExecutionResult): void;
}

export interface AgentExecutionContext {
  provider: ProviderAdapter;
  toolRegistry: ToolRegistry;
  appStore: Store<AppState>;
  sessionStore: Store<SessionState>;
  runtimeContext: RuntimeContext;
  services?: ToolServices;
  hooks?: HookEngine;
  systemPrompt?: string;
  /** Standard 100; Claude Code hat kein festes Limit, eine Obergrenze schützt vor Endlosschleifen */
  maxTurns?: number;
  events?: AgentEventSink;
  /** Modell für diesen Agenten (Subagent oder Router), sonst config.model */
  model?: string;
  isSubagent?: boolean;
  /** Pause vor einem neuen Versuch nach Verbindungsabbruch (Standard 5 s) */
  retryDelayMs?: number;
  /** Denken für diesen Agenten, sonst config.reasoning */
  reasoning?: "on" | "off";
  /** Kontextfenster des Modells in Tokens (num_ctx); sonst LOCAL_AGENT_CONTEXT_TOKENS bzw. 8192 */
  contextTokens?: number;
}
