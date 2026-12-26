import { estimateUSD, type Tokens, type Usage } from "./usage";
import { models, type Model } from "./models";

export type CostEntry = Usage & {
  id: number;
  turn_id: string;
  created_at: string;
};

export type CampaignCost = {
  estimated_usd: number | null;
  incomplete: boolean;
  request_count: number;
  recent: CostEntry[];
  play?: PlayEstimate | null;
};

export const minSampleTurns = 3;
export const maxSampleTurns = 10;
export const breakMinutes = 10;
type PlayEstimate = { turnsPerHour: number | null; perTurn: Record<Model, number> };
type Timing = { turn_id: string; started_at: string; role: string; status: string };

// Messages arrive newest first. A retry can reset the assistant timestamp, but
// the original player message keeps its start time across every attempt.
export function completedActions(messages: Timing[]) {
  const complete = new Set(
    messages.filter((m) => m.role === "assistant" && m.status === "complete").map((m) => m.turn_id),
  );
  return messages
    .filter((m) => m.role === "user" && complete.has(m.turn_id))
    .slice(0, maxSampleTurns)
    .reverse();
}

// N submissions produce N - 1 intervals. Ignore pauses completely, including
// the first action after each break in the count of timed intervals.
export function playerPace(actions: Timing[]) {
  let elapsed = 0;
  let intervals = 0;
  for (let i = 1; i < actions.length; i++) {
    const gap = Date.parse(actions[i].started_at) - Date.parse(actions[i - 1].started_at);
    if (gap > 0 && gap < breakMinutes * 60_000) {
      elapsed += gap;
      intervals++;
    }
  }
  return intervals < minSampleTurns - 1 ? null : (intervals * 3_600_000) / elapsed;
}

// Apply the same play pattern to each model, preserving per-request cache and context rates.
function turnRates(requests: Tokens[], turns: number) {
  const usd = {} as Record<Model, number>;
  for (const model of Object.keys(models) as Model[]) {
    const total = requests.reduce((sum, row) => sum + (estimateUSD(model, row) ?? 0), 0);
    usd[model] = total / turns;
  }
  return usd;
}

// Roughly the average context during a first hour as a full transcript grows.
export const exampleTurn = turnRates(
  [{ input_tokens: 5000, cached_tokens: 0, cache_write_tokens: 0, output_tokens: 250 }],
  1,
);

export function estimatePlay(
  actions: Timing[],
  rows: (Tokens & { turn_id: string; estimated_usd: number | null; task?: string })[],
): PlayEstimate | null {
  // Keep dice follow-ups and retries together. Drop a whole turn if any usage is unknown.
  const incomplete = new Set(
    rows
      .filter(
        (r) =>
          r.estimated_usd == null ||
          r.input_tokens == null ||
          r.output_tokens == null ||
          r.cached_tokens == null ||
          r.cache_write_tokens == null,
      )
      .map((r) => r.turn_id),
  );
  const completed = new Set(actions.map((a) => a.turn_id));
  const requests = rows.filter((r) => completed.has(r.turn_id) && !incomplete.has(r.turn_id));
  const dm = requests.filter((r) => r.task !== "journal");
  const priced = new Set(dm.map((r) => r.turn_id));
  if (!priced.size) return null;
  const journal = requests
    .filter((r) => r.task === "journal" && priced.has(r.turn_id))
    .reduce((sum, r) => sum + Number(r.estimated_usd ?? 0), 0);
  const perTurn = turnRates(dm, priced.size);
  if (journal)
    for (const model of Object.keys(models) as Model[]) perTurn[model] += journal / priced.size;
  return { turnsPerHour: playerPace(actions), perTurn };
}

const hourlyUSD = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
export function displayRate(perTurn: number, turnsPerHour: number | null) {
  if (turnsPerHour === null) return displayCost(perTurn) + "/turn";
  const amount = perTurn * turnsPerHour;
  return (amount > 0 && amount < 0.01 ? "<$0.01" : hourlyUSD.format(amount)) + "/hr";
}

const usd = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  maximumFractionDigits: 4,
});

export function displayCost(amount: number | null) {
  if (amount === null) return "Unknown";
  return amount > 0 && amount < 0.0001 ? "<$0.0001" : usd.format(amount);
}

// Export only fixed identifiers, token counts and estimates. No conversation text.
export function costCSV(entries: CostEntry[]) {
  const lines = [
    "request_id,recorded_at,turn_id,task,model,input_tokens,cached_tokens,cache_write_tokens,output_tokens,estimated_usd,running_known_usd",
  ];
  let total = 0;
  for (const row of entries) {
    total += Math.round((row.estimated_usd ?? 0) * 1e9);
    lines.push(
      [
        row.id,
        row.created_at,
        row.turn_id,
        row.task,
        row.model,
        row.input_tokens,
        row.cached_tokens,
        row.cache_write_tokens,
        row.output_tokens,
        row.estimated_usd == null ? "" : Number(row.estimated_usd).toFixed(9),
        (total / 1e9).toFixed(9),
      ].join(","),
    );
  }
  return lines.join("\r\n") + "\r\n";
}
