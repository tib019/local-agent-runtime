import type { RuntimeMessage, SessionId } from "@/shared/types";

export interface SessionArtifacts {
  touchedPaths: string[];
  generatedArtifacts: string[];
}

export interface SessionContext {
  cwd: string;
  projectRoot?: string;
  startedAt: string;
  lastUpdatedAt: string;
  historyDigest?: string;
  lastCompactedAt?: string;
}

export interface SessionState {
  id: SessionId;
  context: SessionContext;
  messages: RuntimeMessage[];
  artifacts: SessionArtifacts;
}
