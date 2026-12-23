export const PERMISSION_MODES = [
  "default",
  "plan",
  "acceptEdits",
  "dontAsk",
  "bypassPermissions"
] as const;

export type PermissionMode = (typeof PERMISSION_MODES)[number];

export type PermissionBehavior = "allow" | "deny" | "ask";

export interface PermissionRuleValue {
  toolName: string;
  ruleContent?: string;
}

export interface PermissionRule {
  source:
    | "userSettings"
    | "projectSettings"
    | "localSettings"
    | "flagSettings"
    | "policySettings"
    | "cliArg"
    | "command"
    | "session";
  ruleBehavior: PermissionBehavior;
  ruleValue: PermissionRuleValue;
}

export interface AdditionalWorkingDirectory {
  path: string;
  source: PermissionRule["source"];
}

export interface PermissionContext {
  mode: PermissionMode;
  additionalWorkingDirectories: Map<string, AdditionalWorkingDirectory>;
  alwaysAllowRules: PermissionRule[];
  alwaysDenyRules: PermissionRule[];
  alwaysAskRules: PermissionRule[];
  shouldAvoidPermissionPrompts?: boolean;
}

export interface PermissionDecision {
  behavior: PermissionBehavior;
  message?: string;
  reason?: string;
}

export function createEmptyPermissionContext(): PermissionContext {
  return {
    mode: "default",
    additionalWorkingDirectories: new Map(),
    alwaysAllowRules: [],
    alwaysDenyRules: [],
    alwaysAskRules: []
  };
}

