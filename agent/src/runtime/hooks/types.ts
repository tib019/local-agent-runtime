export const HOOK_EVENTS = [
  "SessionStart",
  "UserPromptSubmit",
  "PreToolUse",
  "PostToolUse",
  "Stop",
  "SubagentStop",
  "PreCompact",
  "SessionEnd",
  "Notification"
] as const;

export type HookEvent = (typeof HOOK_EVENTS)[number];

export interface HookCommand {
  type: "command";
  command: string;
  /** Sekunden, Standard 60 */
  timeout?: number;
}

export interface HookMatcher {
  /** Regex gegen den Tool-Namen (PreToolUse/PostToolUse) bzw. Quelle (SessionStart); leer oder "*" = alle */
  matcher?: string;
  hooks: HookCommand[];
  /** gesetzt, wenn der Hook aus einem Plugin stammt */
  pluginRoot?: string;
}

export type HooksConfig = Partial<Record<HookEvent, HookMatcher[]>>;

export interface HookPayload {
  session_id: string;
  cwd: string;
  hook_event_name: HookEvent;
  tool_name?: string;
  tool_input?: Record<string, unknown>;
  tool_response?: { status: string; content: string };
  prompt?: string;
  source?: string;
  message?: string;
  stop_hook_active?: boolean;
}

export interface HookOutcome {
  /** Aktion abbrechen; reason geht ans Modell */
  block: boolean;
  reason?: string;
  /** nur PreToolUse: überschreibt die Rechteprüfung */
  permissionDecision?: "allow" | "deny" | "ask";
  /** Text, der dem Modell als Kontext mitgegeben wird */
  additionalContext: string[];
  /** Sitzung beenden (continue: false) */
  stop?: boolean;
  /** nur PreToolUse: geänderte Tool-Eingabe */
  updatedInput?: Record<string, unknown>;
  errors: string[];
}

export type InProcessHook = (payload: HookPayload) => Promise<Partial<HookOutcome> | undefined> | Partial<HookOutcome> | undefined;
