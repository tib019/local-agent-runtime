import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { createAppState } from "@/state/app";
import { createSessionState } from "@/state/session";
import { createStore } from "@/state/store";
import { createRuntimeContext } from "@/core/context";
import { OpenAICompatibleAdapter, StubProviderAdapter } from "@/provider/adapters";
import { createProviderRegistry } from "@/provider/registry";
import {
  createCoreTools,
  createToolRegistry,
  createToolServices,
  type ToolDefinition,
  type ToolRegistry,
  type ToolServices
} from "@/runtime/tools";
import { HookEngine, destructiveActionGuard } from "@/runtime/hooks";
import { killTree } from "@/runtime/tools/core/bashTool";
import {
  createSkillLookup,
  discoverMarkdownDefinitions,
  discoverSkills,
  searchSkills,
  splitSkills,
  clip,
  type MarkdownDefinition,
  type SkillSource
} from "@/runtime/skills";
import { discoverExternalPlugins, discoverPlugins, type LoadedPlugin } from "@/runtime/plugins";
import { resolvePath } from "@/runtime/tools/core/util";
import { urlsFromText } from "@/runtime/web/urls";
import { connectMcpServers, type McpClient, type McpServerConfig } from "@/runtime/mcp";
import { loadSettings, type AgentSettings } from "@/config/settings";
import { normalizeToolName, rulesFromStrings } from "@/policy/permissions";
import { buildSystemPrompt } from "@/core/agent/systemPrompt";
import { QueryEngine } from "@/core/agent/queryEngine";
import { runPlan, type AgentJob } from "@/core/plan/runner";
import { PLAN_SYSTEM_PROMPTS, planTools } from "@/core/plan/tools";
import { bashTool } from "@/runtime/tools/core/bashTool";
import type { AgentEventSink } from "@/core/agent/types";
import { loadOrCreateRuntimeState } from "@/persistence/session";
import type { LocalStateRepository } from "@/persistence/storage";
import type { AppConfig } from "@/config/defaults";
import { asSessionId, type PermissionMode } from "@/shared/types";
import type { SkillSummary } from "@/runtime/tools";

/** Unter diesem Wert sind Treffer meist Zufall (ein einzelnes häufiges Wort). */
const SUGGEST_MIN_SCORE = 6;
/** Modellnamen aus Claude-Code-Agenten gibt es lokal nicht; dann gilt das Modell der Sitzung. */
const CLAUDE_MODELS = /^(sonnet|opus|haiku|fable|claude)/i;

export interface RuntimeConfigOverrides {
  providerId?: string;
  model?: string;
  baseUrl?: string;
  apiKeyEnvVar?: string;
  permissionMode?: PermissionMode;
  voice?: boolean;
  fresh?: boolean;
}

export interface AppRuntime {
  appStore: ReturnType<typeof createStore<ReturnType<typeof createAppState>>>;
  sessionStore: ReturnType<typeof createStore<ReturnType<typeof createSessionState>>>;
  runtimeContext: ReturnType<typeof createRuntimeContext>;
  providerRegistry: ReturnType<typeof createProviderRegistry>;
  toolRegistry: ToolRegistry;
  stateRepository: LocalStateRepository;
  resumed: boolean;
  settings: AgentSettings;
  hooks: HookEngine;
  services: ToolServices;
  systemPrompt: string;
  skills: SkillSummary[];
  agents: MarkdownDefinition[];
  commands: MarkdownDefinition[];
  plugins: LoadedPlugin[];
  mcpClients: McpClient[];
  maxTurns: number;
  contextTokens?: number;
  /** Ausgabe des Haupt-Agenten; Subagenten melden ihre Schritte ebenfalls dorthin */
  eventSink: { current?: AgentEventSink };
}

export function applyRuntimeConfigOverrides(
  config: AppConfig,
  settings: AgentSettings,
  overrides?: RuntimeConfigOverrides
): AppConfig {
  return {
    ...config,
    providerId: overrides?.providerId ?? settings.provider ?? config.providerId,
    model: overrides?.model ?? settings.model ?? config.model,
    reasoning: settings.reasoning ?? config.reasoning,
    permissionMode: overrides?.permissionMode ?? settings.permissions?.defaultMode ?? config.permissionMode,
    providerSettings: {
      ...config.providerSettings,
      openaiCompatible: {
        ...config.providerSettings.openaiCompatible,
        baseUrl: overrides?.baseUrl ?? settings.baseUrl ?? config.providerSettings.openaiCompatible.baseUrl,
        apiKeyEnvVar: overrides?.apiKeyEnvVar ?? config.providerSettings.openaiCompatible.apiKeyEnvVar
      }
    }
  };
}

function findGitRoot(cwd: string): string | undefined {
  let dir = cwd;
  for (;;) {
    if (existsSync(join(dir, ".git"))) return dir;
    const parent = dirname(dir);
    if (parent === dir) return undefined;
    dir = parent;
  }
}

/** Quellen in aufsteigender Priorität: Nutzer < Plugins < Projekt. */
function extensionSources(cwd: string, kind: "skills" | "agents" | "commands", plugins: LoadedPlugin[], includeClaude: boolean): SkillSource[] {
  const home = homedir();
  const pluginDir = (p: LoadedPlugin) => (kind === "skills" ? p.skillsDir : kind === "agents" ? p.agentsDir : p.commandsDir);
  return [
    ...(includeClaude ? [{ dir: join(home, ".claude", kind), source: "user:.claude" }] : []),
    { dir: join(home, ".local-agent", kind), source: "user" },
    ...plugins.map((p) => ({ dir: pluginDir(p), source: `plugin:${p.name}`, prefix: kind === "skills" ? p.name : undefined })),
    ...(includeClaude ? [{ dir: join(cwd, ".claude", kind), source: "project:.claude" }] : []),
    { dir: join(cwd, ".local-agent", kind), source: "project" }
  ];
}

export async function createAppRuntime(
  cwd: string,
  overrides?: RuntimeConfigOverrides
): Promise<AppRuntime> {
  const settings = await loadSettings(cwd);
  for (const [key, value] of Object.entries(settings.env ?? {})) process.env[key] ??= value;

  const { appState, sessionState, repository, resumed } = await loadOrCreateRuntimeState(cwd, overrides?.fresh);
  const resolvedConfig = applyRuntimeConfigOverrides(appState.config, settings, overrides);
  appState.config = resolvedConfig;
  appState.permissionContext = {
    ...appState.permissionContext,
    mode: resolvedConfig.permissionMode,
    alwaysAllowRules: [...appState.permissionContext.alwaysAllowRules, ...rulesFromStrings(settings.permissions?.allow, "allow", "userSettings")],
    alwaysDenyRules: [...appState.permissionContext.alwaysDenyRules, ...rulesFromStrings(settings.permissions?.deny, "deny", "userSettings")],
    alwaysAskRules: [...appState.permissionContext.alwaysAskRules, ...rulesFromStrings(settings.permissions?.ask, "ask", "userSettings")]
  };

  const includeClaude = settings.includeClaudeDirs !== false;
  const ownPlugins = await discoverPlugins(
    [join(homedir(), ".local-agent", "plugins"), join(cwd, ".local-agent", "plugins")],
    settings.enabledPlugins
  );
  const externalPlugins = await discoverExternalPlugins(
    (settings.pluginDirs ?? []).map((dir) => resolvePath(cwd, dir)),
    settings.enabledPlugins,
    settings.trustedPlugins
  );
  const plugins = [...externalPlugins.filter((p) => !ownPlugins.some((own) => own.name === p.name)), ...ownPlugins];

  // Hooks: Settings + Plugins + eingebauter Guard
  const hooks = new HookEngine();
  for (const [event, matchers] of Object.entries(settings.hooks ?? {})) hooks.add(event as never, matchers ?? []);
  for (const plugin of plugins) {
    for (const [event, matchers] of Object.entries(plugin.hooks)) hooks.add(event as never, matchers ?? []);
  }
  if (settings.guard?.enabled !== false) hooks.register("PreToolUse", destructiveActionGuard, "bash|write|edit|multi_edit");

  // Skills, Agents, Commands
  const skills = await discoverSkills([
    ...(settings.skillDirs ?? []).map((dir) => ({ dir: resolvePath(cwd, dir), source: "skillDirs" })),
    ...extensionSources(cwd, "skills", plugins, includeClaude)
  ]);
  const agents = await discoverMarkdownDefinitions(extensionSources(cwd, "agents", plugins, includeClaude));
  const commands = await discoverMarkdownDefinitions(extensionSources(cwd, "commands", plugins, includeClaude));

  // Nicht gelistete Skills: zur Eingabe passende vorschlagen, sonst erfährt das Modell nie von ihnen
  const { searchable } = splitSkills(skills, settings.pinnedSkills);
  if (searchable.length) {
    hooks.register("UserPromptSubmit", ({ prompt }) => {
      const hits = searchSkills(searchable, prompt ?? "", 4, SUGGEST_MIN_SCORE);
      if (hits.length === 0) return undefined;
      return { additionalContext: [`Vielleicht passende Skills (nur laden, wenn wirklich hilfreich):\n${hits.map((s) => `- ${s.name}: ${clip(s.description, 140)}`).join("\n")}`] };
    });
  }

  // MCP
  const mcpServers: Record<string, McpServerConfig> = { ...(settings.mcpServers ?? {}) };
  for (const plugin of plugins) Object.assign(mcpServers, plugin.mcpServers);
  const mcpClients = await connectMcpServers(mcpServers, cwd);
  const mcpTools = mcpClients.flatMap((c) => c.toToolDefinitions());

  const gitRoot = findGitRoot(cwd);
  const runtimeContext = { ...createRuntimeContext(cwd, gitRoot), isGitRepository: Boolean(gitRoot) };
  const appStore = createStore(appState);
  const sessionStore = createStore(sessionState);

  const providerRegistry = createProviderRegistry([
    new StubProviderAdapter(),
    new OpenAICompatibleAdapter({
      baseUrl: resolvedConfig.providerSettings.openaiCompatible.baseUrl,
      apiKey: process.env[resolvedConfig.providerSettings.openaiCompatible.apiKeyEnvVar]
    })
  ]);

  const allTools: ToolDefinition[] = [...createCoreTools(), ...mcpTools];
  const toolRegistry = createToolRegistry(allTools, { hooks });
  const maxTurns = settings.maxTurns ?? 100;

  const systemPrompt = buildSystemPrompt({
    cwd: runtimeContext.cwd,
    skills,
    pinnedSkills: settings.pinnedSkills,
    agents: [{ name: "general-purpose", description: "Allgemeiner Agent für Recherche und Umsetzung" }, ...agents],
    isGitRepository: runtimeContext.isGitRepository,
    append: settings.appendSystemPrompt,
    voice: overrides?.voice
  });

  const services = createToolServices({
    skills: createSkillLookup(skills),
    webSearchUrl: settings.searxngUrl
  });

  // Nur Adressen aus Eingaben des Nutzers: Aufträge an Subagenten schreibt das Modell
  hooks.register("UserPromptSubmit", ({ session_id, prompt }) => {
    if (session_id === sessionStore.getState().id) for (const url of urlsFromText(prompt ?? "")) services.seenUrls.add(url);
    return undefined;
  });

  const eventSink: { current?: AgentEventSink } = {};

  // Subagenten: frischer Kontext, eigenes Tool-Set ohne task (keine Rekursion), gleiche Hooks und Rechte
  services.runSubagent = async ({ prompt, subagentType }) => {
    const definition = subagentType && subagentType !== "general-purpose"
      ? agents.find((a) => a.name === subagentType)
      : undefined;
    if (subagentType && subagentType !== "general-purpose" && !definition) {
      return `Unbekannter subagent_type ${subagentType}. Verfügbar: general-purpose, ${agents.map((a) => a.name).join(", ")}`;
    }
    const allowed = definition?.data.tools
      ? new Set(definition.data.tools.replace(/[\[\]"']/g, "").split(",").map((t) => normalizeToolName(t.trim())))
      : undefined;
    const subTools = allTools.filter((t) => t.name !== "task" && t.name !== "run_plan" && (!allowed || allowed.has(t.name) || [...allowed].some((a) => t.name.startsWith(`${a}__`))));
    const subSession = createStore(createSessionState(asSessionId(crypto.randomUUID()), runtimeContext.cwd, runtimeContext.projectRoot));
    const subServices = createToolServices({
      skills: services.skills,
      webSearchUrl: services.webSearchUrl,
      askPermission: services.askPermission,
      askUser: services.askUser,
      shellCwd: services.shellCwd,
      seenUrls: services.seenUrls
    });
    const model = definition?.data.model && definition.data.model !== "inherit" && !CLAUDE_MODELS.test(definition.data.model) ? definition.data.model : undefined;
    const engine = new QueryEngine({
      provider: providerRegistry.get(appStore.getState().config.providerId),
      toolRegistry: createToolRegistry(subTools, { hooks }),
      appStore,
      sessionStore: subSession,
      runtimeContext,
      services: subServices,
      hooks,
      systemPrompt: [systemPrompt, definition?.body ?? "Du bist ein Subagent. Erledige die Aufgabe vollständig und schließe mit einem knappen Bericht der Ergebnisse ab."].join("\n\n"),
      maxTurns,
      contextTokens: settings.contextTokens,
      model,
      isSubagent: true,
      events: {
        onNotice: (text) => eventSink.current?.onNotice?.(text),
        onToolStart: (name, input) => eventSink.current?.onToolStart?.(`Subagent: ${name}`, input),
        onToolEnd: (name, toolResult) => eventSink.current?.onToolEnd?.(name, toolResult)
      }
    });
    const result = await engine.runTurn({ prompt });
    return result.assistantText;
  };

  // Plan-Modus: jede Aufgabe und jede Prüfung bekommt einen Agenten mit leerem Kontext und nur den nötigen Werkzeugen
  const runPlanAgent = async (job: AgentJob): Promise<string> => {
    const label = `${job.taskId} ${job.role === "pruefer" ? "Prüfer" : "Umsetzer"}`;
    const engine = new QueryEngine({
      provider: providerRegistry.get(appStore.getState().config.providerId),
      toolRegistry: createToolRegistry(planTools(job), { hooks }),
      appStore,
      sessionStore: createStore(createSessionState(asSessionId(crypto.randomUUID()), job.repo, job.repo)),
      runtimeContext: { ...runtimeContext, cwd: job.repo, projectRoot: job.repo },
      services: createToolServices({ askPermission: services.askPermission }),
      systemPrompt: PLAN_SYSTEM_PROMPTS[job.role],
      maxTurns: 60,
      contextTokens: settings.contextTokens,
      isSubagent: true,
      reasoning: job.role === "pruefer" ? "on" : "off",
      events: {
        onNotice: (text) => eventSink.current?.onNotice?.(text),
        onToolStart: (name, input) => eventSink.current?.onToolStart?.(`${label}: ${name}`, input),
        onToolEnd: (name, toolResult) => eventSink.current?.onToolEnd?.(name, toolResult)
      }
    });
    return (await engine.runTurn({ prompt: job.prompt })).assistantText;
  };
  services.runPlan = ({ planPath, range }) => runPlan({ planPath, cwd: runtimeContext.cwd, range }, {
    runAgent: runPlanAgent,
    log: (text) => eventSink.current?.onNotice?.(text),
    async runCommand(command, commandCwd) {
      const result = await bashTool.execute({ command: `${command} 2>&1`, timeout: 600_000 }, { cwd: commandCwd, sessionId: "plan", permissionContext: appStore.getState().permissionContext, services: createToolServices() });
      return { ok: result.status === "completed", output: result.content };
    }
  });

  return {
    appStore,
    sessionStore,
    runtimeContext,
    providerRegistry,
    toolRegistry,
    stateRepository: repository,
    resumed,
    settings,
    hooks,
    services,
    systemPrompt,
    skills,
    agents,
    commands,
    plugins,
    mcpClients,
    maxTurns,
    contextTokens: settings.contextTokens,
    eventSink
  };
}

export function createEngineForRuntime(runtime: AppRuntime, events?: AgentEventSink): QueryEngine {
  runtime.eventSink.current = events;
  return new QueryEngine({
    provider: runtime.providerRegistry.get(runtime.appStore.getState().config.providerId),
    toolRegistry: runtime.toolRegistry,
    appStore: runtime.appStore,
    sessionStore: runtime.sessionStore,
    runtimeContext: runtime.runtimeContext,
    services: runtime.services,
    hooks: runtime.hooks,
    systemPrompt: runtime.systemPrompt,
    maxTurns: runtime.maxTurns,
    contextTokens: runtime.contextTokens,
    events
  });
}

export async function shutdownRuntime(runtime: AppRuntime): Promise<void> {
  await runtime.hooks.run("SessionEnd", { session_id: runtime.sessionStore.getState().id, cwd: runtime.runtimeContext.cwd });
  for (const shell of runtime.services.shells.values()) if (shell.exitCode === null) killTree(shell.child);
  for (const client of runtime.mcpClients) client.close();
}
