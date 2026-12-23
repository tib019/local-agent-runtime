import type { PermissionContext, PermissionMode } from "@/shared/types";
import { createPermissionContext } from "@/policy/permissions";
import { createToolServices, type ToolInvocationContext, type ToolServices } from "./contracts";

export function createToolInvocationContext(
  cwd: string,
  sessionId: string,
  permissionMode: PermissionMode,
  permissionContext?: PermissionContext,
  services?: ToolServices
): ToolInvocationContext {
  return {
    cwd,
    sessionId,
    permissionContext: permissionContext ?? createPermissionContext({ mode: permissionMode }),
    services: services ?? createToolServices()
  };
}
