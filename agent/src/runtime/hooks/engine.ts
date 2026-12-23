import { spawn } from "node:child_process";
import { normalizeToolName } from "@/policy/permissions/rules";
import type { HookCommand, HookEvent, HookMatcher, HookOutcome, HookPayload, HooksConfig, InProcessHook } from "./types";

const DEFAULT_TIMEOUT_S = 60;

/** Umkehrung für Matcher aus Claude-Code-Settings ("Bash|Edit" soll bash/edit treffen). */
const CLAUDE_ALIAS: Record<string, string> = {
  bash: "Bash", bash_output: "BashOutput", kill_shell: "KillShell", read: "Read", write: "Write", edit: "Edit",
  multi_edit: "MultiEdit", notebook_edit: "NotebookEdit", glob: "Glob", grep: "Grep", ls: "LS",
  web_fetch: "WebFetch", web_search: "WebSearch", todo_write: "TodoWrite", task: "Task", skill: "Skill", ask_user: "AskUserQuestion"
};

function matcherHits(matcher: string | undefined, value: string | undefined): boolean {
  if (!matcher || matcher === "*" || matcher === "") return true;
  if (value === undefined) return false;
  const candidates = [value, CLAUDE_ALIAS[value], normalizeToolName(value)].filter(Boolean) as string[];
  try {
    const re = new RegExp(`^(?:${matcher})$`);
    return candidates.some((c) => re.test(c));
  } catch {
    return candidates.includes(matcher);
  }
}

function emptyOutcome(): HookOutcome {
  return { block: false, additionalContext: [], errors: [] };
}

function mergeOutcome(into: HookOutcome, part: Partial<HookOutcome> | undefined): void {
  if (!part) return;
  if (part.block) {
    into.block = true;
    into.reason = [into.reason, part.reason].filter(Boolean).join("\n");
  }
  const rank = { allow: 1, ask: 2, deny: 3 } as const;
  if (part.permissionDecision && (!into.permissionDecision || rank[part.permissionDecision] > rank[into.permissionDecision])) {
    into.permissionDecision = part.permissionDecision;
    if (part.reason && !part.block) into.reason = [into.reason, part.reason].filter(Boolean).join("\n");
  }
  if (part.additionalContext) into.additionalContext.push(...part.additionalContext);
  if (part.errors) into.errors.push(...part.errors);
  if (part.stop) into.stop = true;
  if (part.updatedInput) into.updatedInput = { ...(into.updatedInput ?? {}), ...part.updatedInput };
}

/** Wertet die Ausgabe eines Hook-Befehls nach dem Claude-Code-Protokoll aus. */
export function interpretHookResult(event: HookEvent, code: number | null, stdout: string, stderr: string): Partial<HookOutcome> {
  if (code === 2) return { block: true, reason: stderr.trim() || "Durch Hook blockiert." };
  if (code !== 0) return { errors: [`Hook Exit-Code ${code}: ${stderr.trim()}`] };

  const trimmed = stdout.trim();
  if (trimmed.startsWith("{")) {
    try {
      const json = JSON.parse(trimmed) as {
        continue?: boolean; stopReason?: string; decision?: "block" | "approve"; reason?: string;
        hookSpecificOutput?: {
          permissionDecision?: "allow" | "deny" | "ask"; permissionDecisionReason?: string;
          additionalContext?: string; updatedInput?: Record<string, unknown>;
        };
      };
      const out: Partial<HookOutcome> = {};
      if (json.continue === false) { out.stop = true; out.block = true; out.reason = json.stopReason ?? json.reason; }
      if (json.decision === "block") { out.block = true; out.reason = json.reason ?? "Durch Hook blockiert."; }
      if (json.decision === "approve") out.permissionDecision = "allow";
      const hso = json.hookSpecificOutput;
      if (hso?.permissionDecision) {
        out.permissionDecision = hso.permissionDecision;
        out.reason = hso.permissionDecisionReason ?? out.reason;
        if (hso.permissionDecision === "deny") out.block = true;
      }
      if (hso?.additionalContext) out.additionalContext = [hso.additionalContext];
      if (hso?.updatedInput) out.updatedInput = hso.updatedInput;
      return out;
    } catch { /* kein JSON → als Text behandeln */ }
  }
  // Klartext auf stdout wird bei UserPromptSubmit/SessionStart zu Kontext
  if (trimmed && (event === "UserPromptSubmit" || event === "SessionStart")) return { additionalContext: [trimmed] };
  return {};
}

function runCommand(hook: HookCommand, payload: HookPayload, pluginRoot?: string): Promise<Partial<HookOutcome>> {
  return new Promise((done) => {
    const command = pluginRoot
      ? hook.command.replaceAll("${CLAUDE_PLUGIN_ROOT}", pluginRoot).replaceAll("${PLUGIN_ROOT}", pluginRoot)
      : hook.command;
    const isWindows = process.platform === "win32";
    const child = spawn(isWindows ? "powershell" : "bash", isWindows ? ["-NoProfile", "-Command", command] : ["-c", command], {
      cwd: payload.cwd,
      env: {
        ...process.env,
        CLAUDE_PROJECT_DIR: payload.cwd,
        LOCAL_AGENT_PROJECT_DIR: payload.cwd,
        ...(pluginRoot ? { CLAUDE_PLUGIN_ROOT: pluginRoot, PLUGIN_ROOT: pluginRoot } : {})
      },
      stdio: ["pipe", "pipe", "pipe"]
    });
    let stdout = "";
    let stderr = "";
    const timer = setTimeout(() => child.kill("SIGKILL"), (hook.timeout ?? DEFAULT_TIMEOUT_S) * 1000);
    child.stdout.on("data", (c) => (stdout += c));
    child.stderr.on("data", (c) => (stderr += c));
    child.on("error", (e) => { clearTimeout(timer); done({ errors: [`Hook nicht startbar: ${e.message}`] }); });
    child.on("close", (code) => { clearTimeout(timer); done(interpretHookResult(payload.hook_event_name, code, stdout, stderr)); });
    child.stdin.on("error", () => { /* Hook liest stdin nicht – egal */ });
    child.stdin.end(JSON.stringify(payload));
  });
}

export class HookEngine {
  private readonly config: HooksConfig;
  private readonly inProcess: Array<{ event: HookEvent; matcher?: string; fn: InProcessHook }> = [];

  constructor(config: HooksConfig = {}) {
    this.config = config;
  }

  add(event: HookEvent, matchers: HookMatcher[]): void {
    this.config[event] = [...(this.config[event] ?? []), ...matchers];
  }

  register(event: HookEvent, fn: InProcessHook, matcher?: string): void {
    this.inProcess.push({ event, matcher, fn });
  }

  count(): number {
    const external = Object.values(this.config).reduce((n, m) => n + (m?.reduce((k, x) => k + x.hooks.length, 0) ?? 0), 0);
    return external + this.inProcess.length;
  }

  async run(event: HookEvent, payload: Omit<HookPayload, "hook_event_name">, matchValue?: string): Promise<HookOutcome> {
    const full: HookPayload = { ...payload, hook_event_name: event };
    const outcome = emptyOutcome();

    for (const hook of this.inProcess) {
      if (hook.event === event && matcherHits(hook.matcher, matchValue)) {
        try { mergeOutcome(outcome, await hook.fn(full)); }
        catch (e) { outcome.errors.push(e instanceof Error ? e.message : String(e)); }
      }
    }

    const jobs: Promise<Partial<HookOutcome>>[] = [];
    for (const matcher of this.config[event] ?? []) {
      if (!matcherHits(matcher.matcher, matchValue)) continue;
      for (const hook of matcher.hooks) {
        if (hook.type === "command") jobs.push(runCommand(hook, full, matcher.pluginRoot));
      }
    }
    for (const part of await Promise.all(jobs)) mergeOutcome(outcome, part);
    return outcome;
  }
}
