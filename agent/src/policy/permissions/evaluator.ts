import type {
  PermissionBehavior,
  PermissionContext,
  PermissionDecision,
  PermissionRule
} from "@/shared/types";
import type { ToolDefinition, ToolInvocationContext } from "@/runtime/tools";
import { ruleMatches } from "./rules";

function findMatchingRule(
  rules: PermissionRule[],
  toolName: string,
  target: string | undefined,
  cwd: string,
  behavior: "allow" | "deny" | "ask"
): PermissionRule | undefined {
  return rules.find((rule) => ruleMatches(rule, toolName, target, cwd, behavior));
}

function decisionFromRule(rule: PermissionRule, toolName: string): PermissionDecision {
  const content = rule.ruleValue.ruleContent ? `(${rule.ruleValue.ruleContent})` : "";
  return {
    behavior: rule.ruleBehavior,
    reason: `rule:${rule.source}`,
    message: `${rule.ruleBehavior} für ${toolName} durch Regel ${rule.ruleValue.toolName}${content} (${rule.source}).`
  };
}

function defaultBehaviorForMode(
  mode: PermissionContext["mode"],
  tool: ToolDefinition
): PermissionBehavior {
  switch (mode) {
    case "bypassPermissions":
      return "allow";
    case "dontAsk":
      return "allow";
    case "acceptEdits":
      return tool.dangerLevel === "high" ? "ask" : "allow";
    case "plan":
      return tool.readOnly ? "allow" : "deny";
    default:
      return tool.dangerLevel === "low" ? "allow" : "ask";
  }
}

/**
 * Reihenfolge wie Claude Code: deny > ask > allow > Modus.
 * bypassPermissions überspringt Regeln, aber nie die Hooks (die laufen vorher in der Registry).
 */
export function evaluateToolPermission(
  tool: ToolDefinition,
  permissionContext: PermissionContext,
  input: Record<string, unknown> = {},
  invocation?: ToolInvocationContext
): PermissionDecision {
  const toolName = tool.name;
  const cwd = invocation?.cwd ?? process.cwd();
  const target = invocation && tool.permissionTarget ? tool.permissionTarget(input, invocation) : undefined;

  if (permissionContext.mode !== "bypassPermissions") {
    const deny = findMatchingRule(permissionContext.alwaysDenyRules, toolName, target, cwd, "deny");
    if (deny) return decisionFromRule(deny, toolName);

    const ask = findMatchingRule(permissionContext.alwaysAskRules, toolName, target, cwd, "ask");
    if (ask) return decisionFromRule(ask, toolName);

    const allow = findMatchingRule(permissionContext.alwaysAllowRules, toolName, target, cwd, "allow");
    if (allow) return decisionFromRule(allow, toolName);
  }

  const behavior = defaultBehaviorForMode(permissionContext.mode, tool);
  const concern = behavior === "allow" && permissionContext.mode !== "bypassPermissions" && invocation ? tool.needsApproval?.(input, invocation) : undefined;
  if (concern) return { behavior: "ask", reason: `tool:${toolName}`, message: concern };
  return {
    behavior,
    reason: `mode:${permissionContext.mode}`,
    message:
      behavior === "deny" && permissionContext.mode === "plan"
        ? `Plan-Modus: ${toolName} ändert etwas und ist gesperrt.`
        : `${behavior} für ${toolName} im Modus ${permissionContext.mode}.`
  };
}
