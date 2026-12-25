import { authenticated, body, failure, json, Problem } from "@/lib/server";
import { idPattern, maxTitle } from "@/lib/types";
import { defaultModel, isModel } from "@/lib/models";

const columns = "id,title,manual_title,updated_at,dm_model";

export async function GET() {
  try {
    const { db } = await authenticated();
    const { data, error } = await db
      .from("campaigns")
      .select(columns)
      .order("updated_at", { ascending: false });
    if (error) throw error;
    return json(data);
  } catch (e) {
    return failure(e);
  }
}

export async function POST(request: Request) {
  try {
    const { id, title, dm_model = defaultModel } = await body(request);
    if (!isModel(dm_model)) throw new Problem(400, "Choose a Dungeon Master model.");
    if (typeof id !== "string" || !idPattern.test(id) || typeof title !== "string" || !title.trim())
      throw new Problem(400, "Enter a campaign idea.");
    const { db } = await authenticated();
    const { error } = await db
      .from("campaigns")
      .insert({ id, title: title.trim().slice(0, maxTitle), dm_model });
    if (error && error.code !== "23505") throw error;
    const row = await db.from("campaigns").select(columns).eq("id", id).single();
    if (row.error) throw row.error;
    return json(row.data);
  } catch (e) {
    return failure(e);
  }
}
