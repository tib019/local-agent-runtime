import type { TodoItem, ToolDefinition } from "@/runtime/tools/contracts";
import { clip, searchSkills } from "@/runtime/skills/search";
import { fail, ok, requireString, resolvePath } from "./util";

const STATUS_MARK: Record<TodoItem["status"], string> = { pending: "[ ]", in_progress: "[~]", completed: "[x]" };

export const todoWriteTool: ToolDefinition = {
  name: "todo_write",
  description:
    "Pflegt die Aufgabenliste der Sitzung (ersetzt sie komplett). Für Aufgaben mit 3+ Schritten verwenden; " +
    "immer genau eine Aufgabe in_progress, erledigte sofort auf completed setzen.",
  dangerLevel: "low",
  readOnly: true,
  inputSchema: {
    type: "object",
    properties: {
      todos: {
        type: "array",
        items: {
          type: "object",
          properties: {
            content: { type: "string" },
            status: { type: "string", enum: ["pending", "in_progress", "completed"] },
            activeForm: { type: "string" }
          },
          required: ["content", "status"]
        }
      }
    },
    required: ["todos"]
  },
  async execute(input, context) {
    if (!Array.isArray(input.todos)) return fail("Parameter todos fehlt.");
    const todos = (input.todos as TodoItem[]).filter((t) => t && typeof t.content === "string");
    context.services.todos = todos;
    const rendered = todos.map((t) => `${STATUS_MARK[t.status] ?? "[ ]"} ${t.content}`).join("\n");
    return ok(`Aufgabenliste aktualisiert:\n${rendered || "(leer)"}`);
  }
};

export const taskTool: ToolDefinition = {
  name: "task",
  description:
    "Startet einen Subagenten mit frischem Kontext für eine abgeschlossene Teilaufgabe (Recherche über viele Dateien, " +
    "unabhängige Umsetzung). Er sieht diesen Verlauf nicht: prompt muss alles enthalten. Gibt seinen Abschlussbericht zurück.",
  dangerLevel: "medium",
  inputSchema: {
    type: "object",
    properties: {
      description: { type: "string", description: "3–5 Wörter" },
      prompt: { type: "string" },
      subagent_type: { type: "string", description: "Name eines definierten Agenten (agents/*.md), sonst general-purpose" }
    },
    required: ["description", "prompt"]
  },
  async execute(input, context) {
    const prompt = requireString(input, "prompt");
    if (!prompt) return fail("Parameter prompt fehlt.");
    if (!context.services.runSubagent) return fail("Subagenten sind in diesem Kontext nicht verfügbar.");
    const report = await context.services.runSubagent({
      description: String(input.description ?? "Subagent"),
      prompt,
      subagentType: typeof input.subagent_type === "string" ? input.subagent_type : undefined
    });
    return ok(report || "(Subagent ohne Bericht beendet)");
  }
};

export const runPlanTool: ToolDefinition = {
  name: "run_plan",
  description:
    "Arbeitet einen Umsetzungsplan (Markdown mit Aufgaben wie „# T01 – Titel“) selbständig ab: je Aufgabe ein frischer Subagent, " +
    "automatische Prüfungen, ein zweiter Subagent als Prüfer, dann ein lokaler Commit. Bei Plänen mit mehreren Aufgaben immer das hier " +
    "verwenden, statt sie selbst umzusetzen. Fertige Aufgaben werden übersprungen.",
  dangerLevel: "high",
  inputSchema: {
    type: "object",
    properties: { file_path: { type: "string", description: "Plan-Datei" }, tasks: { type: "string", description: "z. B. T04 oder T04-T06, sonst alle offenen" } },
    required: ["file_path"]
  },
  permissionTarget: (input, context) => (typeof input.file_path === "string" ? resolvePath(context.cwd, input.file_path) : undefined),
  async execute(input, context) {
    const file = requireString(input, "file_path");
    if (!file) return fail("Parameter file_path fehlt.");
    if (!context.services.runPlan) return fail("Pläne kann nur der Haupt-Agent starten.");
    const result = await context.services.runPlan({ planPath: resolvePath(context.cwd, file), range: requireString(input, "tasks") });
    return result.ok ? ok(result.report) : fail(result.report);
  }
};

export const askUserTool: ToolDefinition = {
  name: "ask_user",
  description: "Stellt dem Nutzer eine Frage (per Sprache oder Terminal) und wartet auf die Antwort. Nur bei echter Unklarheit.",
  dangerLevel: "low",
  readOnly: true,
  inputSchema: {
    type: "object",
    properties: { question: { type: "string" }, options: { type: "array", items: { type: "string" } } },
    required: ["question"]
  },
  async execute(input, context) {
    const question = requireString(input, "question");
    if (!question) return fail("Parameter question fehlt.");
    if (!context.services.askUser) return fail("Kein Nutzer erreichbar (unbeaufsichtigter Lauf). Selbst entscheiden und Annahme nennen.");
    const options = Array.isArray(input.options) ? (input.options as string[]) : undefined;
    return ok(`Antwort: ${await context.services.askUser(question, options)}`);
  }
};

export const skillTool: ToolDefinition = {
  name: "skill",
  description:
    "Lädt die Anleitung eines Skills (skill=Name) oder sucht passende Skills (query=Stichwörter, am besten deutsch und englisch). " +
    "Vor einer Aufgabe aufrufen, wenn ein Skill passt, und der Anleitung dann folgen.",
  dangerLevel: "low",
  readOnly: true,
  inputSchema: { type: "object", properties: { skill: { type: "string" }, query: { type: "string" } } },
  async execute(input, context) {
    const name = requireString(input, "skill");
    const all = context.services.skills?.list() ?? [];
    const render = (query: string) => searchSkills(all, query).map((s) => `- ${s.name}: ${clip(s.description, 200)}`).join("\n");
    const query = requireString(input, "query");
    if (!name) {
      if (!query) return fail("Parameter skill oder query fehlt.");
      return ok(render(query) || `Kein Skill passt zu „${query}“. Andere Stichwörter versuchen oder ohne Skill arbeiten.`);
    }
    const loaded = await context.services.skills?.load(name);
    if (!loaded) {
      return fail(`Skill ${name} nicht gefunden. Ähnlich:\n${render(name) || "keine"}`);
    }
    const body = loaded.body.replaceAll("${CLAUDE_SKILL_DIR}", loaded.summary.path);
    return ok(
      `Basisverzeichnis: ${loaded.summary.path} (relative Pfade wie references/… dort mit read öffnen, nur die gerade nötigen)\n` +
      "Werkzeugnamen aus Claude Code gelten hier klein geschrieben: Read=read, Write=write, Edit=edit, Bash=bash, Task/Agent=task, " +
      `AskUserQuestion=ask_user, TodoWrite=todo_write, WebFetch=web_fetch, WebSearch=web_search.\n\n${body}`
    );
  }
};
