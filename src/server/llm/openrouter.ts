import { HttpLlmClient, type HttpOptions } from "./http.js";
import {
  LlmError,
  type CompletionRequest,
  type CompletionResult,
  type WireToolCall,
} from "./types.js";

export interface OpenRouterOptions extends HttpOptions {
  provider?: "openrouter" | "openai" | "ollama" | "compatible";
  apiKeyEnv?: string;
  priceLimit?: { prompt: number; completion: number; request: number };
  requireUsage?: boolean;
}

interface WireResponse {
  choices?: {
    finish_reason?: string | null;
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
    const maxTokens =
      req.maxTokens ?? this.opts.maxTokens ?? (provider === "openrouter" ? undefined : 4096);
    const body = {
      model: req.model,
      messages: req.messages,
      ...(req.tools.length && {
        tools: req.tools.map((t) => ({ type: "function", function: t })),
        tool_choice: "auto",
      }),
      ...(maxTokens !== undefined &&
        (provider === "openai" ? { max_completion_tokens: maxTokens } : { max_tokens: maxTokens })),
      ...(provider === "openrouter" && { usage: { include: true } }),
      ...(this.opts.priceLimit && {
        provider: {
          max_price: this.opts.priceLimit,
          require_parameters: true,
          allow_fallbacks: false,
        },
      }),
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
    const choice = data.choices?.[0];
    const message = choice?.message;
    if (!message) throw new LlmError(`${req.model}: empty response`, true);
    if (
      this.opts.requireUsage &&
      (typeof data.usage?.cost !== "number" ||
        !Number.isFinite(data.usage.cost) ||
        data.usage.cost < 0)
    )
      throw new LlmError("OpenRouter omitted valid cost data");
    return {
      ...(choice.finish_reason && { finishReason: choice.finish_reason }),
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
