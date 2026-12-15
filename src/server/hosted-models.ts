import { z } from "zod";
import { FREE_MODEL_ID, type ModelInfo } from "../shared/types.js";
import { createModelCatalog, OFFLINE_MODEL_ID } from "./llm/models.js";
import { OpenAICompatibleClient, OpenRouterClient } from "./llm/openrouter.js";

const openRouterUrl = "https://openrouter.ai/api/v1";
/** Highest OpenRouter price, per million tokens, a premium model may cost. */
const caps = { prompt: 1, completion: 5, request: 0 };
/** Cheap models that played well in live tests. Override with OPENROUTER_PAID_MODELS. */
export const DEFAULT_PREMIUM_MODELS = [
  "anthropic/claude-haiku-5.5",
  "openai/gpt-6-luna",
  "deepseek/deepseek-v4.1-flash",
];
const routerSchema = z.object({
  id: z
    .string()
    .regex(/^[a-z0-9-]+$/)
    .refine((id) => id !== "openrouter" && id !== "local"),
  url: z.url().refine((url) => new URL(url).protocol === "https:"),
  keyEnv: z.string().regex(/^CHESS_ROUTER_[A-Z0-9_]+_KEY$/),
  models: z.array(
    z.object({
      id: z.string().min(1).max(150),
      promptPrice: z.number().min(0).max(100),
      completionPrice: z.number().min(0).max(100),
    }),
  ),
});

const freeModel: ModelInfo = {
  id: FREE_MODEL_ID,
  name: "Free model",
  promptPrice: 0,
  completionPrice: 0,
  reasoning: false,
};
const offlineModel: ModelInfo = {
  id: OFFLINE_MODEL_ID,
  name: "Random mover (offline)",
  promptPrice: 0,
  completionPrice: 0,
  reasoning: false,
};

export function hostedModels(env: NodeJS.ProcessEnv) {
  const openRouterKey = env.OPENROUTER_API_KEY;
  // Long enough for a reasoning model to think through a large output budget.
  const timeoutMs =
    z.coerce
      .number()
      .min(10)
      .max(600)
      .parse(env.LLM_TIMEOUT_SECONDS ?? 180) * 1000;
  const cached = createModelCatalog({ baseUrl: openRouterUrl, apiKey: openRouterKey });
  const premiumIds = env.OPENROUTER_PAID_MODELS?.trim()
    ? env.OPENROUTER_PAID_MODELS.split(",")
        .map((id) => id.trim())
        .filter((id) => id && id !== FREE_MODEL_ID)
    : DEFAULT_PREMIUM_MODELS;
  let lastKnown = new Map<string, ModelInfo>();
  const additional = new Map<
    string,
    { model: ModelInfo; upstream: string; client: OpenAICompatibleClient; provider: string }
  >();
  for (const router of z.array(routerSchema).parse(JSON.parse(env.CHESS_ROUTERS ?? "[]"))) {
    const apiKey = env[router.keyEnv];
    if (!apiKey) continue;
    const client = new OpenAICompatibleClient({
      provider: "compatible",
      baseUrl: router.url,
      apiKey,
      retryDelaysMs: [],
      timeoutMs,
    });
    for (const entry of router.models) {
      const id = `${router.id}:${entry.id}`;
      if (additional.has(id)) throw new Error("Duplicate hosted model ID");
      additional.set(id, {
        model: { ...entry, id, name: `${entry.id} · ${router.id}`, reasoning: false },
        upstream: entry.id,
        client,
        provider: router.id,
      });
    }
  }
  const freeClient = new OpenRouterClient({
    baseUrl: openRouterUrl,
    apiKey: openRouterKey,
    // openrouter/free picks another free model on a retry, so one quick retry
    // usually gets past a rate-limited upstream.
    retryDelaysMs: [750],
    timeoutMs,
    priceLimit: { prompt: 0, completion: 0, request: 0 },
    requireUsage: true,
  });
  const paidClient = new OpenRouterClient({
    baseUrl: openRouterUrl,
    apiKey: openRouterKey,
    retryDelaysMs: [],
    timeoutMs,
    priceLimit: caps,
    requireUsage: true,
  });
  const free = (m: ModelInfo) => m.promptPrice === 0 && m.completionPrice === 0;
  const extra = () => [...additional.values()].map((entry) => entry.model);

  return {
    configured: Boolean(openRouterKey || additional.size),
    free,
    async catalog(): Promise<{ models: ModelInfo[]; live: boolean }> {
      if (!openRouterKey) return { models: [offlineModel, ...extra()], live: true };
      if (!premiumIds.length) return { models: [freeModel, ...extra()], live: true };
      const result = await cached();
      if (result.live) lastKnown = new Map(result.models.map((m) => [m.id, m]));
      const premium = premiumIds.flatMap((id): ModelInfo[] => {
        const known = lastKnown.get(id);
        // Without a live price, list the model at the ceiling price we enforce.
        if (!known)
          return [
            {
              id,
              name: id.split("/").pop()!,
              promptPrice: caps.prompt,
              completionPrice: caps.completion,
              pricingKnown: false,
              reasoning: false,
            },
          ];
        if (known.promptPrice > caps.prompt || known.completionPrice > caps.completion) return [];
        return [{ ...known, name: known.name.replace(/^[^:]+:\s*/, "") }];
      });
      return { models: [freeModel, ...premium, ...extra()], live: result.live };
    },
    route(model: string) {
      const entry = additional.get(model);
      if (entry)
        return {
          client: entry.client,
          upstream: entry.upstream,
          provider: entry.provider,
          price: { prompt: entry.model.promptPrice, completion: entry.model.completionPrice },
          paid: !free(entry.model),
        };
      if (!openRouterKey) return undefined;
      if (model === FREE_MODEL_ID)
        return {
          client: freeClient,
          upstream: model,
          provider: "openrouter",
          price: { prompt: 0, completion: 0 },
          paid: false,
        };
      if (!premiumIds.includes(model)) return undefined;
      // Reserve at the listed price when known. OpenRouter still enforces the
      // ceiling, and the reservation is reconciled to the reported cost.
      const known = lastKnown.get(model);
      return {
        client: paidClient,
        upstream: model,
        provider: "openrouter",
        price: known
          ? { prompt: known.promptPrice, completion: known.completionPrice }
          : { prompt: caps.prompt, completion: caps.completion },
        paid: true,
      };
    },
  };
}
