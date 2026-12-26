import { randomUUID } from "node:crypto";
import { authenticated, body, failure, json, Problem } from "@/lib/server";
import { idPattern } from "@/lib/types";
import { JournalService } from "@/lib/journal-service";

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    if (!idPattern.test(id)) throw new Problem(404, "Campaign not found.");
    const { mode } = await body(request);
    if (mode !== "hero" && mode !== "safe") throw new Problem(400, "Choose how to continue.");
    const { db } = await authenticated();
    return json(await new JournalService(db, id).branch(mode, randomUUID()));
  } catch (e) {
    return failure(e);
  }
}
