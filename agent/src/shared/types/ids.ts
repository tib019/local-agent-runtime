export type SessionId = string & { readonly __brand: "SessionId" };

export type AgentId = string & { readonly __brand: "AgentId" };

export function asSessionId(id: string): SessionId {
  return id as SessionId;
}

export function asAgentId(id: string): AgentId {
  return id as AgentId;
}

