import type { Interface } from "node:readline/promises";
import type { AgentEventSink } from "@/core/agent/types";
import type { AppRuntime } from "@/core/app/runtime";

const dim = (s: string) => (process.stdout.isTTY ? `\x1b[2m${s}\x1b[0m` : s);
const yellow = (s: string) => (process.stdout.isTTY ? `\x1b[33m${s}\x1b[0m` : s);

function summarizeInput(input: Record<string, unknown>): string {
  const main = input.command ?? input.file_path ?? input.pattern ?? input.url ?? input.query ?? input.description ?? input.skill;
  const text = typeof main === "string" ? main : JSON.stringify(input);
  return text.length > 120 ? `${text.slice(0, 117)}…` : text;
}

export function terminalEvents(): AgentEventSink {
  let thinking = false;
  return {
    onReasoning(text) {
      if (!thinking) { process.stdout.write(dim("\n[denkt] ")); thinking = true; }
      process.stdout.write(dim(text));
    },
    onText(text) {
      if (thinking) { process.stdout.write("\n"); thinking = false; }
      process.stdout.write(text);
    },
    onNotice(text) {
      thinking = false;
      process.stdout.write(`\n${yellow(text)}\n`);
    },
    onToolStart(name, input) {
      thinking = false;
      process.stdout.write(dim(`\n● ${name}(${summarizeInput(input)})\n`));
    },
    onToolEnd(_name, result) {
      const first = result.content.split("\n").slice(0, 3).join(" ⏎ ");
      const mark = result.status === "completed" ? "⎿" : result.status === "blocked" ? "⊘" : "✗";
      process.stdout.write(dim(`  ${mark} ${first.length > 160 ? `${first.slice(0, 157)}…` : first}\n`));
    }
  };
}

/** Verbindet Rechte-Nachfragen und ask_user mit dem Terminal. */
export function attachTerminalPrompts(runtime: AppRuntime, readline: Interface): void {
  const sessionAllow = new Set<string>();
  runtime.services.askPermission = async (toolName, input, reason) => {
    const key = `${toolName}:${summarizeInput(input)}`;
    if (sessionAllow.has(toolName) && !reason.includes("Guard")) return true;
    process.stdout.write(`\n${yellow(`? ${toolName}(${summarizeInput(input)})`)}\n${reason ? `  ${reason}\n` : ""}`);
    const answer = (await readline.question("  Erlauben? [j]a / [n]ein / [i]mmer für dieses Tool in der Sitzung: ")).trim().toLowerCase();
    if (answer === "i" && !reason.includes("Guard")) { sessionAllow.add(toolName); return true; }
    void key;
    return answer === "j" || answer === "y" || answer === "ja";
  };
  runtime.services.askUser = async (question, options) => {
    process.stdout.write(`\n${yellow(`? ${question}`)}\n`);
    options?.forEach((o, i) => process.stdout.write(`  ${i + 1}. ${o}\n`));
    const answer = (await readline.question("  > ")).trim();
    const n = Number(answer);
    return options && Number.isInteger(n) && n >= 1 && n <= options.length ? options[n - 1] : answer;
  };
}
