import type { RuntimeMessage, SessionId } from "@/shared/types";
import type { SessionState } from "./types";

const LEGACY_BOOT_SYSTEM_PROMPT =
  "You are Local Agent. Stay concise and operational.";
const LEGACY_BOOT_USER_PROMPT = "Bring the A3 migration checkpoint online.";
/**
 * Rückfallwert, wenn kein Budget übergeben wird. Der Agent-Loop rechnet das echte Budget aus dem
 * Kontextfenster (core/agent/contextBudget.ts); 160.000 Zeichen hätten Ollamas Fenster weit überschritten.
 */
const DEFAULT_CONTEXT_CHARS = Number(process.env.LOCAL_AGENT_CONTEXT_CHARS ?? 18_000);

export function createSessionState(id: SessionId, cwd: string, projectRoot?: string): SessionState {
  const now = new Date().toISOString();

  return {
    id,
    context: {
      cwd,
      projectRoot,
      startedAt: now,
      lastUpdatedAt: now
    },
    messages: [],
    artifacts: {
      touchedPaths: [],
      generatedArtifacts: []
    }
  };
}

export function updateSessionTimestamp(session: SessionState): SessionState {
  return {
    ...session,
    context: {
      ...session.context,
      lastUpdatedAt: new Date().toISOString()
    }
  };
}

export function appendSessionMessage(
  session: SessionState,
  message: RuntimeMessage
): SessionState {
  return updateSessionTimestamp({
    ...session,
    messages: [...session.messages, message]
  });
}

export function replaceSessionMessages(
  session: SessionState,
  messages: RuntimeMessage[]
): SessionState {
  return updateSessionTimestamp({
    ...session,
    messages
  });
}

function isLegacyBootstrapMessage(message: RuntimeMessage): boolean {
  for (const part of message.parts) {
    if (part.type === "text") {
      if (part.text === LEGACY_BOOT_SYSTEM_PROMPT || part.text === LEGACY_BOOT_USER_PROMPT) {
        return true;
      }

      if (part.text.includes("A3 proves the new agent loop can move through the provider contract.")) {
        return true;
      }
    }

    if (
      part.type === "tool_call" &&
      part.toolName === "search_files" &&
      part.input.query === "export"
    ) {
      return true;
    }

    if (
      part.type === "tool_result" &&
      part.toolName === "search_files" &&
      part.output.includes("export interface AppConfig")
    ) {
      return true;
    }
  }

  return false;
}

/** Höchstlänge der Verlaufszusammenfassung; sie geht als eigene Nachricht mit ins Budget. */
export const DIGEST_MAX_CHARS = 3000;

function clip(text: string, max: number): string {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max)}…` : flat;
}

/**
 * Deterministische Zusammenfassung der weggeschnittenen Nachrichten: Nutzerfragen, Antworten,
 * aufgerufene Werkzeuge und deren Ergebnis – nicht nur die letzten Prompts.
 */
function createHistoryDigest(messages: RuntimeMessage[]): string {
  const lines: string[] = [];
  for (const message of messages) {
    for (const part of message.parts) {
      if (part.type === "text" && part.text.trim()) {
        if (message.role === "user") lines.push(`Nutzer: ${clip(part.text, 200)}`);
        else if (message.role === "assistant") lines.push(`Antwort: ${clip(part.text, 200)}`);
      } else if (part.type === "tool_call") {
        lines.push(`Werkzeug ${part.toolName}(${clip(JSON.stringify(part.input), 80)})`);
      } else if (part.type === "tool_result") {
        lines.push(`→ ${part.isError ? "Fehler" : "ok"}: ${clip(part.output, 120)}`);
      }
    }
  }
  return `[${messages.length} ältere Nachrichten zusammengefasst]\n${lines.join("\n")}`;
}

/** Behält das Ende eines Textes, geschnitten an einer Zeilengrenze. */
function keepTail(text: string, max: number): string {
  if (text.length <= max) return text;
  const tail = text.slice(-max);
  const newline = tail.indexOf("\n");
  return newline >= 0 ? tail.slice(newline + 1) : tail;
}

const KEEP_HEAD = 400;
const KEEP_TAIL = 200;

function shortenOutput(output: string): string {
  if (output.length <= KEEP_HEAD + KEEP_TAIL + 100) return output;
  const dropped = output.length - KEEP_HEAD - KEEP_TAIL;
  return `${output.slice(0, KEEP_HEAD)}\n…[gekürzt: ${dropped} Zeichen ausgelassen, bei Bedarf erneut lesen]…\n${output.slice(-KEEP_TAIL)}`;
}

/**
 * Kürzt Tool-Ergebnisse (älteste zuerst) auf Anfang und Ende, bis der Verlauf ins Budget passt.
 * Erst bleiben die letzten keepRecent Ergebnisse unangetastet; reicht das nicht, nur noch das letzte,
 * notfalls auch das nicht. Jeder Aufruf behält dabei sein Ergebnis.
 */
export function shrinkToolResults(messages: RuntimeMessage[], budgetChars: number, keepRecent = 2): RuntimeMessage[] {
  let total = messages.reduce((n, m) => n + messageChars(m), 0);
  if (total <= budgetChars) return messages;
  const toolIndexes = messages.map((m, i) => (m.role === "tool" ? i : -1)).filter((i) => i >= 0);
  const result = [...messages];
  for (const keep of [...new Set([keepRecent, 1, 0])]) {
    // Skill-Anleitungen zuletzt: ohne sie arbeitet das Modell mitten in der Aufgabe ohne Vorgaben weiter.
    const isSkill = (i: number) => messages[i].parts.some((p) => p.type === "tool_result" && p.toolName === "skill");
    const older = toolIndexes.slice(0, Math.max(0, toolIndexes.length - keep));
    const candidates = [...older.filter((i) => !isSkill(i)), ...(keep === 0 ? older.filter(isSkill) : [])];
    for (const i of candidates) {
      if (total <= budgetChars) return result;
      const before = messageChars(result[i]);
      result[i] = {
        ...result[i],
        parts: result[i].parts.map((part) => (part.type === "tool_result" ? { ...part, output: shortenOutput(part.output) } : part))
      } as RuntimeMessage;
      total -= before - messageChars(result[i]);
    }
  }
  return result;
}

function messageChars(message: RuntimeMessage): number {
  return message.parts.reduce((n, part) => {
    if (part.type === "text") return n + part.text.length;
    if (part.type === "tool_result") return n + part.output.length;
    return n + JSON.stringify(part.input).length + part.toolName.length;
  }, 0);
}

/** Zeichen des Verlaufs, den das Modell sieht. */
export function historyChars(session: SessionState): number {
  return session.messages.filter((m) => m.metadata?.visibility !== "hidden_from_model").reduce((n, m) => n + messageChars(m), 0);
}

export function needsCompaction(session: SessionState, budgetChars = DEFAULT_CONTEXT_CHARS): boolean {
  return session.messages.reduce((n, m) => n + messageChars(m), 0) > budgetChars;
}

/**
 * Kürzt den Verlauf auf das Zeichenbudget. Geschnitten wird nur an einer Nutzer-Nachricht,
 * damit kein Tool-Ergebnis ohne seinen Tool-Aufruf übrig bleibt (sonst lehnt die API ab).
 */
export function compactSessionState(session: SessionState, budgetChars = DEFAULT_CONTEXT_CHARS): SessionState {
  const cleanedMessages = session.messages.filter((message) => !isLegacyBootstrapMessage(message));
  const total = cleanedMessages.reduce((n, m) => n + messageChars(m), 0);

  if (total <= budgetChars) {
    return {
      ...replaceSessionMessages(session, cleanedMessages),
      context: {
        ...session.context,
        lastCompactedAt:
          cleanedMessages.length !== session.messages.length
            ? new Date().toISOString()
            : session.context.lastCompactedAt
      }
    };
  }

  // Die Zusammenfassung geht als eigene Nachricht mit – ihr Platz wird vorab abgezogen.
  const historyBudget = Math.max(0, budgetChars - DIGEST_MAX_CHARS);
  let kept = 0;
  let cut = cleanedMessages.length;
  for (let i = cleanedMessages.length - 1; i >= 0; i -= 1) {
    kept += messageChars(cleanedMessages[i]);
    if (kept > historyBudget) break;
    if (cleanedMessages[i].role === "user") cut = i;
  }
  if (cut === cleanedMessages.length) {
    const lastUser = cleanedMessages.map((m) => m.role).lastIndexOf("user");
    cut = lastUser >= 0 ? lastUser : 0;
  }

  const retainedMessages = shrinkToolResults(cleanedMessages.slice(cut), historyBudget);
  const compactedMessages = cleanedMessages.slice(0, cut);
  if (compactedMessages.length === 0) {
    return { ...replaceSessionMessages(session, retainedMessages), context: { ...session.context, lastCompactedAt: new Date().toISOString() } };
  }
  const previous = session.context.historyDigest ? `${session.context.historyDigest}\n` : "";

  return {
    ...replaceSessionMessages(session, retainedMessages),
    context: {
      ...session.context,
      historyDigest: keepTail(`${previous}${createHistoryDigest(compactedMessages)}`, DIGEST_MAX_CHARS),
      lastCompactedAt: new Date().toISOString()
    }
  };
}

export type { SessionArtifacts, SessionContext, SessionState } from "./types";
