import { authenticated, failure, json, Problem } from "@/lib/server";
import {
  costCSV,
  completedActions,
  estimatePlay,
  maxSampleTurns,
  type CampaignCost,
  type CostEntry,
} from "@/lib/costs";
import type { SupabaseClient } from "@supabase/supabase-js";
import { idPattern } from "@/lib/types";

async function recentPlay(db: SupabaseClient, id: string, lastRequest: number) {
  // A user/DM pair per turn, plus room for a pending pair.
  const messages = await db
    .from("messages")
    .select("turn_id,role,status,started_at")
    .eq("campaign_id", id)
    .eq("inherited", false)
    .order("position", { ascending: false })
    .limit(2 * (maxSampleTurns + 1));
  if (messages.error) return null;
  const actions = completedActions(messages.data);
  if (!actions.length) return null;

  const calls = await db
    .from("ai_usage")
    .select(
      "turn_id,task,input_tokens,output_tokens,cached_tokens,cache_write_tokens,estimated_usd",
      {
        count: "exact",
      },
    )
    .eq("campaign_id", id)
    .in("task", ["dm", "journal"])
    .lte("id", lastRequest)
    .in(
      "turn_id",
      actions.map((t) => t.turn_id),
    );
  if (calls.error || calls.count !== calls.data.length) return null;
  return estimatePlay(actions, calls.data);
}

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    if (!idPattern.test(id)) throw new Problem(404, "Campaign not found.");
    const { db } = await authenticated();
    const { data, error } = await db.rpc("mistlock_cost", { game: id }).maybeSingle<CampaignCost>();
    if (error) throw error;
    if (!data) throw new Problem(404, "Campaign not found.");
    const last = data.recent[0]?.id ?? 0;
    if (new URL(request.url).searchParams.get("format") !== "csv") {
      const play = last ? await recentPlay(db, id, last) : null;
      return json({ ...data, play });
    }

    // Freeze the upper bound so new turns cannot shift the export across pages.
    const entries: CostEntry[] = [];
    let cursor = 0;
    while (cursor < last) {
      const page = await db
        .from("ai_usage")
        .select(
          "id,created_at,turn_id,task,model,input_tokens,cached_tokens,cache_write_tokens,output_tokens,estimated_usd",
        )
        .eq("campaign_id", id)
        .gt("id", cursor)
        .lte("id", last)
        .order("id")
        .limit(500);
      if (page.error) throw page.error;
      if (!page.data.length)
        throw new Problem(503, "Couldn’t load the full cost log. Please retry.");
      entries.push(...page.data);
      cursor = entries.at(-1)!.id;
    }
    return new Response(costCSV(entries), {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": 'attachment; filename="mistlock-' + id + '-costs.csv"',
        "Cache-Control": "private, no-store",
      },
    });
  } catch (e) {
    return failure(e);
  }
}
