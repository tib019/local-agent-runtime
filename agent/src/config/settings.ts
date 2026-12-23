import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import type { HooksConfig } from "@/runtime/hooks";
import type { McpServerConfig } from "@/runtime/mcp";
import type { PermissionMode } from "@/shared/types";

/**
 * Settings im Format von Claude Code, gelesen aus (später überschreibt früher, Listen werden zusammengeführt):
 *   ~/.local-agent/settings.json  →  <projekt>/.local-agent/settings.json  →  <projekt>/.local-agent/settings.local.json
 */
export interface AgentSettings {
  model?: string;
  /** stub-local | openai-compatible */
  provider?: string;
  /** Base-URL der OpenAI-kompatiblen API */
  baseUrl?: string;
  /** Denken des Modells: "off" ist bei lokalen Modellen deutlich schneller (REPL: /think on|off) */
  reasoning?: "on" | "off";
  permissions?: { allow?: string[]; deny?: string[]; ask?: string[]; defaultMode?: PermissionMode };
  hooks?: HooksConfig;
  mcpServers?: Record<string, McpServerConfig>;
  env?: Record<string, string>;
  enabledPlugins?: Record<string, boolean>;
  /** Weitere Plugin-Ordner im Claude-Code-Format: ein Plugin selbst oder ein Ordner voller Plugins (~ erlaubt) */
  pluginDirs?: string[];
  /** Plugins aus pluginDirs, deren Hooks und MCP-Server starten dürfen; sonst nur Skills, Agenten und Befehle */
  trustedPlugins?: string[];
  /** Einzelne Skill-Ordner oder Ordner voller Skills, unabhängig von Plugins (~ erlaubt) */
  skillDirs?: string[];
  /** Skills, die immer im System-Prompt stehen (Skill- oder Plugin-Name); die übrigen findet die Suche */
  pinnedSkills?: string[];
  /** eingebauter Schutz vor unumkehrbaren Befehlen (ADR-006), Standard an */
  guard?: { enabled?: boolean };
  /** Skills/Agents/Commands aus ~/.claude und <projekt>/.claude mitlesen, Standard an */
  includeClaudeDirs?: boolean;
  searxngUrl?: string;
  maxTurns?: number;
  /** Kontextfenster des Modells in Tokens, muss zu PARAMETER num_ctx in der Modelfile passen (Standard 8192) */
  contextTokens?: number;
  /** Zusatz zum System-Prompt */
  appendSystemPrompt?: string;
}

export function settingsFiles(cwd: string): string[] {
  return [
    join(homedir(), ".local-agent", "settings.json"),
    join(cwd, ".local-agent", "settings.json"),
    join(cwd, ".local-agent", "settings.local.json")
  ];
}

async function readJson<T>(path: string): Promise<T | undefined> {
  try {
    return JSON.parse(await readFile(path, "utf8")) as T;
  } catch {
    return undefined;
  }
}

export function mergeSettings(base: AgentSettings, next: AgentSettings): AgentSettings {
  const hooks: HooksConfig = { ...(base.hooks ?? {}) };
  for (const [event, matchers] of Object.entries(next.hooks ?? {})) {
    const key = event as keyof HooksConfig;
    hooks[key] = [...(hooks[key] ?? []), ...(matchers ?? [])];
  }
  return {
    ...base,
    ...next,
    permissions: {
      allow: [...(base.permissions?.allow ?? []), ...(next.permissions?.allow ?? [])],
      deny: [...(base.permissions?.deny ?? []), ...(next.permissions?.deny ?? [])],
      ask: [...(base.permissions?.ask ?? []), ...(next.permissions?.ask ?? [])],
      defaultMode: next.permissions?.defaultMode ?? base.permissions?.defaultMode
    },
    hooks,
    mcpServers: { ...(base.mcpServers ?? {}), ...(next.mcpServers ?? {}) },
    env: { ...(base.env ?? {}), ...(next.env ?? {}) },
    enabledPlugins: { ...(base.enabledPlugins ?? {}), ...(next.enabledPlugins ?? {}) },
    guard: { ...(base.guard ?? {}), ...(next.guard ?? {}) }
  };
}

export async function loadSettings(cwd: string): Promise<AgentSettings> {
  let merged: AgentSettings = {};
  for (const file of settingsFiles(cwd)) {
    const data = await readJson<AgentSettings>(file);
    if (data) merged = mergeSettings(merged, data);
  }
  // .mcp.json im Projekt (Claude-Code-Konvention)
  const projectMcp = await readJson<{ mcpServers?: Record<string, McpServerConfig> }>(join(cwd, ".mcp.json"));
  if (projectMcp?.mcpServers) merged = mergeSettings(merged, { mcpServers: projectMcp.mcpServers });
  return merged;
}
