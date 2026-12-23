import { spawn, type ChildProcess } from "node:child_process";
import type { ToolDefinition } from "@/runtime/tools/contracts";
import { fail, ok, requireString, truncate } from "./util";

const DEFAULT_TIMEOUT = 120_000;
const MAX_TIMEOUT = 600_000;
const CWD_MARKER = "__LOCAL_AGENT_CWD__";
const isWindows = process.platform === "win32";

function shellInvocation(command: string, cwd: string): { file: string; args: string[] } {
  if (isWindows) {
    // Out-String: sonst geht die Ausgabe von Objekten (pwd, Get-ChildItem) verloren, weil exit vor dem Formatieren kommt.
    // Windows PowerShell 5.1 liest und schreibt Dateien sonst in der Windows-Codepage: Umlaute gingen kaputt.
    const utf8 = ["Get-Content", "Set-Content", "Add-Content", "Out-File", "Select-String"].map((c) => `$PSDefaultParameterValues['${c}:Encoding'] = 'UTF8'; `).join("");
    // npm, npx & Co.: die .ps1-Fassung ist auf vielen Rechnern gesperrt, die .cmd daneben läuft immer.
    const shims = "foreach ($n in 'npm','npx','pnpm','yarn','corepack') { Set-Alias $n \"$n.cmd\" }; ";
    const wrapped = `${shims}$global:LASTEXITCODE = $null; $Error.Clear(); [Console]::OutputEncoding = New-Object System.Text.UTF8Encoding $false; ${utf8}` +
      `Set-Location -LiteralPath '${cwd.replace(/'/g, "''")}'; . {\n${command}\n} | Out-String -Stream -Width 4096; ` +
      // Ein gar nicht gestarteter Befehl setzt keinen Exit-Code und sah bisher wie ein Erfolg aus
      `$ec = $LASTEXITCODE; if ($ec -eq $null) { $ec = [int][bool]($Error | Where-Object { $_.FullyQualifiedErrorId -match 'CommandNotFound|UnauthorizedAccess' }) }; Write-Output "\`n${CWD_MARKER}$((Get-Location).Path)"; exit $ec`;
    return { file: "powershell", args: ["-NoProfile", "-Command", wrapped] };
  }
  const quoted = `'${cwd.replace(/'/g, `'\\''`)}'`;
  const wrapped = `cd ${quoted} || exit 1\n${command}\n__ec=$?\nprintf '\\n${CWD_MARKER}%s' "$PWD"\nexit $__ec`;
  return { file: process.env.SHELL?.endsWith("zsh") ? "zsh" : "bash", args: ["-c", wrapped] };
}

/** Python schreibt in Pipes sonst in der Windows-Codepage, Umlaute kämen kaputt an. */
function shellEnv(): NodeJS.ProcessEnv {
  return isWindows ? { PYTHONIOENCODING: "utf-8", ...process.env } : process.env;
}

/** Ganze Prozessgruppe beenden, sonst halten Kindprozesse (z. B. sleep) die Pipes offen. */
export function killTree(child: ChildProcess, signal: NodeJS.Signals = "SIGTERM"): void {
  if (!isWindows && child.pid) {
    try { process.kill(-child.pid, signal); return; } catch { /* Gruppe schon weg */ }
  }
  if (isWindows && child.pid) {
    // child.kill träfe nur PowerShell, gestartete Server liefen weiter.
    spawn("taskkill", ["/PID", String(child.pid), "/T", "/F"], { stdio: "ignore" }).on("error", () => child.kill(signal));
    return;
  }
  child.kill(signal);
}

function splitCwd(output: string): { text: string; cwd?: string } {
  const index = output.lastIndexOf(CWD_MARKER);
  if (index === -1) return { text: output };
  return { text: output.slice(0, index).replace(/\n$/, ""), cwd: output.slice(index + CWD_MARKER.length).trim() };
}

export const bashTool: ToolDefinition = {
  name: "bash",
  description:
    "Führt einen Shell-Befehl aus (bash unter Linux/macOS, PowerShell unter Windows). " +
    "Das Arbeitsverzeichnis bleibt zwischen Aufrufen erhalten. Timeout Standard 120 s, max. 600 s. " +
    "Mit run_in_background=true läuft der Befehl weiter; Ausgabe mit bash_output lesen, mit kill_shell beenden. " +
    "Für Dateien lesen/suchen/bearbeiten die eigenen Tools (read, grep, glob, edit) statt cat/grep/sed verwenden.",
  dangerLevel: "high",
  inputSchema: {
    type: "object",
    properties: {
      command: { type: "string", description: "Auszuführender Befehl" },
      timeout: { type: "number", description: "Timeout in Millisekunden (max. 600000)" },
      description: { type: "string", description: "Kurz, was der Befehl tut (5–10 Wörter)" },
      run_in_background: { type: "boolean", description: "Im Hintergrund starten" }
    },
    required: ["command"]
  },
  permissionTarget: (input) => (typeof input.command === "string" ? input.command : undefined),
  async execute(input, context) {
    const command = requireString(input, "command");
    if (!command) return fail("Parameter command fehlt.");
    const cwd = context.services.shellCwd ?? context.cwd;
    const { file, args } = shellInvocation(command, cwd);

    if (input.run_in_background === true) {
      const id = `shell_${crypto.randomUUID().slice(0, 8)}`;
      const child = spawn(file, args, { cwd, env: shellEnv(), stdio: ["ignore", "pipe", "pipe"], detached: !isWindows });
      const shell = { id, command, child, output: "", readOffset: 0, exitCode: null as number | null, startedAt: new Date().toISOString() };
      child.stdout?.on("data", (c) => (shell.output += c.toString()));
      child.stderr?.on("data", (c) => (shell.output += c.toString()));
      child.on("close", (code) => (shell.exitCode = code ?? -1));
      context.services.shells.set(id, shell);
      return ok(`Im Hintergrund gestartet. bash_id: ${id}`, { structuredData: { bash_id: id } });
    }

    const timeout = Math.min(typeof input.timeout === "number" ? input.timeout : DEFAULT_TIMEOUT, MAX_TIMEOUT);
    const result = await new Promise<{ out: string; code: number | null; timedOut: boolean }>((done) => {
      const child = spawn(file, args, { cwd, env: shellEnv(), stdio: ["ignore", "pipe", "pipe"], detached: !isWindows });
      let out = "";
      let timedOut = false;
      const timer = setTimeout(() => {
        timedOut = true;
        killTree(child);
        setTimeout(() => killTree(child, "SIGKILL"), 2000).unref();
      }, timeout);
      child.stdout?.on("data", (c) => (out += c.toString()));
      child.stderr?.on("data", (c) => (out += c.toString()));
      child.on("error", (e) => { clearTimeout(timer); done({ out: out + e.message, code: 127, timedOut }); });
      child.on("close", (code) => { clearTimeout(timer); done({ out, code, timedOut }); });
    });

    const { text, cwd: newCwd } = splitCwd(result.out);
    if (newCwd) context.services.shellCwd = newCwd;
    const body = truncate(text.trimEnd()) || "(keine Ausgabe)";

    if (result.timedOut) return fail(`${body}\n\n[Abbruch nach ${timeout} ms]`);
    if (result.code !== 0) {
      return { status: "failed", content: `${body}\n\n[Exit-Code ${result.code}]`, errorMessage: `Exit-Code ${result.code}` };
    }
    return ok(body);
  }
};

export const bashOutputTool: ToolDefinition = {
  name: "bash_output",
  description: "Liest neue Ausgabe einer Hintergrund-Shell seit dem letzten Abruf. Optional Regex-Filter.",
  dangerLevel: "low",
  readOnly: true,
  inputSchema: {
    type: "object",
    properties: {
      bash_id: { type: "string" },
      filter: { type: "string", description: "Regex; nur passende Zeilen zurückgeben" }
    },
    required: ["bash_id"]
  },
  async execute(input, context) {
    const id = requireString(input, "bash_id");
    const shell = id ? context.services.shells.get(id) : undefined;
    if (!shell) return fail(`Keine Hintergrund-Shell ${id ?? ""}.`);
    let chunk = shell.output.slice(shell.readOffset);
    shell.readOffset = shell.output.length;
    const filter = requireString(input, "filter");
    if (filter) {
      const re = new RegExp(filter);
      chunk = chunk.split("\n").filter((line) => re.test(line)).join("\n");
    }
    const status = shell.exitCode === null ? "läuft" : `beendet (Exit-Code ${shell.exitCode})`;
    return ok(`Status: ${status}\n${truncate(chunk) || "(keine neue Ausgabe)"}`);
  }
};

export const killShellTool: ToolDefinition = {
  name: "kill_shell",
  description: "Beendet eine Hintergrund-Shell.",
  dangerLevel: "low",
  inputSchema: { type: "object", properties: { shell_id: { type: "string" } }, required: ["shell_id"] },
  async execute(input, context) {
    const id = requireString(input, "shell_id");
    const shell = id ? context.services.shells.get(id) : undefined;
    if (!shell) return fail(`Keine Hintergrund-Shell ${id ?? ""}.`);
    if (shell.exitCode === null) killTree(shell.child);
    context.services.shells.delete(shell.id);
    return ok(`Shell ${shell.id} beendet.`);
  }
};
