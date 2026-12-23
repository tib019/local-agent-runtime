import type {
  ProviderAdapter,
  ProviderCapabilities,
  ProviderRequest,
  ProviderStreamEvent
} from "@/provider/core/contracts";

function collectPlainText(request: ProviderRequest): string {
  return request.messages
    .flatMap((message) => message.parts)
    .filter((part) => part.type === "text")
    .map((part) => part.text)
    .join("\n")
    .trim();
}

function getLastUserText(request: ProviderRequest): string {
  const userTexts = request.messages
    .filter((message) => message.role === "user")
    .flatMap((message) => message.parts)
    .filter((part) => part.type === "text")
    .map((part) => part.text.trim())
    .filter(Boolean);

  return userTexts.at(-1) ?? "";
}

function collectToolResults(request: ProviderRequest): string[] {
  return request.messages
    .flatMap((message) => message.parts)
    .filter((part) => part.type === "tool_result")
    .map((part) => `[${part.toolName}] ${part.output}`);
}

function deriveSearchQuery(request: ProviderRequest): string {
  const lastUserText = getLastUserText(request).toLowerCase();
  const tokens = lastUserText.match(/[a-zA-Z]{4,}/g) ?? [];
  const preferred = tokens.find((token) => !["list", "current", "state", "search", "project"].includes(token));

  return preferred ?? "provider";
}

export class StubProviderAdapter implements ProviderAdapter {
  id = "stub-local";

  capabilities: ProviderCapabilities = {
    supported: ["supports_streaming", "supports_local_execution"],
    latencyProfile: "low",
    costProfile: "free",
    locality: "local"
  };

  async probe() {
    return {
      ok: true,
      message: "Stub provider is available.",
      details: {
        providerId: this.id,
        locality: this.capabilities.locality
      }
    };
  }

  async *stream(request: ProviderRequest): AsyncIterable<ProviderStreamEvent> {
    const toolResults = collectToolResults(request);

    if (request.allowTools && toolResults.length === 0) {
      yield {
        type: "tool_call",
        toolName: "grep",
        toolCallId: crypto.randomUUID(),
        input: {
          pattern: deriveSearchQuery(request),
          output_mode: "files_with_matches"
        }
      };
      yield {
        type: "completed"
      };
      return;
    }

    const lastUserText = collectPlainText(request) || "Kein Inhalt uebergeben.";
    const response = [
      `Stub provider online for model ${request.model}.`,
      "Minimal agent loop is active.",
      `Last prompt: ${lastUserText}`,
      toolResults.length > 0 ? `Tool results: ${toolResults.join(" | ")}` : "No tool results recorded."
    ].join(" ");

    yield {
      type: "text_delta",
      text: response
    };
    yield {
      type: "completed"
    };
  }
}
