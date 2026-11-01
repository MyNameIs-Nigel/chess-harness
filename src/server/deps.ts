import { StockfishAnalyzer, startEnginePlayer } from "./engine/stockfish";
import type { SessionDeps } from "./game/session";
import { OFFLINE_MODEL_ID } from "./llm/models";
import { createProviderClient, loadProviderConfig, type ProviderConfig } from "./llm/provider";
import { RandomMoverClient } from "./llm/random-mover";
import type { LlmClient } from "./llm/types";

export interface Config extends ProviderConfig {
  port: number;
  stockfishPath: string | undefined;
  analysisDepth: number;
}

export function loadConfig(env = process.env): Config {
  return {
    ...loadProviderConfig(env),
    port: Number(env.PORT ?? 8787),
    stockfishPath: env.STOCKFISH_PATH || undefined,
    analysisDepth: Number(env.ANALYSIS_DEPTH ?? 14),
  };
}

/** Wire the configured provider, offline bot and Stockfish. */
export function createDeps(config: Config): SessionDeps & { shutdown(): Promise<void> } {
  const remote = createProviderClient(config);
  const offline = new RandomMoverClient();
  const llm: LlmClient = {
    complete: (req) => (req.model === OFFLINE_MODEL_ID ? offline : remote).complete(req),
  };
  const analyzer = new StockfishAnalyzer(config.stockfishPath, config.analysisDepth);
  return {
    llm,
    analyzer,
    startEnginePlayer: (skill) => startEnginePlayer(skill, config.stockfishPath),
    shutdown: () => analyzer.quit(),
  };
}
