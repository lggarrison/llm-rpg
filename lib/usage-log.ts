import type { SupabaseClient } from "@supabase/supabase-js";
import type { ReserveUsage } from "./usage";

export function usageLog(db: SupabaseClient, campaign_id: string, turn_id: string): ReserveUsage {
  return async (task, model) => {
    // No paid call until it has a durable place in the log. A disconnect or
    // failed update leaves a null price, even if a later retry succeeds.
    const { data, error } = await db
      .from("ai_usage")
      .insert({ campaign_id, turn_id, task, model })
      .select("id")
      .single();
    if (error) throw error;

    return async ({
      input_tokens,
      cached_tokens,
      cache_write_tokens,
      output_tokens,
      estimated_usd,
    }) => {
      if (estimated_usd === null) return;
      const values = {
        input_tokens,
        cached_tokens,
        cache_write_tokens,
        output_tokens,
        estimated_usd,
      };
      // Retry only the write, never the model call. Priced rows are immutable.
      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          const result = await db
            .from("ai_usage")
            .update(values)
            .eq("id", data.id)
            .select("id")
            .single();
          if (!result.error) return;
        } catch {
          // A lost response may mean the first update already committed.
        }
      }
      console.warn("Could not confirm model usage", data.id);
    };
  };
}
