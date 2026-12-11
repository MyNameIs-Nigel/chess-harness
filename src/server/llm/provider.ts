import type { LlmProvider } from "../../shared/types";
import { AnthropicClient } from "./anthropic";
import { OpenAICompatibleClient } from "./openrouter";
import type { LlmClient } from "./types";

const defaults = {
  openrouter: { baseUrl: "https://openrouter.ai/api/v1", prefix: "OPENROUTER", keyRequired: true },
  openai: { baseUrl: "https://api.openai.com/v1", prefix: "OPENAI", keyRequired: true },
  anthropic: { baseUrl: "https://api.anthropic.com/v1", prefix: "ANTHROPIC", keyRequired: true },
  ollama: { baseUrl: "http://localhost:11434/v1", prefix: "OLLAMA", keyRequired: false },
  compatible: { baseUrl: "", prefix: "LLM", keyRequired: false },
} as const;

export interface ProviderConfig {
  provider: LlmProvider;
  apiKey: string | undefined;
  apiKeyEnv: string;
  baseUrl: string;
  models: string[];
  maxTokens: number | undefined;
  configured: boolean;
}

export function loadProviderConfig(env: NodeJS.ProcessEnv): ProviderConfig {
  const provider = (env.LLM_PROVIDER?.trim().toLowerCase() || "openrouter") as LlmProvider;
  if (!Object.hasOwn(defaults, provider))
    throw new Error(`Unknown LLM_PROVIDER "${provider}". Use ${Object.keys(defaults).join(", ")}.`);
  const preset = defaults[provider];
  const baseUrl = (env[`${preset.prefix}_BASE_URL`]?.trim() || preset.baseUrl).replace(/\/+$/, "");
  if (!baseUrl) throw new Error("LLM_BASE_URL is required for LLM_PROVIDER=compatible");
  const url = new URL(baseUrl);
  if (!["http:", "https:"].includes(url.protocol))
    throw new Error("Provider base URL must use HTTP or HTTPS");
  const apiKeyEnv = `${preset.prefix}_API_KEY`;
  const apiKey = env[apiKeyEnv]?.trim() || undefined;
  const tokenLimit = env.LLM_MAX_TOKENS?.trim();
  const maxTokens = tokenLimit ? Number(tokenLimit) : undefined;
  if (maxTokens !== undefined && (!Number.isSafeInteger(maxTokens) || maxTokens < 1))
    throw new Error("LLM_MAX_TOKENS must be a positive integer");
  return {
    provider,
    baseUrl,
    apiKey,
    apiKeyEnv,
    maxTokens,
    models: [
      ...new Set(
        (env.LLM_MODELS ?? "")
          .split(",")
          .map((m) => m.trim())
          .filter(Boolean),
      ),
    ],
    configured: !preset.keyRequired || Boolean(apiKey),
  };
}

export function createProviderClient(config: ProviderConfig, doFetch?: typeof fetch): LlmClient {
  const opts = {
    apiKey: config.apiKey,
    baseUrl: config.baseUrl,
    maxTokens: config.maxTokens,
    fetch: doFetch,
  };
  return config.provider === "anthropic"
    ? new AnthropicClient(opts)
    : new OpenAICompatibleClient({
        ...opts,
        provider: config.provider,
        apiKeyEnv: config.apiKeyEnv,
      });
}
