import { anthropicHeaders } from "./anthropic.js";
import type { ProviderConfig } from "./provider.js";
import type { ModelInfo } from "../../shared/types.js";

export const OFFLINE_MODEL_ID = "local/random-mover";

const offline: ModelInfo = {
  id: OFFLINE_MODEL_ID,
  name: "Random mover (offline test bot, free)",
  promptPrice: 0,
  completionPrice: 0,
  reasoning: false,
};

/**
 * Cheap tool-capable models that played sensibly in live arena runs (Oct 2026).
 * Prices are fallbacks for when the live catalog is unreachable.
 */
const RECOMMENDED: ModelInfo[] = [
  {
    id: "anthropic/claude-haiku-5.5",
    name: "Anthropic: Claude Haiku 5.5",
    promptPrice: 0.1,
    completionPrice: 0.5,
    reasoning: true,
  },
  {
    id: "openai/gpt-6-luna",
    name: "OpenAI: GPT-6 Luna",
    promptPrice: 0.1,
    completionPrice: 0.5,
    reasoning: true,
  },
  {
    id: "deepseek/deepseek-v4.1-flash",
    name: "DeepSeek: V4.1 Flash",
    promptPrice: 0.14,
    completionPrice: 0.42,
    reasoning: true,
  },
  {
    id: "google/gemini-2.5-flash-lite",
    name: "Google: Gemini 2.5 Flash Lite",
    promptPrice: 0.1,
    completionPrice: 0.4,
    reasoning: true,
  },
  {
    id: "qwen/qwen3.7-flash",
    name: "Qwen: Qwen3.7 Flash",
    promptPrice: 0.03,
    completionPrice: 0.13,
    reasoning: true,
  },
  {
    id: "mistralai/mistral-small-3.2-24b-instruct",
    name: "Mistral: Mistral Small 3.2 24B",
    promptPrice: 0.075,
    completionPrice: 0.2,
    reasoning: false,
  },
];
export const RECOMMENDED_IDS = RECOMMENDED.map((m) => m.id);

interface WireModel {
  id: string;
  name?: string;
  pricing?: { prompt?: string; completion?: string };
  supported_parameters?: string[];
}

const perMillion = (perToken: string | undefined) =>
  Number((Number(perToken ?? NaN) * 1e6).toPrecision(6));

export function parseModels(data: { data?: WireModel[] }): ModelInfo[] {
  return (
    (data.data ?? [])
      // ":batch" variants are rejected by chat/completions.
      .filter((m) => m.supported_parameters?.includes("tools") && !m.id.endsWith(":batch"))
      .map((m) => ({
        id: m.id,
        name: m.name ?? m.id,
        promptPrice: perMillion(m.pricing?.prompt),
        completionPrice: perMillion(m.pricing?.completion),
        reasoning: m.supported_parameters?.includes("reasoning") ?? false,
      }))
      .filter((m) => m.promptPrice >= 0 && m.completionPrice >= 0)
      .sort(
        (a, b) => a.promptPrice * 5 + a.completionPrice - (b.promptPrice * 5 + b.completionPrice),
      )
  );
}

/** Provider catalog, cached; configured model IDs also work without model discovery. */
export function createModelCatalog(opts: {
  baseUrl: string;
  provider?: ProviderConfig["provider"];
  apiKey?: string;
  models?: string[];
  ttlMs?: number;
  fetch?: typeof fetch;
}) {
  const doFetch = opts.fetch ?? fetch;
  const provider = opts.provider ?? "openrouter";
  const baseUrl = opts.baseUrl.replace(/\/+$/, "");
  const basicModel = (id: string, name = id): ModelInfo => ({
    id,
    name,
    promptPrice: 0,
    completionPrice: 0,
    pricingKnown: false,
    reasoning: provider !== "anthropic",
  });
  const configured = (opts.models ?? []).map((id) => basicModel(id));
  const recommended = provider === "openrouter" ? RECOMMENDED_IDS : [];
  const fallback = provider === "openrouter" ? RECOMMENDED : [];
  const headers: Record<string, string> =
    provider === "anthropic"
      ? anthropicHeaders(opts.apiKey)
      : opts.apiKey
        ? { Authorization: `Bearer ${opts.apiKey}` }
        : {};
  async function discover(): Promise<ModelInfo[]> {
    let next = `${baseUrl}/models`;
    const models: ModelInfo[] = [];
    do {
      const res = await doFetch(next, { headers, signal: AbortSignal.timeout(8000) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = (await res.json()) as {
        data?: (WireModel & { display_name?: string })[];
        has_more?: boolean;
        last_id?: string;
      };
      if (provider === "openrouter") return parseModels(data);
      models.push(
        ...(data.data ?? []).map((m) => basicModel(m.id, m.display_name ?? m.name ?? m.id)),
      );
      if (provider === "anthropic" && data.has_more) {
        if (!data.last_id || !data.data?.length) throw new Error("invalid model pagination");
        const page = `${baseUrl}/models?after_id=${encodeURIComponent(data.last_id)}`;
        if (page === next) throw new Error("model pagination did not advance");
        next = page;
      } else break;
    } while (true);
    return models;
  }
  let cache: { at: number; models: ModelInfo[] } | null = null;
  return async (): Promise<{ models: ModelInfo[]; recommended: string[]; live: boolean }> => {
    if (configured.length)
      return {
        models: [offline, ...configured],
        recommended: configured.map((m) => m.id),
        live: true,
      };
    if (!cache || Date.now() - cache.at > (opts.ttlMs ?? 3_600_000)) {
      try {
        const models = await discover();
        if (!models.length) throw new Error("no models available");
        cache = { at: Date.now(), models };
      } catch (err) {
        console.warn(`${provider} model list unavailable (${(err as Error).message})`);
        return { models: [offline, ...fallback], recommended, live: false };
      }
    }
    return { models: [offline, ...cache.models], recommended, live: true };
  };
}
