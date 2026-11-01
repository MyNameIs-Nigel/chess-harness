import { describe, expect, it, vi } from "vitest";
import { AnthropicClient } from "./anthropic";
import { createProviderClient, loadProviderConfig } from "./provider";
import type { CompletionRequest } from "./types";

const req: CompletionRequest = {
  model: "claude-test",
  messages: [
    { role: "system", content: "Play chess" },
    { role: "user", content: "Your move" },
    {
      role: "assistant",
      content: "Saving notes",
      tool_calls: [
        {
          id: "a",
          type: "function",
          function: { name: "write_notes", arguments: '{"notes":"attack"}' },
        },
        { id: "b", type: "function", function: { name: "make_move", arguments: '{"move":"bad"}' } },
      ],
    },
    { role: "tool", tool_call_id: "a", content: "Saved" },
    { role: "tool", tool_call_id: "b", content: "Illegal move" },
  ],
  tools: [{ name: "make_move", description: "Move", parameters: { type: "object" } }],
  reasoning: "low",
};
const reply = () =>
  Response.json({
    content: [
      { type: "text", text: "Check!" },
      { type: "tool_use", id: "c", name: "make_move", input: { move: "e4" } },
    ],
    usage: { input_tokens: 40, output_tokens: 12 },
  });

describe("Anthropic Messages adapter", () => {
  it("translates system, tools and parallel tool results and normalizes responses", async () => {
    const mock = vi.fn(async () => reply());
    const config = loadProviderConfig({ LLM_PROVIDER: "anthropic", ANTHROPIC_API_KEY: "test" });
    const result = await createProviderClient(config, mock as typeof fetch).complete(req);
    const [url, init] = mock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://api.anthropic.com/v1/messages");
    expect(init.headers).toMatchObject({ "x-api-key": "test", "anthropic-version": "2023-06-01" });
    const body = JSON.parse(init.body as string);
    expect(body).toMatchObject({
      system: "Play chess",
      max_tokens: 4096,
      tools: [{ name: "make_move", input_schema: { type: "object" } }],
    });
    expect(body.messages).toEqual([
      { role: "user", content: [{ type: "text", text: "Your move" }] },
      {
        role: "assistant",
        content: [
          { type: "text", text: "Saving notes" },
          { type: "tool_use", id: "a", name: "write_notes", input: { notes: "attack" } },
          { type: "tool_use", id: "b", name: "make_move", input: { move: "bad" } },
        ],
      },
      {
        role: "user",
        content: [
          { type: "tool_result", tool_use_id: "a", content: "Saved" },
          { type: "tool_result", tool_use_id: "b", content: "Illegal move" },
        ],
      },
    ]);
    expect(body).not.toHaveProperty("reasoning");
    expect(result).toEqual({
      content: "Check!",
      reasoning: null,
      toolCalls: [{ id: "c", name: "make_move", arguments: '{"move":"e4"}' }],
      tokens: 52,
      costUsd: 0,
    });
  });
  it("retries transient failures and reports authentication errors", async () => {
    const mock = vi
      .fn()
      .mockResolvedValueOnce(Response.json({ error: { message: "overloaded" } }, { status: 529 }))
      .mockResolvedValueOnce(reply());
    await new AnthropicClient({ apiKey: "test", fetch: mock, retryDelaysMs: [1] }).complete(req);
    expect(mock).toHaveBeenCalledTimes(2);
    const denied = vi.fn(async () =>
      Response.json({ error: { message: "invalid key" } }, { status: 401 }),
    );
    await expect(
      new AnthropicClient({ apiKey: "test", fetch: denied }).complete(req),
    ).rejects.toThrow("invalid key");
    expect(denied).toHaveBeenCalledTimes(1);
  });
  it("fails before fetching without a key or when canceled", async () => {
    const mock = vi.fn();
    await expect(
      new AnthropicClient({ apiKey: undefined, fetch: mock }).complete(req),
    ).rejects.toThrow("ANTHROPIC_API_KEY");
    await expect(
      new AnthropicClient({ apiKey: "test", fetch: mock }).complete({
        ...req,
        signal: AbortSignal.abort(new Error("canceled")),
      }),
    ).rejects.toThrow("canceled");
    expect(mock).not.toHaveBeenCalled();
  });
});
