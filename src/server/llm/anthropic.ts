import { HttpLlmClient, type HttpOptions } from "./http.js";
import { LlmError, type CompletionRequest, type CompletionResult } from "./types.js";

export const anthropicHeaders = (apiKey?: string): Record<string, string> => ({
  ...(apiKey && { "x-api-key": apiKey }),
  "anthropic-version": "2023-06-01",
});

type Block =
  | { type: "text"; text: string }
  | { type: "tool_use"; id: string; name: string; input: unknown }
  | { type: "tool_result"; tool_use_id: string; content: string };

/** Native Messages API adapter. Thinking stays at the provider default. */
export class AnthropicClient extends HttpLlmClient {
  protected request(req: CompletionRequest) {
    if (!this.opts.apiKey) throw new LlmError("ANTHROPIC_API_KEY is not set on the server");
    const system: string[] = [];
    const messages: { role: "user" | "assistant"; content: Block[] }[] = [];
    for (const m of req.messages) {
      if (m.role === "system") {
        system.push(m.content);
        continue;
      }
      const role = m.role === "assistant" ? "assistant" : "user";
      const content: Block[] = [];
      if (m.role === "tool") {
        content.push({ type: "tool_result", tool_use_id: m.tool_call_id, content: m.content });
      } else {
        if (m.content) content.push({ type: "text", text: m.content });
        if (m.role === "assistant") {
          for (const c of m.tool_calls ?? []) {
            content.push({
              type: "tool_use",
              id: c.id,
              name: c.function.name,
              input: JSON.parse(c.function.arguments),
            });
          }
        }
      }
      if (!content.length) continue;
      // All results for parallel tool calls must share the next user message.
      const previous = messages.at(-1);
      if (previous?.role === role) previous.content.push(...content);
      else messages.push({ role, content });
    }
    return {
      url: `${(this.opts.baseUrl ?? "https://api.anthropic.com/v1").replace(/\/+$/, "")}/messages`,
      headers: anthropicHeaders(this.opts.apiKey),
      body: {
        model: req.model,
        system: system.join("\n\n"),
        messages,
        max_tokens: req.maxTokens ?? this.opts.maxTokens ?? 4096,
        tools: req.tools.map((t) => ({
          name: t.name,
          description: t.description,
          input_schema: t.parameters,
        })),
      },
    };
  }

  protected parse(raw: unknown, req: CompletionRequest): CompletionResult {
    const data = raw as {
      content?: Block[];
      usage?: { input_tokens?: number; output_tokens?: number };
    };
    if (!Array.isArray(data.content) || !data.content.length)
      throw new LlmError(`${req.model}: empty response`, true);
    return {
      content:
        data.content
          .filter((b) => b.type === "text")
          .map((b) => b.text)
          .join("\n")
          .trim() || null,
      reasoning: null,
      toolCalls: data.content
        .filter((b) => b.type === "tool_use")
        .map((b) => ({ id: b.id, name: b.name, arguments: JSON.stringify(b.input) })),
      costUsd: 0, // Messages responses report tokens, not billed dollars.
      tokens: (data.usage?.input_tokens ?? 0) + (data.usage?.output_tokens ?? 0),
    };
  }
}
