import { describe, expect, it, vi } from "vitest";
import { loadConfig } from "../deps";
import { createProviderClient, loadProviderConfig } from "./provider";
import type { CompletionRequest } from "./types";

const req: CompletionRequest = {
  model: "test-model",
  messages: [
    { role: "system", content: "Play chess" },
    { role: "user", content: "Your move" },
  ],
  tools: [{ name: "make_move", description: "Move", parameters: { type: "object" } }],
  reasoning: "low",
};
const reply = {
  choices: [
    {
      message: {
        content: null,
        tool_calls: [
          {
            id: "m1",
            type: "function",
            function: { name: "make_move", arguments: '{"move":"e4"}' },
          },
        ],
      },
    },
  ],
  usage: { total_tokens: 10 },
};

describe("provider configuration", () => {
  it("preserves existing OpenRouter environments", () => {
    expect(loadConfig({ OPENROUTER_API_KEY: "old-key" })).toMatchObject({
      provider: "openrouter",
      apiKey: "old-key",
      baseUrl: "https://openrouter.ai/api/v1",
      maxTokens: undefined,
      configured: true,
    });
  });
  it("requires only the selected provider's credentials", () => {
    expect(
      loadProviderConfig({ LLM_PROVIDER: "anthropic", OPENROUTER_API_KEY: "wrong-key" }),
    ).toMatchObject({ apiKey: undefined, apiKeyEnv: "ANTHROPIC_API_KEY", configured: false });
    expect(loadProviderConfig({ LLM_PROVIDER: "ollama" })).toMatchObject({
      configured: true,
      baseUrl: "http://localhost:11434/v1",
    });
  });
  it("normalizes base URLs and deduplicates explicitly configured models", () => {
    expect(
      loadProviderConfig({
        LLM_PROVIDER: " OLLAMA ",
        OLLAMA_BASE_URL: "http://host:11434/v1///",
        LLM_MODELS: "a, b,a, ",
      }),
    ).toMatchObject({ provider: "ollama", baseUrl: "http://host:11434/v1", models: ["a", "b"] });
  });
  it("rejects unknown providers and missing or invalid custom endpoints", () => {
    expect(() => loadProviderConfig({ LLM_PROVIDER: "typo" })).toThrow("Unknown LLM_PROVIDER");
    expect(() => loadProviderConfig({ LLM_PROVIDER: "compatible" })).toThrow("LLM_BASE_URL");
    expect(() =>
      loadProviderConfig({ LLM_PROVIDER: "compatible", LLM_BASE_URL: "file:///tmp" }),
    ).toThrow("HTTP or HTTPS");
  });
});

describe("OpenAI-compatible provider requests", () => {
  it("sends the configured output budget to OpenRouter", async () => {
    const mock = vi.fn(async (_url: string, _init: RequestInit) => Response.json(reply));
    const config = loadProviderConfig({ OPENROUTER_API_KEY: "secret", LLM_MAX_TOKENS: "12288" });
    await createProviderClient(config, mock as typeof fetch).complete(req);
    expect(JSON.parse(mock.mock.calls[0]![1].body as string)).toHaveProperty("max_tokens", 12288);
  });

  it.each([
    ["ollama", "http://localhost:11434/v1", undefined, "max_tokens"],
    ["openai", "https://api.openai.com/v1", "OPENAI_API_KEY", "max_completion_tokens"],
    ["compatible", "http://custom/v1", "LLM_API_KEY", "max_tokens"],
  ] as const)(
    "routes %s without OpenRouter-only fields",
    async (provider, baseUrl, keyEnv, tokenField) => {
      const mock = vi.fn(async () => Response.json(reply));
      const config = loadProviderConfig({
        LLM_PROVIDER: provider,
        LLM_BASE_URL: baseUrl,
        ...(keyEnv && { [keyEnv]: "secret" }),
      });
      const result = await createProviderClient(config, mock as typeof fetch).complete(req);
      const [url, init] = mock.mock.calls[0] as unknown as [string, RequestInit];
      expect(url).toBe(`${baseUrl}/chat/completions`);
      const body = JSON.parse(init.body as string);
      expect(body).toMatchObject({
        [tokenField]: 4096,
        reasoning_effort: "low",
        model: "test-model",
      });
      expect(body).not.toHaveProperty("usage");
      expect(body).not.toHaveProperty("reasoning");
      expect(init.headers).not.toHaveProperty("HTTP-Referer");
      expect(init.headers).toMatchObject(
        keyEnv ? { Authorization: "Bearer secret" } : { "Content-Type": "application/json" },
      );
      if (!keyEnv) expect(init.headers).not.toHaveProperty("Authorization");
      expect(result.toolCalls[0]).toMatchObject({ name: "make_move", arguments: '{"move":"e4"}' });
    },
  );
  it("fails fast with the selected provider's missing-key message", async () => {
    const mock = vi.fn();
    await expect(
      createProviderClient(loadProviderConfig({ LLM_PROVIDER: "openai" }), mock).complete(req),
    ).rejects.toThrow("OPENAI_API_KEY");
    expect(mock).not.toHaveBeenCalled();
  });
});
