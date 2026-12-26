import type { ResponseUsage } from "openai/resources/responses/responses";
import { models, type Model } from "./models";

export type Tokens = {
  input_tokens: number | null;
  output_tokens: number | null;
  cached_tokens: number | null;
  cache_write_tokens: number | null;
};

export function estimateUSD(model: Model, tokens: Tokens) {
  const {
    input_tokens: input,
    output_tokens: output,
    cached_tokens: read,
    cache_write_tokens: written,
  } = tokens;
  if (input == null || output == null || read == null || written == null) return null;
  const rates = models[model];
  const long = model !== "gpt-5.4-mini" && input > 272000;
  // Default retention only. Each input token is billed once. Output includes reasoning.
  const inputCost =
    ((input - read - written) * rates.input +
      read * rates.cached +
      written * rates.input * (model === "gpt-5.4-mini" ? 1 : 1.25)) *
    (long ? 2 : 1);
  return Number(((inputCost + output * rates.output * (long ? 1.5 : 1)) / 1_000_000).toFixed(9));
}

export function measure(
  task: "dm" | "title" | "journal" | "reconstruction",
  model: Model,
  usage?: ResponseUsage | null,
) {
  const tokens = {
    input_tokens: usage?.input_tokens ?? null,
    cached_tokens: usage ? (usage.input_tokens_details?.cached_tokens ?? 0) : null,
    cache_write_tokens: usage ? (usage.input_tokens_details?.cache_write_tokens ?? 0) : null,
    output_tokens: usage?.output_tokens ?? null,
  };
  return { task, model, ...tokens, estimated_usd: estimateUSD(model, tokens) };
}
export type Usage = ReturnType<typeof measure>;
export type ReserveUsage = (
  task: Usage["task"],
  model: Model,
) => Promise<(usage: Usage) => void | Promise<void>>;
