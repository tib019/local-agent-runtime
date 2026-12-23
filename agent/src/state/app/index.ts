import { createDefaultConfig } from "@/config/defaults";
import { createPermissionContext, normalizeToolName } from "@/policy/permissions";
import type { AppState } from "./types";

function buildPermissionContext(config: AppState["config"]) {
  return createPermissionContext({
    mode: config.permissionMode,
    alwaysAllowRules: config.permissionPresets.alwaysAllowTools.map((toolName) => ({
      source: "policySettings",
      ruleBehavior: "allow",
      ruleValue: { toolName: normalizeToolName(toolName) }
    })),
    alwaysDenyRules: config.permissionPresets.alwaysDenyTools.map((toolName) => ({
      source: "policySettings",
      ruleBehavior: "deny",
      ruleValue: { toolName: normalizeToolName(toolName) }
    })),
    alwaysAskRules: config.permissionPresets.alwaysAskTools.map((toolName) => ({
      source: "policySettings",
      ruleBehavior: "ask",
      ruleValue: { toolName: normalizeToolName(toolName) }
    }))
  });
}

export function createAppState(): AppState {
  const config = createDefaultConfig();

  return {
    bootedAt: new Date().toISOString(),
    config,
    permissionContext: buildPermissionContext(config)
  };
}

export function normalizeAppState(appState: AppState): AppState {
  const defaultConfig = createDefaultConfig();
  const mergedConfig = {
    ...defaultConfig,
    ...appState.config,
    providerSettings: {
      ...defaultConfig.providerSettings,
      ...appState.config.providerSettings,
      openaiCompatible: {
        ...defaultConfig.providerSettings.openaiCompatible,
        ...appState.config.providerSettings?.openaiCompatible
      }
    },
    permissionPresets: {
      ...defaultConfig.permissionPresets,
      ...appState.config.permissionPresets
    }
  };

  return {
    ...appState,
    config: mergedConfig,
    permissionContext: buildPermissionContext(mergedConfig)
  };
}

export type { AppState } from "./types";
