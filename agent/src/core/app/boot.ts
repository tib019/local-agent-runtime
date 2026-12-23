import { createInterface, type Interface } from "node:readline/promises";
import { stdin, stdout } from "node:process";
import { formatHelpText, type CliArgs, startRepl } from "@/client/cli";
import { attachTerminalPrompts, terminalEvents } from "@/client/cli/terminal";
import { checkpointRuntime } from "@/persistence/session";
import { resolvePath } from "@/runtime/tools/core/util";
import { createAppRuntime, createEngineForRuntime, shutdownRuntime, type AppRuntime } from "./runtime";

function lastPrompt(runtime: AppRuntime): string {
  const user = [...runtime.sessionStore.getState().messages].reverse().find((m) => m.role === "user" && m.metadata?.source === "user");
  const text = user?.parts.find((p) => p.type === "text");
  const flat = text?.type === "text" ? text.text.split("<system-reminder>")[0].replace(/\s+/g, " ").trim() : "";
  return flat.length > 70 ? `${flat.slice(0, 69)}…` : flat || "keine";
}

function printRuntimeSummary(runtime: AppRuntime): void {
  const provider = runtime.providerRegistry.get(runtime.appStore.getState().config.providerId);
  const mcp = runtime.mcpClients.map((c) => `${c.name}${c.error ? " (Fehler)" : ` (${c.tools.length})`}`).join(", ") || "keine";
  const lines = [
    "Local Agent online.",
    runtime.resumed
      ? `Sitzung fortgesetzt, letzte Eingabe: „${lastPrompt(runtime)}“ · neu beginnen mit /clear`
      : `Neue Sitzung: ${runtime.sessionStore.getState().id}`,
    `Verzeichnis: ${runtime.runtimeContext.cwd}`,
    `Provider: ${provider.id} · Modell: ${runtime.appStore.getState().config.model}`,
    `Rechte-Modus: ${runtime.appStore.getState().config.permissionMode}`,
    `Tools: ${runtime.toolRegistry.list().length} · Skills: ${runtime.skills.length} · Hooks: ${runtime.hooks.count()} · Plugins: ${runtime.plugins.length} · MCP: ${mcp}`
  ];
  if (provider.id === "stub-local") lines.push("Achtung: stub-local ist nur ein Test-Provider ohne KI. Mit --provider openai-compatible oder settings.provider umstellen.");
  for (const line of lines) console.log(line);
}

export async function bootApp(args: CliArgs): Promise<void> {
  if (args.help) {
    console.log(formatHelpText());
    return;
  }

  const runtime = await createAppRuntime(process.cwd(), {
    providerId: args.providerId,
    model: args.model,
    baseUrl: args.baseUrl,
    apiKeyEnvVar: args.apiKeyEnvVar,
    permissionMode: args.permissionMode,
    fresh: args.fresh
  });

  const start = await runtime.hooks.run("SessionStart", {
    session_id: runtime.sessionStore.getState().id,
    cwd: runtime.runtimeContext.cwd,
    source: runtime.resumed ? "resume" : "startup"
  }, runtime.resumed ? "resume" : "startup");
  if (start.additionalContext.length) runtime.systemPrompt += `\n\n# Sitzungskontext\n${start.additionalContext.join("\n")}`;

  let readline: Interface | undefined;
  try {
    if (args.probeProvider) {
      printRuntimeSummary(runtime);
      const provider = runtime.providerRegistry.get(runtime.appStore.getState().config.providerId);
      const probe = provider.probe ? await provider.probe() : { ok: false, message: "Provider ohne probe()." };
      console.log(`Provider-Test: ${probe.ok ? "ok" : "fehlgeschlagen"} – ${probe.message}`);
      if ("details" in probe && probe.details) console.log(JSON.stringify(probe.details));
      return;
    }

    if (args.plan) {
      runtime.eventSink.current = terminalEvents();
      const result = await runtime.services.runPlan!({ planPath: resolvePath(runtime.runtimeContext.cwd, args.plan), range: args.tasks });
      if (!result.ok) process.exitCode = 1;
      return;
    }

    if (args.once && args.prompt) {
      if (stdin.isTTY) {
        readline = createInterface({ input: stdin, output: stdout });
        attachTerminalPrompts(runtime, readline);
      } else {
        runtime.appStore.getState().permissionContext.shouldAvoidPermissionPrompts = true;
      }
      const engine = createEngineForRuntime(runtime, terminalEvents());
      await engine.runTurn({ prompt: args.prompt });
      process.stdout.write("\n");
      return;
    }

    printRuntimeSummary(runtime);
    await startRepl(runtime);
  } finally {
    readline?.close();
    await checkpointRuntime(runtime);
    await shutdownRuntime(runtime);
  }
}
