import type {
  ProviderAdapter,
  ProviderCapabilities,
  ProviderRequest,
  ProviderStreamEvent
} from "@/provider/core/contracts";
import type { RuntimeMessage } from "@/shared/types";

interface OpenAICompatibleAdapterOptions {
  id?: string;
  baseUrl: string;
  apiKey?: string;
  defaultHeaders?: Record<string, string>;
}

interface OpenAICompatibleToolCall {
  id: string;
  type: "function";
  function: {
    name: string;
    arguments: string;
  };
}

interface OpenAICompatibleMessage {
  role: "system" | "user" | "assistant" | "tool";
  content?: string | null;
  tool_calls?: OpenAICompatibleToolCall[];
  tool_call_id?: string;
}

interface OpenAICompatibleResponse {
  choices?: Array<{
    finish_reason?: string | null;
    message?: {
      content?: string | null;
      tool_calls?: OpenAICompatibleToolCall[];
    };
  }>;
  error?: {
    message?: string;
  };
}

function extractText(message: RuntimeMessage): string {
  return message.parts
    .flatMap((part) => {
      if (part.type === "text") {
        return [part.text];
      }

      if (part.type === "tool_result") {
        return [part.output];
      }

      return [];
    })
    .join("\n")
    .trim();
}

function toOpenAICompatibleMessages(messages: RuntimeMessage[]): OpenAICompatibleMessage[] {
  const normalizedMessages: OpenAICompatibleMessage[] = [];

  for (const message of messages) {
    if (message.role === "assistant") {
      const toolCalls = message.parts
        .filter((part) => part.type === "tool_call")
        .map((part) => ({
          id: part.toolCallId,
          type: "function" as const,
          function: {
            name: part.toolName,
            arguments: JSON.stringify(part.input)
          }
        }));

      if (toolCalls.length > 0) {
        const content = extractText(message);
        normalizedMessages.push({
          role: "assistant",
          content: content || null,
          tool_calls: toolCalls
        });
        continue;
      }
    }

    if (message.role === "tool") {
      const toolResult = message.parts.find((part) => part.type === "tool_result");
      if (toolResult) {
        normalizedMessages.push({
          role: "tool",
          tool_call_id: toolResult.toolCallId,
          content: toolResult.output
        });
        continue;
      }
    }

    normalizedMessages.push({
      role:
        message.role === "system"
          ? "system"
          : message.role === "user"
            ? "user"
            : "assistant",
      content: extractText(message)
    });
  }

  return normalizedMessages;
}

export class OpenAICompatibleAdapter implements ProviderAdapter {
  id: string;

  capabilities: ProviderCapabilities = {
    supported: [
      "supports_streaming",
      "supports_tools",
      "supports_json_mode",
      "supports_structured_output"
    ],
    latencyProfile: "medium",
    costProfile: "cheap",
    locality: "hybrid"
  };

  private readonly baseUrl: string;
  private readonly apiKey?: string;
  private readonly defaultHeaders: Record<string, string>;

  constructor(options: OpenAICompatibleAdapterOptions) {
    this.id = options.id ?? "openai-compatible";
    this.baseUrl = options.baseUrl.replace(/\/$/, "");
    this.apiKey = options.apiKey;
    this.defaultHeaders = options.defaultHeaders ?? {};
  }

  async probe() {
    try {
      const response = await fetch(`${this.baseUrl}/models`, {
        method: "GET",
        headers: {
          ...(this.apiKey ? { authorization: `Bearer ${this.apiKey}` } : {}),
          ...this.defaultHeaders
        }
      });

      if (!response.ok) {
        return {
          ok: false,
          message: `Provider probe failed with status ${response.status}.`,
          details: {
            baseUrl: this.baseUrl
          }
        };
      }

      const data = (await response.json()) as { data?: Array<{ id?: string }> };

      return {
        ok: true,
        message: "OpenAI-compatible provider is reachable.",
        details: {
          baseUrl: this.baseUrl,
          models: data.data?.map((model) => model.id).filter(Boolean) ?? []
        }
      };
    } catch (error) {
      return {
        ok: false,
        message: error instanceof Error ? error.message : "Provider probe failed.",
        details: {
          baseUrl: this.baseUrl
        }
      };
    }
  }

  private buildBody(request: ProviderRequest, stream: boolean) {
    const messages = toOpenAICompatibleMessages(request.messages);
    if (request.systemPrompt) messages.unshift({ role: "system", content: request.systemPrompt });
    const tools =
      request.allowTools && request.tools && request.tools.length > 0
        ? request.tools.map((tool) => ({
            type: "function",
            function: {
              name: tool.name,
              description: tool.description,
              parameters: tool.inputSchema ?? { type: "object", properties: {} }
            }
          }))
        : undefined;
    return JSON.stringify({
      model: request.model,
      stream,
      messages,
      tools,
      tool_choice: tools ? "auto" : undefined,
      max_tokens: request.maxOutputTokens,
      stream_options: stream ? { include_usage: true } : undefined,
      reasoning_effort: request.reasoning === "off" ? "none" : undefined
    });
  }

  private headers() {
    return {
      "content-type": "application/json",
      ...(this.apiKey ? { authorization: `Bearer ${this.apiKey}` } : {}),
      ...this.defaultHeaders
    };
  }

  /** SSE-Streaming (ADR-008). LOCAL_AGENT_STREAM=0 schaltet auf eine einzelne Antwort zurück. */
  async *stream(request: ProviderRequest): AsyncIterable<ProviderStreamEvent> {
    if (process.env.LOCAL_AGENT_STREAM === "0") {
      yield* this.complete(request);
      return;
    }
    try {
      const response = await longFetch(`${this.baseUrl}/chat/completions`, {
        method: "POST",
        headers: this.headers(),
        body: this.buildBody(request, true)
      });
      if (!response.ok || !response.body) {
        const text = await response.text();
        let message = `Provider request failed with status ${response.status}.`;
        try { message = (JSON.parse(text) as OpenAICompatibleResponse).error?.message ?? message; } catch { /* Rohtext */ }
        if (isCutToolCall(message)) { yield { type: "completed", finishReason: "length" }; return; }
        yield { type: "error", message };
        return;
      }

      const calls = new Map<number, { id: string; name: string; args: string }>();
      const decoder = new TextDecoder();
      let buffer = "";
      let finishReason: string | undefined;
      let promptTokens: number | undefined;
      for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
        buffer += decoder.decode(chunk, { stream: true });
        let newline: number;
        while ((newline = buffer.indexOf("\n")) >= 0) {
          const line = buffer.slice(0, newline).trim();
          buffer = buffer.slice(newline + 1);
          if (!line.startsWith("data:")) continue;
          const data = line.slice(5).trim();
          if (data === "[DONE]") continue;
          let parsed: {
            choices?: Array<{ finish_reason?: string | null; delta?: {
              content?: string | null;
              reasoning?: string | null;
              reasoning_content?: string | null;
              tool_calls?: Array<{ index?: number; id?: string; function?: { name?: string; arguments?: string } }>;
            } }>;
            error?: { message?: string };
            usage?: { prompt_tokens?: number } | null;
          };
          try { parsed = JSON.parse(data); } catch { continue; }
          promptTokens = parsed.usage?.prompt_tokens ?? promptTokens;
          if (parsed.error && isCutToolCall(parsed.error.message)) { yield { type: "completed", finishReason: "length", promptTokens }; return; }
          if (parsed.error) { yield { type: "error", message: parsed.error.message ?? "Stream-Fehler" }; return; }
          finishReason = parsed.choices?.[0]?.finish_reason ?? finishReason;
          const delta = parsed.choices?.[0]?.delta;
          if (!delta) continue;
          const reasoning = delta.reasoning ?? delta.reasoning_content;
          if (reasoning) yield { type: "reasoning_delta", text: reasoning };
          if (delta.content) yield { type: "text_delta", text: delta.content };
          for (const tc of delta.tool_calls ?? []) {
            const index = tc.index ?? calls.size;
            const current = calls.get(index) ?? { id: "", name: "", args: "" };
            if (tc.id) current.id = tc.id;
            if (tc.function?.name) current.name += tc.function.name;
            if (tc.function?.arguments) current.args += tc.function.arguments;
            calls.set(index, current);
          }
        }
      }

      for (const call of [...calls.entries()].sort((a, b) => a[0] - b[0]).map(([, c]) => c)) {
        if (finishReason === "length" && !isCompleteJson(call.args)) continue;
        yield {
          type: "tool_call",
          toolName: call.name,
          toolCallId: call.id || `call_${crypto.randomUUID().slice(0, 8)}`,
          input: parseArguments(call.args)
        };
      }
      yield { type: "completed", finishReason, promptTokens };
    } catch (error) {
      yield { type: "error", message: error instanceof Error ? error.message : "OpenAI-compatible adapter failed." };
    }
  }

  private async *complete(request: ProviderRequest): AsyncIterable<ProviderStreamEvent> {
    try {
      const response = await longFetch(`${this.baseUrl}/chat/completions`, {
        method: "POST",
        headers: this.headers(),
        body: this.buildBody(request, false)
      });
      const data = (await response.json()) as OpenAICompatibleResponse;
      if (!response.ok) {
        yield { type: "error", message: data.error?.message ?? `Provider request failed with status ${response.status}.` };
        return;
      }
      const finishReason = data.choices?.[0]?.finish_reason ?? undefined;
      const message = data.choices?.[0]?.message;
      if (!message) {
        yield { type: "error", message: "Provider returned no message payload." };
        return;
      }
      if (message.content) yield { type: "text_delta", text: message.content };
      for (const toolCall of message.tool_calls ?? []) {
        if (finishReason === "length" && !isCompleteJson(toolCall.function.arguments)) continue;
        yield {
          type: "tool_call",
          toolName: toolCall.function.name,
          toolCallId: toolCall.id,
          input: parseArguments(toolCall.function.arguments)
        };
      }
      yield { type: "completed", finishReason };
    } catch (error) {
      yield { type: "error", message: error instanceof Error ? error.message : "OpenAI-compatible adapter failed." };
    }
  }
}

/** Obergrenze je Anfrage, falls der Server wirklich hängt. */
const MAX_REQUEST_MS = 45 * 60_000;

/**
 * Bun bricht sonst nach 5 Minuten ohne Daten ab. Ollama schickt während eines langen Tool-Aufrufs
 * aber nichts; ein lokales Modell braucht für eine größere Datei leicht länger.
 */
function longFetch(url: string, init: RequestInit): Promise<Response> {
  return fetch(url, { ...init, signal: AbortSignal.timeout(MAX_REQUEST_MS), timeout: false } as RequestInit);
}

/** Ollama meldet einen am Fensterende abgeschnittenen Tool-Aufruf als Serverfehler statt als "length". */
function isCutToolCall(message: string | undefined): boolean {
  return /invalid tool call arguments/i.test(message ?? "");
}

/** Am Token-Limit abgeschnittene Argumente dürfen nicht ausgeführt werden (halbe Dateien). */
function isCompleteJson(raw: string | undefined): boolean {
  try { JSON.parse(raw ?? ""); return true; } catch { return false; }
}

function parseArguments(raw: string | undefined): Record<string, unknown> {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : { value: parsed };
  } catch {
    return { raw };
  }
}
