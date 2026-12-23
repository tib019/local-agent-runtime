import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createPermissionContext } from "@/policy/permissions";
import { createToolServices, type ToolInvocationContext } from "@/runtime/tools";
import type { PermissionMode } from "@/shared/types";

export async function tempDir(prefix = "plm-"): Promise<string> {
  return mkdtemp(join(tmpdir(), prefix));
}

export function ctx(cwd: string, mode: PermissionMode = "bypassPermissions", extra: Partial<ToolInvocationContext> = {}): ToolInvocationContext {
  return {
    cwd,
    sessionId: "test",
    permissionContext: createPermissionContext({ mode }),
    services: createToolServices(),
    ...extra
  };
}
