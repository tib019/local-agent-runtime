import { createInterface } from "node:readline/promises";
import { stdin as input, stdout as output } from "node:process";
import { createEngineForRuntime, type AppRuntime } from "@/core/app/runtime";
import { checkpointRuntime } from "@/persistence/session";
import { PERMISSION_MODES, asSessionId, type PermissionMode } from "@/shared/types";
import { createSessionState } from "@/state/session";
import { clip, searchSkills } from "@/runtime/skills";
import { resolvePath } from "@/runtime/tools/core/util";
import { attachTerminalPrompts, terminalEvents } from "./terminal";

const HELP = [
  "/status            Sitzung, Modell, Modus",
  "/tools             alle Tools",
  "/skills [suche]    Skills auflisten oder suchen; /agents zeigt Subagenten",
  "/<skill> [args]    Skill direkt anwenden, z. B. /bewerbung-schreiben",
  "/hooks /plugins /mcp",
  "/plan <datei> [T04-T06]  Plan mit Subagenten abarbeiten, prüfen, committen",
  "/todos             aktuelle Aufgabenliste",
  "/mode <modus>      " + PERMISSION_MODES.join(" | "),
  "/think on|off      Denken des Modells an- oder abschalten",
  "/clear             neue Sitzung",
  "/exit              beenden",
  "/<befehl> [args]   eigener Befehl aus commands/*.md"
].join("\n");

export async function startRepl(runtime: AppRuntime): Promise<void> {
  const readline = createInterface({ input, output });
  attachTerminalPrompts(runtime, readline);
  const engine = createEngineForRuntime(runtime, terminalEvents());
  console.log("Befehle: /help\n");

  try {
    while (true) {
      const raw = (await readline.question("local-agent> ")).trim();
      if (!raw) continue;

      if (raw.startsWith("/")) {
        const [cmd, ...rest] = raw.slice(1).split(/\s+/);
        const arg = rest.join(" ");
        const state = runtime.appStore.getState();
        switch (cmd) {
          case "exit": case "quit": return;
          case "help": console.log(HELP); continue;
          case "status": {
            const s = runtime.sessionStore.getState();
            console.log(`Sitzung ${s.id} · ${s.messages.length} Nachrichten · Modell ${state.config.model} · Modus ${state.permissionContext.mode}`);
            continue;
          }
          case "tools": console.log(runtime.toolRegistry.list().map((t) => `${t.name} [${t.dangerLevel}]`).join("\n")); continue;
          case "skills": {
            const shown = arg ? searchSkills(runtime.skills, arg, 15) : runtime.skills;
            console.log(shown.map((s) => `${s.name} – ${clip(s.description, 110)}`).join("\n") || "keine");
            console.log(`\n${shown.length} von ${runtime.skills.length} Skills. Suchen: /skills <stichwort>`);
            continue;
          }
          case "agents": console.log(runtime.agents.map((a) => `${a.name} (${a.source}) – ${a.description}`).join("\n") || "nur general-purpose"); continue;
          case "hooks": console.log(`${runtime.hooks.count()} Hooks aktiv (inkl. Guard: ${runtime.settings.guard?.enabled !== false ? "an" : "aus"})`); continue;
          case "plugins": console.log(runtime.plugins.map((p) => `${p.name} ${p.version ?? ""} – ${p.root}`).join("\n") || "keine"); continue;
          case "mcp": console.log(runtime.mcpClients.map((c) => `${c.name}: ${c.error ? `Fehler – ${c.error}` : c.tools.map((t) => t.name).join(", ")}`).join("\n") || "keine"); continue;
          case "todos": console.log(runtime.services.todos.map((t) => `[${t.status}] ${t.content}`).join("\n") || "leer"); continue;
          case "mode":
            if (PERMISSION_MODES.includes(arg as PermissionMode)) {
              runtime.appStore.updateState((s) => ({ ...s, config: { ...s.config, permissionMode: arg as PermissionMode }, permissionContext: { ...s.permissionContext, mode: arg as PermissionMode } }));
              console.log(`Modus: ${arg}`);
            } else console.log(`Modi: ${PERMISSION_MODES.join(", ")}`);
            continue;
          case "plan": {
            const match = /^(.*?)(?:\s+([A-Z]{0,3}\d+(?:-[A-Z]{0,3}\d+)?))?$/i.exec(arg.trim());
            const file = match?.[1].replace(/^["']|["']$/g, "");
            if (!file) { console.log("Aufruf: /plan <datei> [T04-T06]"); continue; }
            try { await runtime.services.runPlan!({ planPath: resolvePath(runtime.runtimeContext.cwd, file), range: match?.[2] }); }
            catch (error) { console.log(`\n[Fehler] ${error instanceof Error ? error.message : error}`); }
            continue;
          }
          case "think":
            if (arg === "on" || arg === "off") {
              runtime.appStore.updateState((s) => ({ ...s, config: { ...s.config, reasoning: arg } }));
            }
            console.log(`Denken: ${runtime.appStore.getState().config.reasoning ?? "Standard des Servers"}`);
            continue;
          case "clear":
            runtime.sessionStore.setState(createSessionState(asSessionId(crypto.randomUUID()), runtime.runtimeContext.cwd, runtime.runtimeContext.projectRoot));
            runtime.services.readFiles.clear();
            runtime.services.todos = [];
            console.log("Neue Sitzung.");
            continue;
          default: {
            const command = runtime.commands.find((c) => c.name === cmd);
            const skill = command ? undefined : await runtime.services.skills?.load(cmd);
            if (!command && !skill) { console.log(`Unbekannter Befehl /${cmd}. /help`); continue; }
            const prompt = !command
              ? `Lade zuerst den Skill ${skill!.summary.name} mit dem Tool skill und arbeite dann danach.\n\n${arg}`.trim()
              : command.body.includes("$ARGUMENTS") ? command.body.replaceAll("$ARGUMENTS", arg) : `${command.body}\n\n${arg}`.trim();
            await engine.runTurn({ prompt });
            process.stdout.write("\n\n");
            await checkpointRuntime(runtime);
            continue;
          }
        }
      }

      try {
        await engine.runTurn({ prompt: raw });
      } catch (error) {
        console.log(`\n[Fehler] ${error instanceof Error ? error.message : error}`);
      }
      process.stdout.write("\n\n");
      await checkpointRuntime(runtime);
    }
  } finally {
    readline.close();
  }
}
