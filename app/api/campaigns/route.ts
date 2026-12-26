import { authenticated, body, failure, json, Problem } from "@/lib/server";
import { campaignName, idPattern, type Campaign } from "@/lib/types";
import { allRows } from "@/lib/pages";
import { defaultModel, isModel } from "@/lib/models";
import { isMode, validRules } from "@/lib/rules";

const columns = "id,title,manual_title,updated_at,dm_model";

export async function GET() {
  try {
    const { db } = await authenticated();
    // Page by immutable ID so a new turn can't reorder campaigns between pages.
    const data = await allRows<Campaign>((after) => {
      const page = db.from("campaigns").select(columns, { count: "exact" }).order("id").limit(500);
      return after ? page.gt("id", after.id) : page;
    });
    return json(data.sort((a, b) => Date.parse(b.updated_at) - Date.parse(a.updated_at)));
  } catch (e) {
    return failure(e);
  }
}

export async function POST(request: Request) {
  try {
    const {
      id,
      title,
      dm_model = defaultModel,
      ruleset,
      house_rules = "",
      custom_rules = "",
    } = await body(request);
    if (!isMode(ruleset) || !validRules(house_rules) || !validRules(custom_rules))
      throw new Problem(400, "Check your campaign rules.");
    if (!isModel(dm_model)) throw new Problem(400, "Choose a Dungeon Master model.");
    const name = campaignName(title);
    if (typeof id !== "string" || !idPattern.test(id) || !name)
      throw new Problem(400, "Enter a campaign idea.");
    const { db } = await authenticated();
    const { error } = await db
      .from("campaigns")
      .insert({ id, title: name, dm_model, ruleset, house_rules, custom_rules });
    if (error && error.code !== "23505") throw error;
    const row = await db
      .from("campaigns")
      .select(columns + ",ruleset,house_rules,custom_rules,rules_revision")
      .eq("id", id)
      .single();
    if (row.error) throw row.error;
    return json(row.data);
  } catch (e) {
    return failure(e);
  }
}
