import { resolve } from "node:path";
import type { RuntimeContext } from "./types";

export function createRuntimeContext(cwd: string, projectRoot?: string): RuntimeContext {
  return {
    cwd: resolve(cwd),
    projectRoot: projectRoot ? resolve(projectRoot) : undefined,
    isGitRepository: false
  };
}

export type { RuntimeContext } from "./types";

