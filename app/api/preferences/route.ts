import { authenticated, body, failure, json, Problem } from "@/lib/server";
import { isMode } from "@/lib/rules";

export async function GET() {
  try {
    const { db } = await authenticated();
    const { data, error } = await db
      .from("player_preferences")
      .select("default_ruleset")
      .maybeSingle();
    if (error) throw error;
    return json(data?.default_ruleset ?? "d20");
  } catch (e) {
    return failure(e);
  }
}

export async function POST(request: Request) {
  try {
    const { default_ruleset } = await body(request);
    if (!isMode(default_ruleset)) throw new Problem(400, "Choose a ruleset.");
    const { db } = await authenticated();
    const { error } = await db
      .from("player_preferences")
      .upsert({ default_ruleset }, { onConflict: "owner_id" });
    if (error) throw error;
    return json(default_ruleset);
  } catch (e) {
    return failure(e);
  }
}
