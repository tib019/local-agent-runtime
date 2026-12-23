import { homedir } from "node:os";
import { resolve, win32 } from "node:path";
import type { PermissionRule, PermissionRuleValue } from "@/shared/types";
import { globToRegExp } from "@/runtime/tools/core/util";

/** Parst Claude-Code-Regeln: "bash", "bash(git push:*)", "edit(/etc/**)", "web_fetch(domain:github.com)", "mcp__desktop". */
export function parseRuleString(rule: string): PermissionRuleValue {
  const match = /^([^()]+)\((.*)\)$/.exec(rule.trim());
  if (!match) return { toolName: normalizeToolName(rule.trim()) };
  return { toolName: normalizeToolName(match[1].trim()), ruleContent: match[2].trim() };
}

/** Claude-Code-Namen (Bash, Read, Edit, …) auf die eigenen Namen abbilden, damit vorhandene Settings mitlaufen. */
const CLAUDE_NAMES: Record<string, string> = {
  Bash: "bash", BashOutput: "bash_output", KillShell: "kill_shell", Read: "read", Write: "write", Edit: "edit",
  MultiEdit: "multi_edit", NotebookEdit: "notebook_edit", Glob: "glob", Grep: "grep", LS: "ls",
  WebFetch: "web_fetch", WebSearch: "web_search", TodoWrite: "todo_write", Task: "task", Skill: "skill",
  AskUserQuestion: "ask_user",
  // Altnamen der ersten Runtime-Version
  read_file: "read", search_files: "grep", shell: "bash"
};

export function normalizeToolName(name: string): string {
  return CLAUDE_NAMES[name] ?? name;
}

/**
 * Teilt zusammengesetzte Shell-Befehle an &&, ||, ;, |, & (Hintergrund) und Zeilenumbrüchen.
 * Ein & in Umleitungen wie 2>&1 oder &>datei trennt nicht.
 */
export function splitShellCommand(command: string): string[] {
  return command
    .split(/&&|\|\||;|\|&?|\n|(?<![<>&])&(?![>&])/)
    .map((part) => part?.trim())
    .filter((part): part is string => Boolean(part));
}

const SHELLS = new Set(["sh", "bash", "zsh", "dash", "ksh", "fish", "busybox"]);
/** Programme, die den Rest ihrer Argumente als eigenen Befehl ausführen. */
const WRAPPERS = new Set(["sudo", "doas", "command", "builtin", "exec", "nohup", "time", "setsid", "nice", "ionice", "timeout", "stdbuf", "env", "xargs", "watch", "chroot", "strace", "unbuffer"]);

function basename(cmd: string): string {
  return cmd.replace(/^.*\//, "");
}

function stripQuotes(text: string): string {
  const t = text.trim();
  if (t.length >= 2 && (t[0] === "'" || t[0] === '"') && t[t.length - 1] === t[0]) return t.slice(1, -1);
  return t;
}

/** Inhalte von $(…), `…`, <(…) und >(…) – auch verschachtelt. */
export function extractSubstitutions(command: string): string[] {
  const found: string[] = [];
  for (let i = 0; i < command.length; i += 1) {
    const two = command.slice(i, i + 2);
    if (two === "$(" || two === "<(" || two === ">(") {
      let depth = 1;
      let j = i + 2;
      while (j < command.length && depth > 0) {
        if (command[j] === "(") depth += 1;
        else if (command[j] === ")") depth -= 1;
        j += 1;
      }
      found.push(command.slice(i + 2, depth === 0 ? j - 1 : j));
      i = j - 1;
    } else if (command[i] === "`") {
      const end = command.indexOf("`", i + 1);
      found.push(command.slice(i + 1, end === -1 ? undefined : end));
      i = end === -1 ? command.length : end;
    }
  }
  return found;
}

/** Entfernt Wrapper (sudo, env, xargs, nohup …) und Variablenzuweisungen vor dem eigentlichen Befehl. */
function unwrap(part: string): string {
  let rest = part.trim();
  for (let guard = 0; guard < 10; guard += 1) {
    const match = /^(\S+)\s*(.*)$/s.exec(rest);
    if (!match) return rest;
    const [, head, tail] = match;
    if (/^\w+=/.test(head)) { rest = tail; continue; }
    if (!WRAPPERS.has(basename(head))) return rest;
    // Optionen des Wrappers überspringen (z. B. env -i, timeout 5, nice -n 10, xargs -0)
    let args = tail;
    for (;;) {
      const opt = /^(-\S*|\d+[smhd]?|\w+=\S*)\s+(.*)$/s.exec(args);
      if (!opt) break;
      if (basename(head) === "nice" && opt[1] === "-n") { args = opt[2].replace(/^\S+\s+/, ""); continue; }
      args = opt[2];
    }
    rest = args;
  }
  return rest;
}

/**
 * Alle einfachen Befehle, die ein Shell-String tatsächlich ausführen würde: Teilbefehle,
 * Befehlsersetzungen und die Inhalte von bash -c '…' bzw. eval – rekursiv und ohne Wrapper.
 */
export function expandShellCommand(command: string, depth = 0): string[] {
  if (depth > 5) return [command];
  const result: string[] = [];
  for (const sub of extractSubstitutions(command)) result.push(...expandShellCommand(sub, depth + 1));
  for (const raw of splitShellCommand(command)) {
    const part = unwrap(raw);
    const tokens = part.split(/\s+/).filter(Boolean);
    const cmd = basename(tokens[0] ?? "");
    if (SHELLS.has(cmd)) {
      const flagIndex = tokens.findIndex((t, i) => i > 0 && /^-[a-zA-Z]*c[a-zA-Z]*$/.test(t));
      if (flagIndex > 0) {
        const after = part.split(/\s+/).slice(flagIndex + 1).join(" ");
        result.push(part, ...expandShellCommand(stripQuotes(after), depth + 1));
        continue;
      }
    }
    if (cmd === "eval") {
      result.push(part, ...expandShellCommand(stripQuotes(tokens.slice(1).join(" ")), depth + 1));
      continue;
    }
    result.push(part);
  }
  return result;
}

/** Befehle, deren eigentlicher Inhalt erst zur Laufzeit feststeht – keine Freigabe per Präfix-Regel. */
export function hasOpaqueShellConstructs(command: string): boolean {
  if (extractSubstitutions(command).length > 0) return true;
  return splitShellCommand(command).some((raw) => {
    const raw0 = basename(raw.trim().split(/\s+/)[0] ?? "");
    const tokens = unwrap(raw).split(/\s+/).filter(Boolean);
    const cmd = basename(tokens[0] ?? "");
    const wrapped = WRAPPERS.has(raw0) && raw0 !== "command";
    return cmd === "eval" || cmd === "source" || cmd === "." || (SHELLS.has(cmd) && tokens.length > 1) || wrapped;
  });
}

function matchBash(content: string, command: string, mode: "any" | "all"): boolean {
  const test = (part: string) => {
    if (content.endsWith(":*")) {
      const prefix = content.slice(0, -2).trim();
      return part === prefix || part.startsWith(`${prefix} `);
    }
    if (content.includes("*")) return globToRegExp(content.replace(/\//g, "\u0000")).test(part.replace(/\//g, "\u0000"));
    return part === content;
  };
  if (mode === "all") {
    // Freigabe nur, wenn der Befehl vollständig sichtbar ist und jeder Teilbefehl passt.
    if (hasOpaqueShellConstructs(command)) return false;
    const parts = splitShellCommand(command);
    return parts.length > 0 && parts.every(test);
  }
  // deny/ask: auch verschachtelte Befehle prüfen (bash -c, eval, $(…)).
  return [...splitShellCommand(command), ...expandShellCommand(command)].some(test);
}

const WINDOWS_DRIVE = /^[a-zA-Z]:[\\/]/;

/**
 * Pfad-Globs vergleichen mit "/". Windows-Pfade werden vereinheitlicht (Backslash, Groß-/Kleinschreibung);
 * eine Regel ohne Laufwerk wie /etc/** gilt dort auf jedem Laufwerk.
 */
function matchPath(pattern: string, target: string): boolean {
  if (!WINDOWS_DRIVE.test(target)) return globToRegExp(pattern).test(target);
  const unify = (p: string) => p.replace(/\\/g, "/").toLowerCase();
  const glob = unify(pattern);
  const path = unify(target);
  return globToRegExp(glob).test(glob.startsWith("/") ? path.slice(2) : path);
}

function expandPathPattern(pattern: string, cwd: string): string {
  if (pattern.startsWith("~/")) return resolve(homedir(), pattern.slice(2));
  if (pattern.startsWith("//")) return pattern.slice(1);
  if (pattern.startsWith("/") || WINDOWS_DRIVE.test(pattern)) return pattern;
  // Windows-Pfade auch dann richtig auflösen, wenn die Regel unter Linux geprüft wird (Tests, CI)
  return `${WINDOWS_DRIVE.test(cwd) ? win32.resolve(cwd) : resolve(cwd)}/${pattern}`;
}

const PATH_TOOLS = new Set(["read", "write", "edit", "multi_edit", "notebook_edit", "export_document", "glob", "grep", "ls"]);

export function ruleMatches(
  rule: PermissionRule,
  toolName: string,
  target: string | undefined,
  cwd: string,
  behavior: "allow" | "deny" | "ask"
): boolean {
  const ruleTool = rule.ruleValue.toolName;
  const nameMatches =
    ruleTool === "*" ||
    ruleTool === toolName ||
    (ruleTool.startsWith("mcp__") && toolName.startsWith(`${ruleTool}__`));
  if (!nameMatches) return false;

  const content = rule.ruleValue.ruleContent;
  if (content === undefined || content === "" || content === "*") return true;
  if (target === undefined) return false;

  if (toolName === "bash") return matchBash(content, target, behavior === "allow" ? "all" : "any");
  if (toolName === "web_fetch" && content.startsWith("domain:")) {
    const domain = content.slice(7);
    return target === domain || target.endsWith(`.${domain}`);
  }
  if (PATH_TOOLS.has(toolName)) return matchPath(expandPathPattern(content, cwd), target);
  return content === target;
}

export function rulesFromStrings(
  rules: string[] | undefined,
  behavior: PermissionRule["ruleBehavior"],
  source: PermissionRule["source"]
): PermissionRule[] {
  return (rules ?? []).map((r) => ({ source, ruleBehavior: behavior, ruleValue: parseRuleString(r) }));
}
