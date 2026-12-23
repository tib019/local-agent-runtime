import { homedir } from "node:os";
import { resolve } from "node:path";
import { expandShellCommand } from "@/policy/permissions/rules";
import type { HookPayload, InProcessHook } from "./types";

/**
 * Eingebauter PreToolUse-Guard (ADR-006): fängt das kleine Set unumkehrbarer Aktionen ab und
 * verlangt eine Bestätigung. Alles andere läuft frei. Abschaltbar mit settings.guard.enabled=false.
 */

const CRITICAL_PATHS = ["/", "/*", "~", "~/", "~/*", "$HOME", "$HOME/", "${HOME}", "/home", "/home/*", "/etc", "/usr", "/boot", "/var", "/bin", "/sbin", "/lib", "/lib64", "/opt", "/root", "/srv", "/dev", "/proc", "/sys", ".", "./", "..", "*"];

function isRecursiveForceRm(tokens: string[]): boolean {
  let recursive = false;
  let force = false;
  for (const t of tokens) {
    if (t === "--recursive") recursive = true;
    else if (t === "--force") force = true;
    else if (/^-[a-zA-Z]+$/.test(t)) {
      if (/[rR]/.test(t)) recursive = true;
      if (t.includes("f")) force = true;
    }
  }
  return recursive && force;
}

function normalizeTarget(t: string): string {
  return t.replace(/^["']|["']$/g, "").replace(/\/+$/, "") || "/";
}

const PS_HOME = String.raw`(?:~|\$home|\$env:(?:userprofile|systemroot|systemdrive|programfiles|programdata|appdata|localappdata)|%userprofile%)[\\/]?\*?`;
const PS_ROOT = String.raw`[a-z]:[\\/]?\*?`;
const PS_SYSTEM = String.raw`[a-z]:[\\/](?:windows|program files(?: \(x86\))?|programdata)(?:[\\/][^"']*)?`;
const PS_USERS = String.raw`[a-z]:[\\/]users(?:[\\/][^\\/"'\s]+)?[\\/]?\*?`;
const PS_CRITICAL = new RegExp(String.raw`(?:^|[\s"',])(?:${PS_HOME}|${PS_SYSTEM}|${PS_USERS}|${PS_ROOT})(?=["'\s,]|$)`, "i");

/** Windows: PowerShell- und cmd-Befehle. Sucht im ganzen Text, damit auch powershell -Command "…" auffällt. */
function classifyWindowsCommand(command: string): string | undefined {
  for (const [, cmd, args] of command.matchAll(/(?<![\w-])(remove-item|ri|rm|rmdir|rd|del|erase)(?![\w-])([^;|&\n]*)/gi)) {
    if (/(?:^|\s)(?:-r\w*|\/s)(?=\s|["']|$)/i.test(args) && PS_CRITICAL.test(args)) return `${cmd} rekursiv auf einem System- oder Benutzerordner`;
  }
  const direct = /(?<![\w-])(format-volume|clear-disk|initialize-disk|remove-partition|diskpart|stop-computer|restart-computer)(?![\w-])/i.exec(command);
  if (direct) return direct[1];
  if (/(?<![\w-])(iwr|irm|curl|wget|invoke-webrequest|invoke-restmethod)(?![\w-])[^;\n]*\|\s*(iex|invoke-expression)(?![\w-])/i.test(command) ||
      /(?<![\w-])(iex|invoke-expression)(?![\w-])[^;\n]*(?<![\w-])(iwr|irm|invoke-webrequest|invoke-restmethod|downloadstring)(?![\w-])/i.test(command)) {
    return "Skript aus dem Netz direkt ausführen";
  }
  return undefined;
}

export function classifyCommand(command: string): string | undefined {
  const compact = command.replace(/\s+/g, " ");
  const windows = classifyWindowsCommand(command);
  if (windows) return windows;
  if (/:\s*\(\s*\)\s*\{\s*:\s*\|\s*:\s*&\s*\}\s*;?\s*:/.test(compact)) return "Fork-Bombe";
  if (/\b(curl|wget)\b[^|]*\|\s*(sudo\s+)?(ba|z|da)?sh\b/.test(compact)) return "Skript aus dem Netz direkt in die Shell";

  // expandShellCommand packt bash -c '…', eval, $(…), Backticks und Wrapper wie env/xargs/nohup aus
  // und trennt auch am einfachen & – sonst rutschen z. B. "true & rm -rf ~" oder "bash -c 'rm -rf ~'" durch.
  for (const part of expandShellCommand(command)) {
    const tokens = part.split(/\s+/).filter(Boolean);
    const [rawCmd, ...args] = tokens;
    if (!rawCmd) continue;
    const cmd = rawCmd.replace(/^.*\//, "");

    if (cmd === "rm" && isRecursiveForceRm(args)) {
      const targets = args.filter((a) => !a.startsWith("-")).map(normalizeTarget);
      const home = homedir();
      const hit = targets.find((t) => {
        if (CRITICAL_PATHS.includes(t)) return true;
        const abs = t.startsWith("~") ? resolve(home, t.slice(1).replace(/^\//, "")) : t;
        return abs === home || abs === resolve(home, "..") || /^\/(etc|usr|boot|bin|sbin|lib|lib64|var|opt|root)(\/\*?)?$/.test(abs);
      });
      if (hit) return `rm -rf auf ${hit}`;
    }
    if (cmd === "find" && args.some((a) => a === "-delete" || a === "-exec" || a === "-execdir")) {
      const home = homedir();
      const roots = args.slice(0, Math.max(0, args.findIndex((a) => a.startsWith("-")))).map(normalizeTarget);
      const hit = roots.find((t) => (CRITICAL_PATHS.includes(t) && ![".", "./", "..", "*"].includes(t)) || (t.startsWith("~") ? resolve(home, t.slice(1).replace(/^\//, "")) : t) === home);
      if (hit) return `find mit Löschen auf ${hit}`;
    }
    if (cmd === "dd" && args.some((a) => /^of=\/dev\/(sd|nvme|mmcblk|hd|vd|disk)/.test(a))) return "dd auf ein Blockgerät";
    if (/^mkfs(\.|$)/.test(cmd) || cmd === "wipefs" || (cmd === "sgdisk" && args.some((a) => a.startsWith("--zap")))) return `${cmd} (Dateisystem/Partition löschen)`;
    if ((cmd === "fdisk" || cmd === "parted" || cmd === "cfdisk") && args.some((a) => a.startsWith("/dev/"))) return `${cmd} auf einem Gerät`;
    if ((cmd === "chmod" || cmd === "chown") && args.some((a) => /^-[a-zA-Z]*R/.test(a)) && args.some((a) => normalizeTarget(a) === "/")) return `${cmd} -R auf /`;
    if (["shutdown", "reboot", "poweroff", "halt"].includes(cmd) || (cmd === "systemctl" && /^(poweroff|reboot|halt)$/.test(args[0] ?? ""))) return "System herunterfahren/neu starten";
    if (cmd === "git") {
      const sub = args[0];
      if (sub === "push" && args.some((a) => a === "--force" || a === "-f" || a.startsWith("--force") || /^\+/.test(a))) return "git push --force";
      if (sub === "reset" && args.includes("--hard")) return "git reset --hard (verwirft lokale Änderungen)";
      if (sub === "clean" && args.some((a) => /^-[a-zA-Z]*f/.test(a))) return "git clean -f (löscht ungetrackte Dateien)";
    }
  }
  if (/>\s*\/dev\/(sd|nvme|mmcblk)/.test(compact)) return "Schreiben direkt auf ein Blockgerät";
  return undefined;
}

const SYSTEM_PATH = /^\/(etc|boot|usr|bin|sbin|lib|lib64)\//;

export function classifyToolCall(payload: HookPayload): string | undefined {
  const input = payload.tool_input ?? {};
  if (payload.tool_name === "bash" && typeof input.command === "string") return classifyCommand(input.command);
  if (["write", "edit", "multi_edit"].includes(payload.tool_name ?? "")) {
    const p = typeof input.file_path === "string" ? resolve(payload.cwd, input.file_path) : "";
    if (SYSTEM_PATH.test(p)) return `Systemdatei ändern: ${p}`;
  }
  return undefined;
}

export const destructiveActionGuard: InProcessHook = (payload) => {
  const reason = classifyToolCall(payload);
  if (!reason) return undefined;
  return { permissionDecision: "ask", reason: `Sicherheits-Guard: ${reason}. Bestätigung nötig.` };
};
