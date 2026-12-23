import type {
  AssistantMessage,
  MessageContentPart,
  RuntimeMessage,
  SessionId,
  SystemMessage,
  ToolMessage,
  UserMessage
} from "@/shared/types";

function createBaseMessage(
  role: RuntimeMessage["role"],
  sessionId: SessionId,
  parts: MessageContentPart[],
  metadata?: RuntimeMessage["metadata"]
): RuntimeMessage {
  return {
    id: crypto.randomUUID(),
    role,
    createdAt: new Date().toISOString(),
    sessionId,
    parts,
    metadata
  };
}

export function createSystemTextMessage(
  sessionId: SessionId,
  text: string,
  metadata?: RuntimeMessage["metadata"]
): SystemMessage {
  return createBaseMessage("system", sessionId, [
    { type: "text", text }
  ], metadata) as SystemMessage;
}

export function createUserTextMessage(
  sessionId: SessionId,
  text: string,
  metadata?: RuntimeMessage["metadata"]
): UserMessage {
  return createBaseMessage("user", sessionId, [{ type: "text", text }], metadata) as UserMessage;
}

export function createAssistantTextMessage(
  sessionId: SessionId,
  text: string,
  metadata?: RuntimeMessage["metadata"]
): AssistantMessage {
  return createBaseMessage("assistant", sessionId, [{ type: "text", text }], metadata) as AssistantMessage;
}

export function createToolCallMessage(
  sessionId: SessionId,
  toolName: string,
  toolCallId: string,
  input: Record<string, unknown>,
  metadata?: RuntimeMessage["metadata"]
): AssistantMessage {
  return createBaseMessage("assistant", sessionId, [
    {
      type: "tool_call",
      toolName,
      toolCallId,
      input
    }
  ], metadata) as AssistantMessage;
}

export function createToolResultMessage(
  sessionId: SessionId,
  toolName: string,
  toolCallId: string,
  output: string,
  isError = false,
  metadata?: RuntimeMessage["metadata"]
): ToolMessage {
  return createBaseMessage("tool", sessionId, [
    {
      type: "tool_result",
      toolName,
      toolCallId,
      output,
      isError
    }
  ], metadata) as ToolMessage;
}

/** Eine Assistenten-Nachricht mit Text und beliebig vielen Tool-Aufrufen (ein Modell-Durchlauf). */
export function createAssistantTurnMessage(
  sessionId: SessionId,
  text: string,
  toolCalls: Array<{ toolName: string; toolCallId: string; input: Record<string, unknown> }>,
  metadata?: RuntimeMessage["metadata"]
): AssistantMessage {
  const parts: MessageContentPart[] = [];
  if (text) parts.push({ type: "text", text });
  for (const call of toolCalls) parts.push({ type: "tool_call", ...call });
  return createBaseMessage("assistant", sessionId, parts, metadata) as AssistantMessage;
}
