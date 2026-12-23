export interface AppConfig {
  providerId: string;
  model: string;
  /** Denken des Modells; ohne Angabe entscheidet der Server */
  reasoning?: "on" | "off";
  permissionMode: "default" | "plan" | "acceptEdits" | "dontAsk" | "bypassPermissions";
  verbose: boolean;
  providerSettings: {
    openaiCompatible: {
      baseUrl: string;
      apiKeyEnvVar: string;
    };
  };
  permissionPresets: {
    alwaysAllowTools: string[];
    alwaysDenyTools: string[];
    alwaysAskTools: string[];
  };
}

export function createDefaultConfig(): AppConfig {
  return {
    providerId: process.env.LOCAL_AGENT_PROVIDER ?? "stub-local",
    model: process.env.LOCAL_AGENT_MODEL ?? "local-agent-stub",
    permissionMode: "default",
    verbose: false,
    providerSettings: {
      openaiCompatible: {
        baseUrl: process.env.LOCAL_AGENT_BASE_URL ?? "http://localhost:11434/v1",
        apiKeyEnvVar: process.env.LOCAL_AGENT_API_KEY_ENV ?? "LOCAL_AGENT_API_KEY"
      }
    },
    permissionPresets: {
      alwaysAllowTools: [],
      alwaysDenyTools: [],
      alwaysAskTools: []
    }
  };
}
