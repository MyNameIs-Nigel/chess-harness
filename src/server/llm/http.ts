import {
  LlmError,
  type CompletionRequest,
  type CompletionResult,
  type LlmClient,
} from "./types.js";

export interface HttpOptions {
  apiKey: string | undefined;
  baseUrl?: string;
  fetch?: typeof fetch;
  retryDelaysMs?: number[];
  maxTokens?: number;
  timeoutMs?: number;
}

const sleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason);
    const done = () => {
      signal?.removeEventListener("abort", abort);
      resolve();
    };
    const abort = () => {
      clearTimeout(t);
      reject(signal?.reason);
    };
    const t = setTimeout(done, ms);
    signal?.addEventListener("abort", abort, {
      once: true,
    });
  });

/** Shared bounded retries, cancellation and error handling for provider adapters. */
export abstract class HttpLlmClient implements LlmClient {
  constructor(protected readonly opts: HttpOptions) {}

  protected abstract request(req: CompletionRequest): {
    url: string;
    headers: Record<string, string>;
    body: unknown;
  };
  protected abstract parse(data: unknown, req: CompletionRequest): CompletionResult;

  async complete(req: CompletionRequest): Promise<CompletionResult> {
    for (let attempt = 0; ; attempt++) {
      req.signal?.throwIfAborted();
      try {
        return await this.once(req);
      } catch (err) {
        const delay = (this.opts.retryDelaysMs ?? [1000, 3000])[attempt];
        if (!(err instanceof LlmError && err.retryable) || delay === undefined) throw err;
        await sleep(delay, req.signal);
      }
    }
  }

  private async once(req: CompletionRequest): Promise<CompletionResult> {
    const { url, headers, body } = this.request(req);
    const timeoutMs = this.opts.timeoutMs ?? 180_000;
    const timeout = AbortSignal.timeout(timeoutMs);
    let res: Response;
    let text: string;
    try {
      res = await (this.opts.fetch ?? fetch)(url, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...headers },
        body: JSON.stringify(body),
        signal: req.signal ? AbortSignal.any([req.signal, timeout]) : timeout,
      });
      text = await res.text();
    } catch (err) {
      if (req.signal?.aborted) throw err;
      if (timeout.aborted) throw new LlmError(`${req.model}: no reply after ${timeoutMs / 1000}s`);
      throw new LlmError(`Network error: ${(err as Error).message}`, true);
    }
    const diagnostic = (detail: string) =>
      (this.opts.apiKey ? detail.replaceAll(this.opts.apiKey, "[redacted]") : detail).slice(0, 500);
    let data: {
      error?: { message?: string; code?: number };
      choices?: { error?: { message?: string } }[];
    };
    try {
      data = JSON.parse(text);
      if (!data || typeof data !== "object") throw new Error("Invalid response");
    } catch {
      throw new LlmError(
        `HTTP ${res.status}: ${diagnostic(text)}`,
        res.status === 429 || res.status >= 500,
      );
    }
    const errorMessage = data.error?.message ?? data.choices?.[0]?.error?.message;
    if (!res.ok || errorMessage) {
      const status = res.ok ? (data.error?.code ?? 502) : res.status;
      throw new LlmError(
        `${req.model}: ${errorMessage ? `${diagnostic(errorMessage)} (HTTP ${status})` : `HTTP ${status}`}`,
        status === 429 || status >= 500,
      );
    }
    return this.parse(data, req);
  }
}
