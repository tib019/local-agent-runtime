import { PERMISSION_MODES, type PermissionMode } from "@/shared/types";

export interface CliArgs {
  prompt?: string;
  help: boolean;
  once: boolean;
  probeProvider: boolean;
  providerId?: string;
  model?: string;
  baseUrl?: string;
  apiKeyEnvVar?: string;
  permissionMode?: PermissionMode;
  /** neue Sitzung statt die letzte dieses Ordners fortzusetzen */
  fresh: boolean;
  /** Plan-Datei, die mit Subagenten abgearbeitet wird */
  plan?: string;
  tasks?: string;
}

export function parseCliArgs(argv: string[]): CliArgs {
  let prompt: string | undefined;
  let help = false;
  let once = false;
  let probeProvider = false;
  let providerId: string | undefined;
  let model: string | undefined;
  let baseUrl: string | undefined;
  let apiKeyEnvVar: string | undefined;
  let permissionMode: PermissionMode | undefined;
  let fresh = false;
  let plan: string | undefined;
  let tasks: string | undefined;

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];

    if (arg === "--help" || arg === "-h") {
      help = true;
      continue;
    }

    if (arg === "--once") {
      once = true;
      continue;
    }

    if (arg === "--plan") {
      plan = argv[index + 1];
      index += 1;
      continue;
    }

    if (arg === "--tasks") {
      tasks = argv[index + 1];
      index += 1;
      continue;
    }

    if (arg === "--new") {
      fresh = true;
      continue;
    }

    if (arg === "--probe-provider") {
      probeProvider = true;
      once = true;
      continue;
    }

    if (arg === "--prompt" || arg === "-p") {
      prompt = argv[index + 1];
      index += 1;
      continue;
    }

    if (arg === "--provider") {
      providerId = argv[index + 1];
      index += 1;
      continue;
    }

    if (arg === "--model") {
      model = argv[index + 1];
      index += 1;
      continue;
    }

    if (arg === "--base-url") {
      baseUrl = argv[index + 1];
      index += 1;
      continue;
    }

    if (arg === "--api-key-env") {
      apiKeyEnvVar = argv[index + 1];
      index += 1;
      continue;
    }

    if (arg === "--permission-mode" || arg === "--mode") {
      const value = argv[index + 1] as PermissionMode;
      if (PERMISSION_MODES.includes(value)) permissionMode = value;
      index += 1;
      continue;
    }

    if (arg === "--dangerously-skip-permissions") {
      permissionMode = "bypassPermissions";
      continue;
    }

    if (!arg.startsWith("-")) {
      prompt = prompt ? `${prompt} ${arg}` : arg;
    }
  }

  if (prompt) {
    once = true;
  }

  return {
    prompt,
    help,
    once,
    probeProvider,
    providerId,
    model,
    baseUrl,
    apiKeyEnvVar,
    permissionMode,
    fresh,
    plan,
    tasks
  };
}

export function formatHelpText(): string {
  return [
    "Local Agent CLI",
    "",
    "Usage:",
    "  local-agent --prompt \"Summarize the repo state\"",
    "  local-agent --once --prompt \"Search for provider adapters\"",
    "  local-agent --provider openai-compatible --model hf.co/unsloth/Qwen3.8-27B-GGUF:UD-Q3_K_XL --base-url http://localhost:11434/v1 --probe-provider",
    "  local-agent",
    "",
    "Optionen:",
    "  --plan <datei> [--tasks T04-T06] Plan mit Subagenten abarbeiten, prüfen und lokal committen",
    "  --new                            neue Sitzung beginnen statt die letzte fortzusetzen",
    "  --permission-mode <default|acceptEdits|plan|dontAsk|bypassPermissions>",
    "  --dangerously-skip-permissions   = bypassPermissions (Hooks und Guard bleiben aktiv)",
    "",
    "REPL-Befehle:",
    "  /help /status /tools /skills /agents /hooks /mcp /plugins /todos /mode <modus> /clear /exit",
    "  /<befehl> [args]   eigene Befehle aus commands/*.md"
  ].join("\n");
}
