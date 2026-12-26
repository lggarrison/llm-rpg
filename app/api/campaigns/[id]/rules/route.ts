import { authenticated, body, failure, json, Problem } from "@/lib/server";
import { isMode, validRevision, validRules } from "@/lib/rules";
import { idPattern } from "@/lib/types";

type Context = { params: Promise<{ id: string }> };
const columns = "ruleset,rules_revision,house_rules,custom_rules";

export async function GET(request: Request, { params }: Context) {
  try {
    const { id } = await params;
    if (!idPattern.test(id)) throw new Problem(404, "Campaign not found.");
    const group = new URL(request.url).searchParams.get("group");
    if (group !== null && group !== "house_rules" && group !== "custom_rules")
      throw new Problem(400, "Choose a rules group.");
    const { db } = await authenticated();
    const { data, error } = await db
      .from("campaigns")
      .select(group ?? columns)
      .eq("id", id)
      .maybeSingle();
    if (error) throw error;
    if (!data) throw new Problem(404, "Campaign no longer available.");
    return json(data);
  } catch (e) {
    return failure(e);
  }
}

export async function PATCH(request: Request, { params }: Context) {
  try {
    const { id } = await params;
    if (!idPattern.test(id)) throw new Problem(404, "Campaign not found.");
    const { rules_revision, ruleset, house_rules, custom_rules } = await body(request);
    if (
      !validRevision(rules_revision) ||
      !isMode(ruleset) ||
      !validRules(house_rules) ||
      !validRules(custom_rules)
    )
      throw new Problem(400, "Check the rules and try again.");
    const { db } = await authenticated();
    const { data, error } = await db
      .from("campaigns")
      .update({ ruleset, house_rules, custom_rules })
      .eq("id", id)
      .eq("rules_revision", rules_revision)
      .select(columns)
      .maybeSingle();
    if (error?.code === "PT409")
      throw new Problem(409, "Finish the current turn before changing rules.");
    if (error) throw error;
    if (!data) throw new Problem(409, "The campaign changed. Review the saved rules.");
    return json(data);
  } catch (e) {
    return failure(e);
  }
}
