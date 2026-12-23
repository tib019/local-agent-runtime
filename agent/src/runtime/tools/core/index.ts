import type { ToolDefinition } from "@/runtime/tools/contracts";
import { askUserTool, runPlanTool, skillTool, taskTool, todoWriteTool } from "./agentTools";
import { bashOutputTool, bashTool, killShellTool } from "./bashTool";
import { exportDocumentTool } from "./documentTool";
import { githubTool } from "./githubTool";
import { editTool, multiEditTool, notebookEditTool, readTool, writeTool } from "./fileTools";
import { globTool, grepTool, lsTool } from "./searchTools";
import { webFetchTool, webSearchTool } from "./webTools";

export * from "./agentTools";
export * from "./bashTool";
export * from "./documentTool";
export * from "./fileTools";
export * from "./githubTool";
export * from "./searchTools";
export * from "./webTools";
export { globToRegExp, resolvePath } from "./util";

/** Das komplette Built-in-Set nach Vorbild von Claude Code (ADR-001). */
export function createCoreTools(options: { includeTask?: boolean } = {}): ToolDefinition[] {
  const tools: ToolDefinition[] = [
    bashTool, bashOutputTool, killShellTool,
    readTool, writeTool, editTool, multiEditTool, notebookEditTool, exportDocumentTool,
    globTool, grepTool, lsTool,
    webFetchTool, webSearchTool, githubTool,
    todoWriteTool, askUserTool, skillTool
  ];
  if (options.includeTask !== false) tools.push(taskTool, runPlanTool);
  return tools;
}
