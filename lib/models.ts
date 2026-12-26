// Standard text rates in USD per million tokens. See https://developers.openai.com/api/docs/pricing/
export const models = {
  "gpt-6-luna": { name: "GPT-6 Luna", input: 0.1, cached: 0.01, output: 0.5 },
  "gpt-5.4-mini": { name: "GPT-5.4 mini", input: 0.75, cached: 0.075, output: 4.5 },
  "gpt-6.1-terra": { name: "GPT-6.1 Terra", input: 1, cached: 0.05, output: 5 },
  "gpt-6.2-sol": { name: "GPT-6.2 Sol", input: 2, cached: 0.1, output: 10 },
  "gpt-6.3-astra": { name: "GPT-6.3 Astra", input: 8, cached: 0.4, output: 40 },
};
export type Model = keyof typeof models;
export const defaultModel: Model = "gpt-5.4-mini";
export const titleModel: Model = "gpt-6-luna";

export function isModel(value: unknown): value is Model {
  return typeof value === "string" && Object.hasOwn(models, value);
}
