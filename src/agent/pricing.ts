/**
 * USD per million tokens. Source: Anthropic's model pricing table (checked
 * 2026-11). Cache writes use the 5-minute rate (1.25x input).
 */
const PRICES: Record<string, { input: number; output: number; cacheRead: number; cacheWrite: number }> = {
  "claude-sonnet-5-5": { input: 2, output: 10, cacheRead: 0.1, cacheWrite: 2.5 },
  // Only reached if a request is served by the refusal fallback model.
  "claude-sonnet-5": { input: 2, output: 10, cacheRead: 0.2, cacheWrite: 2.5 },
};

export interface Usage {
  input_tokens: number;
  output_tokens: number;
  cache_read_input_tokens?: number | null;
  cache_creation_input_tokens?: number | null;
}

/** Cost of one model call. Priced by the model that actually served it. */
export function costUsd(model: string, usage: Usage): number {
  const price = PRICES[model] ?? PRICES["claude-sonnet-5-5"]!;
  return (
    (usage.input_tokens * price.input +
      usage.output_tokens * price.output +
      (usage.cache_read_input_tokens ?? 0) * price.cacheRead +
      (usage.cache_creation_input_tokens ?? 0) * price.cacheWrite) /
    1_000_000
  );
}
