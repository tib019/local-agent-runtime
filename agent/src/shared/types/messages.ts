import type { AgentId, SessionId } from "./ids";

export type MessageRole = "system" | "user" | "assistant" | "tool";

export type MessageContentPart =
  | {
      type: "text";
      text: string;
    }
  | {
      type: "tool_call";
      toolName: string;
      toolCallId: string;
      input: Record<string, unknown>;
    }
  | {
      type: "tool_result";
      toolName: string;
      toolCallId: string;
      output: string;
      isError?: boolean;
    };

export interface BaseMessage {
  id: string;
  role: MessageRole;
  createdAt: string;
  parts: MessageContentPart[];
  sessionId?: SessionId;
  agentId?: AgentId;
  metadata?: {
    source?:
      | "bootstrap"
      | "system"
      | "user"
      | "assistant"
      | "tool"
      | "summary";
    visibility?: "normal" | "hidden_from_model";
  };
}

export interface SystemMessage extends BaseMessage {
  role: "system";
}

export interface UserMessage extends BaseMessage {
  role: "user";
}

export interface AssistantMessage extends BaseMessage {
  role: "assistant";
}

export interface ToolMessage extends BaseMessage {
  role: "tool";
}

export type RuntimeMessage =
  | SystemMessage
  | UserMessage
  | AssistantMessage
  | ToolMessage;
