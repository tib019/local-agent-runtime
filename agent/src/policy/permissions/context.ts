import type { PermissionContext, PermissionMode, PermissionRule } from "@/shared/types";
import { createEmptyPermissionContext } from "@/shared/types";

export interface PermissionContextOptions {
  mode: PermissionMode;
  alwaysAllowRules?: PermissionRule[];
  alwaysDenyRules?: PermissionRule[];
  alwaysAskRules?: PermissionRule[];
  shouldAvoidPermissionPrompts?: boolean;
}

export function createPermissionContext(
  options: PermissionContextOptions
): PermissionContext {
  const base = createEmptyPermissionContext();

  return {
    ...base,
    mode: options.mode,
    alwaysAllowRules: options.alwaysAllowRules ?? [],
    alwaysDenyRules: options.alwaysDenyRules ?? [],
    alwaysAskRules: options.alwaysAskRules ?? [],
    shouldAvoidPermissionPrompts: options.shouldAvoidPermissionPrompts
  };
}
