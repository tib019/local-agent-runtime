import type { ChildProcess } from "node:child_process";
import type { PermissionContext } from "@/shared/types";

export type ToolName = string;

export type ToolDangerLevel = "low" | "medium" | "high";

export type ToolExecutionStatus = "completed" | "failed" | "blocked";

export interface ToolExecutionResult<TData = unknown> {
  status: ToolExecutionStatus;
  content: string;
  structuredData?: TData;
  artifacts?: string[];
  errorMessage?: string;
  observations?: string[];
}

export interface BackgroundShell {
  id: string;
  command: string;
  child: ChildProcess;
  output: string;
  readOffset: number;
  exitCode: number | null;
  startedAt: string;
}

export interface TodoItem {
  content: string;
  status: "pending" | "in_progress" | "completed";
  activeForm?: string;
}

export interface SkillSummary {
  name: string;
  description: string;
  path: string;
  source: string;
}

export interface SkillLookup {
  list(): SkillSummary[];
  load(name: string): Promise<{ summary: SkillSummary; body: string } | undefined>;
}

export interface SubagentRequest {
  description: string;
  prompt: string;
  subagentType?: string;
}

/**
 * Laufzeitdienste, die über einzelne Tool-Aufrufe hinweg Zustand halten
 * (gelesene Dateien, Shell-Verzeichnis, Hintergrund-Shells, Todos) oder
 * mit dem Menschen bzw. weiteren Agenten sprechen.
 */
export interface ToolServices {
  /** absoluter Pfad → mtimeMs beim letzten Lesen (Read-before-Edit wie Claude Code) */
  readFiles: Map<string, number>;
  /** Arbeitsverzeichnis der Shell, bleibt über `bash`-Aufrufe erhalten */
  shellCwd?: string;
  shells: Map<string, BackgroundShell>;
  todos: TodoItem[];
  skills?: SkillLookup;
  askUser?: (question: string, options?: string[]) => Promise<string>;
  askPermission?: (toolName: string, input: Record<string, unknown>, reason: string) => Promise<boolean>;
  runSubagent?: (request: SubagentRequest) => Promise<string>;
  /** Arbeitet einen Plan mit Subagenten ab (core/plan) */
  runPlan?: (request: { planPath: string; range?: string }) => Promise<{ ok: boolean; report: string }>;
  webSearchUrl?: string;
  /** Gemessene Zeichen je Token, gilt für die ganze Sitzung (core/agent/contextBudget.ts) */
  charsPerToken?: number;
  /** Adressen, die web_fetch ohne Nachfrage öffnen darf (siehe runtime/web/urls.ts) */
  seenUrls: Set<string>;
}

export interface ToolInvocationContext {
  cwd: string;
  sessionId: string;
  permissionContext: PermissionContext;
  services: ToolServices;
}

export interface ToolDefinition<TInput = Record<string, unknown>, TOutput = unknown> {
  name: ToolName;
  description: string;
  dangerLevel: ToolDangerLevel;
  inputSchema?: Record<string, unknown>;
  /** Wert, gegen den argumentbasierte Regeln wie `bash(git push:*)` geprüft werden */
  permissionTarget?: (input: TInput, context: ToolInvocationContext) => string | undefined;
  /** Braucht genau dieser Aufruf eine Bestätigung, obwohl das Tool sonst frei läuft? Text = Begründung */
  needsApproval?: (input: TInput, context: ToolInvocationContext) => string | undefined;
  /** true = ändert nichts (darf im Plan-Modus laufen) */
  readOnly?: boolean;
  execute: (
    input: TInput,
    context: ToolInvocationContext
  ) => Promise<ToolExecutionResult<TOutput>>;
}

export function createToolServices(partial: Partial<ToolServices> = {}): ToolServices {
  return {
    readFiles: new Map(),
    shells: new Map(),
    todos: [],
    seenUrls: new Set(),
    ...partial
  };
}
