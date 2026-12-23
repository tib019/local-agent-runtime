import type { AppConfig } from "@/config/defaults";
import type { PermissionContext } from "@/shared/types";

export interface AppState {
  bootedAt: string;
  config: AppConfig;
  currentSessionId?: string;
  permissionContext: PermissionContext;
}
