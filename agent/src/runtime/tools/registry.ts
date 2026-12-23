import type { ToolDefinition, ToolExecutionResult, ToolInvocationContext } from "./contracts";
import { evaluateToolPermission } from "@/policy/permissions";
import type { HookEngine } from "@/runtime/hooks";

export interface ToolRegistry {
  get(name: string): ToolDefinition;
  list(): ToolDefinition[];
  add(tools: ToolDefinition[]): void;
  execute(
    name: string,
    input: Record<string, unknown>,
    context: ToolInvocationContext
  ): Promise<ToolExecutionResult>;
}

export interface ToolRegistryOptions {
  hooks?: HookEngine;
}

function blocked(message: string, reason: string): ToolExecutionResult {
  return { status: "blocked", content: message, errorMessage: message, observations: [reason] };
}

/**
 * Ablauf je Aufruf (wie Claude Code):
 * PreToolUse-Hooks → Rechteprüfung (Regeln, Modus) → ggf. Nachfrage → Ausführung → PostToolUse-Hooks
 */
export function createToolRegistry(tools: ToolDefinition[], options: ToolRegistryOptions = {}): ToolRegistry {
  const map = new Map(tools.map((tool) => [tool.name, tool]));

  return {
    get(name: string): ToolDefinition {
      const tool = map.get(name);
      if (!tool) throw new Error(`Unknown tool: ${name}`);
      return tool;
    },
    list(): ToolDefinition[] {
      return [...map.values()];
    },
    add(extra: ToolDefinition[]) {
      for (const tool of extra) map.set(tool.name, tool);
    },
    async execute(name, rawInput, context): Promise<ToolExecutionResult> {
      const tool = map.get(name);
      if (!tool) {
        const known = [...map.keys()].join(", ");
        return { status: "failed", content: `Unbekanntes Tool: ${name}. Verfügbar: ${known}`, errorMessage: `Unknown tool: ${name}` };
      }

      let input = rawInput;
      const basePayload = { session_id: context.sessionId, cwd: context.cwd, tool_name: name };

      // 1 · PreToolUse
      const pre = options.hooks
        ? await options.hooks.run("PreToolUse", { ...basePayload, tool_input: input }, name)
        : undefined;
      if (pre?.block) return blocked(`Durch Hook blockiert: ${pre.reason ?? ""}`.trim(), "hook:PreToolUse");
      if (pre?.updatedInput) input = { ...input, ...pre.updatedInput };

      // 2 · Rechte — Hook-Entscheidung hat Vorrang, ein Guard-"ask" gilt auch im bypass-Modus
      let decision = evaluateToolPermission(tool, context.permissionContext, input, context);
      if (pre?.permissionDecision === "deny") decision = { behavior: "deny", message: pre.reason, reason: "hook" };
      else if (pre?.permissionDecision === "ask") decision = { behavior: "ask", message: pre.reason, reason: "hook" };
      else if (pre?.permissionDecision === "allow" && decision.behavior !== "deny") decision = { behavior: "allow", reason: "hook" };

      if (decision.behavior === "deny") {
        return blocked(decision.message ?? `${name} ist gesperrt.`, decision.reason ?? "permission");
      }
      if (decision.behavior === "ask") {
        const askable = context.services.askPermission && !context.permissionContext.shouldAvoidPermissionPrompts;
        if (!askable) {
          return blocked(`${decision.message ?? `${name} braucht eine Bestätigung`} — kein Nutzer zum Bestätigen erreichbar.`, "permission:ask");
        }
        const approved = await context.services.askPermission!(name, input, decision.message ?? "");
        if (!approved) return blocked(`Nutzer hat ${name} abgelehnt.`, "permission:denied_by_user");
      }

      // 3 · Ausführung
      let result: ToolExecutionResult;
      try {
        result = await tool.execute(input, context);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        result = { status: "failed", content: message, errorMessage: message };
      }

      // 4 · PostToolUse
      if (options.hooks) {
        const post = await options.hooks.run(
          "PostToolUse",
          { ...basePayload, tool_input: input, tool_response: { status: result.status, content: result.content } },
          name
        );
        const notes = [...(post.block && post.reason ? [`Hook-Rückmeldung: ${post.reason}`] : []), ...post.additionalContext];
        if (notes.length) result = { ...result, content: `${result.content}\n\n${notes.join("\n")}` };
      }
      return result;
    }
  };
}
