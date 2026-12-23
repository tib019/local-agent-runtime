import type { ProviderRequest } from "@/provider/core/contracts";
import { createSystemTextMessage } from "@/shared/messages";
import type { RuntimeMessage } from "@/shared/types";
import { outputReserveTokens } from "./contextBudget";
import type { AgentExecutionContext, AgentTurnInput } from "./types";

function filterModelVisibleMessages(messages: RuntimeMessage[]): RuntimeMessage[] {
  return messages.filter((message) => message.metadata?.visibility !== "hidden_from_model");
}

export function buildProviderRequest(
  context: AgentExecutionContext,
  input: AgentTurnInput
): ProviderRequest {
  const session = context.sessionStore.getState();
  const messages = filterModelVisibleMessages(session.messages);

  const withDigest = session.context.historyDigest
    ? [
        createSystemTextMessage(session.id, `Zusammenfassung des früheren Verlaufs: ${session.context.historyDigest}`, {
          source: "summary",
          visibility: "normal"
        }),
        ...messages
      ]
    : messages;

  return {
    model: context.model ?? context.appStore.getState().config.model,
    messages: withDigest,
    systemPrompt: [context.systemPrompt, input.systemPrompt].filter(Boolean).join("\n\n") || undefined,
    allowTools: true,
    reasoning: context.reasoning ?? context.appStore.getState().config.reasoning,
    maxOutputTokens: outputReserveTokens(context.contextTokens),
    tools: context.toolRegistry.list().map((tool) => ({
      name: tool.name,
      description: tool.description,
      inputSchema: tool.inputSchema
    }))
  };
}
