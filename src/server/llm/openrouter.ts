import { HttpLlmClient, type HttpOptions } from "./http";
import {
  LlmError,
  type CompletionRequest,
  type CompletionResult,
  type WireToolCall,
} from "./types";

export interface OpenRouterOptions extends HttpOptions {
  provider?: "openrouter" | "openai" | "ollama" | "compatible";
  apiKeyEnv?: string;
}

interface WireResponse {
  choices?: {
    message?: {
      content?: string | null;
      reasoning?: string | null;
      reasoning_content?: string | null;
      tool_calls?: WireToolCall[];
    };
  }[];
  usage?: { total_tokens?: number; cost?: number };
}

/** OpenAI-compatible tool client with provider-specific request options. */
export class OpenAICompatibleClient extends HttpLlmClient {
  constructor(protected readonly opts: OpenRouterOptions) {
    super(opts);
  }

  protected request(req: CompletionRequest) {
    const provider = this.opts.provider ?? "openrouter";
    if (!this.opts.apiKey && provider !== "ollama" && provider !== "compatible")
      throw new LlmError(`${this.opts.apiKeyEnv ?? "OPENROUTER_API_KEY"} is not set on the server`);
    const body = {
      model: req.model,
      messages: req.messages,
      tools: req.tools.map((t) => ({ type: "function", function: t })),
      tool_choice: "auto",
      ...(provider === "openai"
        ? { max_completion_tokens: this.opts.maxTokens ?? 4096 }
        : { max_tokens: this.opts.maxTokens ?? 4096 }),
      ...(provider === "openrouter" && { usage: { include: true } }),
      ...(req.reasoning &&
        (provider === "openrouter"
          ? { reasoning: { effort: req.reasoning } }
          : { reasoning_effort: req.reasoning })),
    };
    return {
      url: `${(this.opts.baseUrl ?? "https://openrouter.ai/api/v1").replace(/\/+$/, "")}/chat/completions`,
      headers: {
        ...(this.opts.apiKey && { Authorization: `Bearer ${this.opts.apiKey}` }),
        ...(provider === "openrouter" && {
          "HTTP-Referer": "https://github.com/mynameis-nigel/chess-harness",
          "X-Title": "LLM Chess Harness",
        }),
      },
      body,
    };
  }

  protected parse(raw: unknown, req: CompletionRequest): CompletionResult {
    const data = raw as WireResponse;
    const message = data.choices?.[0]?.message;
    if (!message) throw new LlmError(`${req.model}: empty response`, true);
    return {
      content: message.content?.trim() || null,
      reasoning: (message.reasoning ?? message.reasoning_content)?.trim() || null,
      toolCalls: (message.tool_calls ?? []).map((c) => ({
        id: c.id,
        name: c.function.name,
        arguments: c.function.arguments ?? "",
      })),
      costUsd: data.usage?.cost ?? 0,
      tokens: data.usage?.total_tokens ?? 0,
    };
  }
}

/** Backwards-compatible default for callers using OpenRouter directly. */
export class OpenRouterClient extends OpenAICompatibleClient {}
