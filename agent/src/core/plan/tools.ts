import { resolvePath } from "@/runtime/tools/core/util";
import { editTool, globTool, grepTool, lsTool, multiEditTool, readTool, writeTool, type ToolDefinition } from "@/runtime/tools";
import { inScope, type AgentJob } from "./runner";

/** Schreibwerkzeuge, die außerhalb der Aufgabe nichts ändern können. Darum ohne Einzelnachfrage. */
function scoped(tool: ToolDefinition, job: AgentJob): ToolDefinition {
  return {
    ...tool,
    dangerLevel: "low",
    async execute(input, context) {
      const path = typeof input.file_path === "string" ? resolvePath(context.cwd, input.file_path) : "";
      if (!path || !inScope(job.repo, path, job.files)) {
        const message = `${input.file_path ?? "(kein Pfad)"} gehört nicht zu ${job.taskId}. Erlaubt: ${job.files.join(", ") || "Dateien im Repo"}`;
        return { status: "blocked", content: message, errorMessage: message };
      }
      return tool.execute(input, context);
    }
  };
}

export function planTools(job: AgentJob): ToolDefinition[] {
  const reading = [readTool, grepTool, globTool, lsTool];
  if (job.role === "pruefer") return reading;
  return [
    ...reading,
    ...[writeTool, editTool, multiEditTool].map((t) => scoped(t, job)),
    {
      name: "run_checks",
      description: "Führt die Prüfungen des Plans aus (Typen, Linter, Tests, Vergleich mit dem geforderten Code) und nennt offene Punkte.",
      dangerLevel: "low",
      inputSchema: { type: "object", properties: {} },
      async execute() {
        const report = await job.runChecks();
        return report.startsWith("NICHT") ? { status: "failed", content: report, errorMessage: "Prüfungen nicht bestanden" } : { status: "completed", content: report };
      }
    }
  ];
}

export const PLAN_SYSTEM_PROMPTS: Record<AgentJob["role"], string> = {
  umsetzer:
    "Du bist ein sorgfältiger Entwickler und setzt genau eine Aufgabe um. Antworte auf Deutsch und knapp. " +
    "Lies eine Datei mit read, bevor du sie änderst; bei großen Dateien nur den nötigen Abschnitt (grep, dann offset/limit). " +
    "Ändern mit edit oder multi_edit, neue Dateien mit write. Code aus der Aufgabe wörtlich übernehmen, auch Umlaute und Anführungszeichen. " +
    "Viele Änderungen auf mehrere Aufrufe verteilen, höchstens 6 Ersetzungen oder rund 80 Zeilen je Aufruf. Findest du einen Suchtext nicht, lies die Stelle noch einmal, statt zu raten. Zum Schluss run_checks aufrufen und offene Punkte beheben.",
  pruefer:
    "Du bist ein kritischer, fairer Code-Prüfer. Du änderst nichts. Antworte auf Deutsch. Um Git und den Commit kümmert sich das Programm: .git nicht ansehen, git-Schritte der Aufgabe nicht bewerten. " +
    "Lies betroffene Funktionen vollständig, bevor du urteilst, und behaupte nichts, was du nicht im Code gesehen hast."
};
