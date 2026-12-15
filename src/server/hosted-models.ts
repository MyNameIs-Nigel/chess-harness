import { z } from "zod";
import type { ModelInfo } from "../shared/types.js";
import { createModelCatalog, OFFLINE_MODEL_ID } from "./llm/models.js";
import { OpenAICompatibleClient, OpenRouterClient } from "./llm/openrouter.js";

const openRouterUrl = "https://openrouter.ai/api/v1";
const caps = { prompt: 1, completion: 5, request: 0 };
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

export function hostedModels(env: NodeJS.ProcessEnv) {
  const cached = createModelCatalog({ baseUrl: openRouterUrl, apiKey: env.OPENROUTER_API_KEY });
  let lastKnown: ModelInfo[] = [];
  const openRouterPaid = new Set(
    (env.OPENROUTER_PAID_MODELS ?? "").split(",").map((id) => id.trim()),
  );
  const additional = new Map<
    string,
    {
      model: ModelInfo;
      upstream: string;
      client: OpenAICompatibleClient;
      provider: string;
    }
  >();
  for (const router of z.array(routerSchema).parse(JSON.parse(env.CHESS_ROUTERS ?? "[]"))) {
    const apiKey = env[router.keyEnv];
    if (!apiKey) continue;
    const client = new OpenAICompatibleClient({
      provider: "compatible",
      baseUrl: router.url,
      apiKey,
      retryDelaysMs: [],
      timeoutMs: 12_000,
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
  const openRouter = (free: boolean) =>
    new OpenRouterClient({
      baseUrl: openRouterUrl,
      apiKey: env.OPENROUTER_API_KEY,
      retryDelaysMs: [],
      timeoutMs: 12_000,
      priceLimit: free ? { prompt: 0, completion: 0, request: 0 } : caps,
      requireUsage: true,
    });
  const free = (m: ModelInfo) => m.promptPrice === 0 && m.completionPrice === 0;
  return {
    configured: Boolean(env.OPENROUTER_API_KEY || additional.size),
    free,
    async catalog() {
      if (!env.OPENROUTER_API_KEY)
        return {
          models: [
            {
              id: OFFLINE_MODEL_ID,
              name: "Random mover (offline)",
              promptPrice: 0,
              completionPrice: 0,
              reasoning: false,
            },
            ...[...additional.values()].map((entry) => entry.model),
          ],
          live: true,
        };
      const result = await cached();
      if (result.live) lastKnown = result.models;
      const candidates = result.live
        ? result.models
        : [result.models[0]!, ...lastKnown.filter((m) => m.id !== OFFLINE_MODEL_ID)];
      const models = candidates
        .filter(
          (m) =>
            m.id === OFFLINE_MODEL_ID ||
            (!!env.OPENROUTER_API_KEY &&
              ((m.id.endsWith(":free") && free(m)) ||
                (openRouterPaid.has(m.id) &&
                  m.promptPrice <= caps.prompt &&
                  m.completionPrice <= caps.completion))),
        )
        .map((m) => ({
          ...m,
          ...(m.id !== OFFLINE_MODEL_ID && { name: `${m.name} · OpenRouter` }),
        }));
      return {
        models: [...models, ...[...additional.values()].map((entry) => entry.model)],
        live: result.live,
      };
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
      const isFree = model.endsWith(":free");
      if (!env.OPENROUTER_API_KEY || (!isFree && !openRouterPaid.has(model))) return undefined;
      return {
        client: openRouter(isFree),
        upstream: model,
        provider: "openrouter",
        price: isFree ? { prompt: 0, completion: 0 } : caps,
        paid: !isFree,
      };
    },
  };
}
