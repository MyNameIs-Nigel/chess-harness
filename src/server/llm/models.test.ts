import { describe, expect, it, vi } from "vitest";
import { createModelCatalog, OFFLINE_MODEL_ID, parseModels } from "./models";

const wire = {
  data: [
    {
      id: "pricey/big",
      name: "Big",
      pricing: { prompt: "0.000003", completion: "0.000015" },
      supported_parameters: ["tools"],
    },
    {
      id: "cheap/small",
      name: "Small",
      pricing: { prompt: "0.0000001", completion: "0.0000004" },
      supported_parameters: ["tools", "reasoning"],
    },
    {
      id: "cheap/small:batch",
      pricing: { prompt: "0.00000005", completion: "0.0000002" },
      supported_parameters: ["tools"],
    },
    {
      id: "no/tools",
      pricing: { prompt: "0", completion: "0" },
      supported_parameters: ["temperature"],
    },
    {
      id: "openrouter/auto",
      pricing: { prompt: "-1", completion: "-1" },
      supported_parameters: ["tools"],
    },
  ],
};

describe("parseModels", () => {
  it("keeps priced chat models with tools, cheapest first, in $/M tokens", () => {
    const models = parseModels(wire);
    expect(models.map((m) => m.id)).toEqual(["cheap/small", "pricey/big"]);
    expect(models[0]).toMatchObject({ promptPrice: 0.1, completionPrice: 0.4, reasoning: true });
  });
});

describe("createModelCatalog", () => {
  it("caches the live list and always offers the offline bot first", async () => {
    const fetch = vi.fn(async () => new Response(JSON.stringify(wire)));
    const catalog = createModelCatalog({
      baseUrl: "https://x.test",
      fetch: fetch as unknown as typeof globalThis.fetch,
    });
    const first = await catalog();
    await catalog();
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(first.live).toBe(true);
    expect(first.models[0]!.id).toBe(OFFLINE_MODEL_ID);
    expect(first.models.map((m) => m.id)).toContain("cheap/small");
  });

  it("falls back to the built-in list when OpenRouter is unreachable", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const fetch = (async () => {
      throw new Error("blocked");
    }) as unknown as typeof globalThis.fetch;
    const res = await createModelCatalog({ baseUrl: "https://x.test", fetch })();
    expect(res.live).toBe(false);
    expect(res.models.length).toBeGreaterThan(3);
    expect(res.recommended.every((id) => res.models.some((m) => m.id === id))).toBe(true);
  });
});

describe("provider model discovery", () => {
  it("loads local Ollama model IDs without an API key or OpenRouter pricing metadata", async () => {
    const mock = vi.fn(async () => Response.json({ data: [{ id: "local-bot:latest" }] }));
    const res = await createModelCatalog({
      provider: "ollama",
      baseUrl: "http://localhost:11434/v1/",
      fetch: mock as typeof fetch,
    })();
    const [url, init] = mock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("http://localhost:11434/v1/models");
    expect(init.headers).not.toHaveProperty("Authorization");
    expect(res.models[1]).toMatchObject({ id: "local-bot:latest", pricingKnown: false });
    expect(res.live).toBe(true);
    expect(res.recommended).toEqual([]);
  });
  it("authenticates Anthropic discovery and follows pagination", async () => {
    const mock = vi
      .fn()
      .mockResolvedValueOnce(
        Response.json({
          data: [{ id: "claude-a", display_name: "Claude A" }],
          has_more: true,
          last_id: "claude-a",
        }),
      )
      .mockResolvedValueOnce(
        Response.json({ data: [{ id: "claude-b", display_name: "Claude B" }], has_more: false }),
      );
    const catalog = createModelCatalog({
      provider: "anthropic",
      baseUrl: "https://api.anthropic.com/v1",
      apiKey: "key",
      fetch: mock,
    });
    const res = await catalog();
    await catalog();
    expect(mock).toHaveBeenCalledTimes(2);
    expect(mock.mock.calls[1]![0]).toBe("https://api.anthropic.com/v1/models?after_id=claude-a");
    expect(mock.mock.calls[0]![1].headers).toMatchObject({ "x-api-key": "key" });
    expect(res.models.slice(1).map((m) => m.name)).toEqual(["Claude A", "Claude B"]);
    expect(res.models[1]!.reasoning).toBe(false);
  });
  it("uses explicitly configured IDs without requiring a model-list endpoint", async () => {
    const mock = vi.fn();
    const res = await createModelCatalog({
      provider: "compatible",
      baseUrl: "http://custom/v1",
      models: ["private-bot"],
      fetch: mock,
    })();
    expect(mock).not.toHaveBeenCalled();
    expect(res.models.map((m) => m.id)).toEqual([OFFLINE_MODEL_ID, "private-bot"]);
    expect(res.recommended).toEqual(["private-bot"]);
  });
  it.each(["ollama", "anthropic", "openai", "compatible"] as const)(
    "never offers OpenRouter IDs when %s discovery fails",
    async (provider) => {
      const mock = vi.fn(async () => new Response("down", { status: 503 }));
      const res = await createModelCatalog({
        provider,
        baseUrl: "https://x.test",
        fetch: mock as typeof fetch,
      })();
      expect(res.models.map((m) => m.id)).toEqual([OFFLINE_MODEL_ID]);
      expect(res.live).toBe(false);
    },
  );
});
