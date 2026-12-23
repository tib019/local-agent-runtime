import { expect, test } from "bun:test";
import { OpenAICompatibleAdapter } from "@/provider/adapters";
import type { ProviderStreamEvent } from "@/provider/core/contracts";

test("SSE: Text, Reasoning und zerstückelte Tool-Call-Argumente werden zusammengesetzt", async () => {
  let body: Record<string, unknown> = {};
  const chunks = [
    { choices: [{ delta: { reasoning: "überlege" } }] },
    { choices: [{ delta: { content: "Ich " } }] },
    { choices: [{ delta: { content: "schaue." } }] },
    { choices: [{ delta: { tool_calls: [{ index: 0, id: "call_1", function: { name: "bash", arguments: "{\"comm" } }] } }] },
    { choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: "and\":\"ls\"}" } }] } }] }
  ];
  const server = Bun.serve({
    port: 0,
    async fetch(req) {
      body = await req.json();
      const text = chunks.map((c) => `data: ${JSON.stringify(c)}\n\n`).join("") + "data: [DONE]\n\n";
      return new Response(text, { headers: { "content-type": "text/event-stream" } });
    }
  });
  const adapter = new OpenAICompatibleAdapter({ baseUrl: `http://localhost:${server.port}/v1` });
  const events: ProviderStreamEvent[] = [];
  for await (const e of adapter.stream({ model: "m", messages: [], systemPrompt: "SYS", allowTools: true, tools: [{ name: "bash", description: "d" }] })) events.push(e);
  server.stop();

  expect(body.stream).toBe(true);
  expect((body.messages as Array<{ role: string; content: string }>)[0]).toEqual({ role: "system", content: "SYS" });
  expect(events.filter((e) => e.type === "text_delta").map((e) => (e as { text: string }).text).join("")).toBe("Ich schaue.");
  expect(events.some((e) => e.type === "reasoning_delta")).toBe(true);
  const call = events.find((e) => e.type === "tool_call") as { input: Record<string, unknown>; toolCallId: string };
  expect(call.input).toEqual({ command: "ls" });
  expect(call.toolCallId).toBe("call_1");
});
