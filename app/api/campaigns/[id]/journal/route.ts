import { authenticated, body, failure, json, Problem } from "@/lib/server";
import { idPattern } from "@/lib/types";
import type { JournalRequest } from "@/lib/journal";
import { JournalService } from "@/lib/journal-service";

export const maxDuration = 90;
type Context = { params: Promise<{ id: string }> };
async function service({ params }: Context) {
  const { id } = await params;
  if (!idPattern.test(id)) throw new Problem(404, "Campaign not found.");
  const { db } = await authenticated();
  return new JournalService(db, id);
}

export async function GET(_: Request, ctx: Context) {
  try {
    return json(await (await service(ctx)).publicBook());
  } catch (e) {
    return failure(e);
  }
}
export async function POST(request: Request, ctx: Context) {
  try {
    const input = await body(request);
    const journal = await service(ctx);
    if (typeof input.action !== "string") throw new Problem(400, "Choose a journal action.");
    await journal.change(input as unknown as JournalRequest);
    return json(await journal.publicBook());
  } catch (e) {
    return failure(e);
  }
}
