import { randomUUID } from "node:crypto";
import { authenticated, body, failure, history, json, Problem } from "@/lib/server";
import { campaignName, idPattern, maxAction, maxTitle, type StreamEvent } from "@/lib/types";
import { nameCampaign, narrate } from "@/lib/dungeon-master";
import { isModel } from "@/lib/models";
import type { Usage } from "@/lib/usage";

export const maxDuration = 120;
type Context = { params: Promise<{ id: string }> };

export async function GET(_request: Request, { params }: Context) {
  try {
    const { id } = await params;
    if (!idPattern.test(id)) throw new Problem(404, "Campaign not found.");
    const { db } = await authenticated();
    return json(await history(db, id));
  } catch (e) {
    return failure(e);
  }
}

export async function PATCH(request: Request, { params }: Context) {
  try {
    const { id } = await params;
    const { dm_model, title } = await body(request);
    if (!idPattern.test(id)) throw new Problem(404, "Campaign not found.");
    const name = campaignName(title);
    if (title !== undefined && !name)
      throw new Problem(400, `Enter a campaign name of 1–${maxTitle} characters.`);
    if (name && dm_model !== undefined) throw new Problem(400, "Change one setting at a time.");
    if (!name && !isModel(dm_model)) throw new Problem(400, "Choose a Dungeon Master model.");
    const { db } = await authenticated();
    const { data, error } = await db
      .from("campaigns")
      .update(name ? { title: name, manual_title: true } : { dm_model })
      .eq("id", id)
      .select("title,manual_title,dm_model")
      .maybeSingle();
    if (error) throw error;
    if (!data) throw new Problem(404, "Campaign not found.");
    return json(data);
  } catch (e) {
    return failure(e);
  }
}

export async function DELETE(request: Request, { params }: Context) {
  try {
    const { id } = await params;
    await body(request);
    if (!idPattern.test(id)) throw new Problem(404, "Campaign not found.");
    const { db } = await authenticated();
    const { data, error } = await db
      .from("campaigns")
      .delete()
      .eq("id", id)
      .select("id")
      .maybeSingle();
    if (error?.code === "PT409")
      throw new Problem(409, "This campaign is still saving. Try deleting it again shortly.");
    if (error) throw error;
    if (!data) throw new Problem(404, "Campaign not found.");
    return json(data);
  } catch (e) {
    return failure(e);
  }
}

export async function POST(request: Request, { params }: Context) {
  try {
    const { id } = await params;
    const { turn, action, previous } = await body(request);
    if (
      !idPattern.test(id) ||
      typeof turn !== "string" ||
      !idPattern.test(turn) ||
      typeof action !== "string" ||
      !action.trim() ||
      action.length > maxAction ||
      (previous !== null && (typeof previous !== "string" || !idPattern.test(previous)))
    ) {
      throw new Problem(400, "Check your message and try again.");
    }
    const { db } = await authenticated();
    if (!process.env.OPENAI_API_KEY)
      throw new Problem(503, "The Dungeon Master needs an OpenAI connection.");
    const claim = randomUUID();
    const { data: state, error } = await db.rpc("mistlock_begin", {
      game: id,
      turn,
      action,
      claim,
      previous,
    });
    if (error) throw error;
    if (state === "complete") return json({ saved: true });
    if (state === "busy")
      throw new Problem(409, "The DM is still working on this turn. Try again shortly.");
    if (state !== "ready") throw new Problem(409, "The campaign changed. Reopen it to continue.");

    // Fence late writes from a disconnected attempt after a retry takes over.
    const update = async (fields: Record<string, unknown>) => {
      const { error } = await db
        .from("messages")
        .update(fields)
        .eq("campaign_id", id)
        .eq("turn_id", turn)
        .eq("role", "assistant")
        .eq("attempt", claim)
        .eq("status", "pending")
        .select("turn_id")
        .single();
      if (error) throw error;
    };
    const abort = new AbortController();
    const signal = AbortSignal.any([abort.signal, request.signal, AbortSignal.timeout(95000)]);
    const encoder = new TextEncoder();
    const stream = new ReadableStream<Uint8Array>({
      async start(controller) {
        const usage: (Usage & { created_at: string })[] = [];
        const record = (item: Usage) =>
          usage.push({ ...item, created_at: new Date().toISOString() });
        const saveUsage = async () => {
          if (!usage.length) return;
          const entries = usage
            .splice(0)
            .map((entry) => ({ ...entry, campaign_id: id, turn_id: turn }));
          // A logging outage must not force another paid generation.
          try {
            const { error } = await db.from("ai_usage").insert(entries);
            if (error) console.warn("Could not record model usage", error.code);
          } catch {
            console.warn("Could not record model usage");
          }
        };
        const emit = (event: StreamEvent) => {
          if (!abort.signal.aborted && controller.desiredSize !== null)
            controller.enqueue(encoder.encode(JSON.stringify(event) + "\n"));
        };
        let opening: [string, string] | undefined;
        try {
          const log = await history(db, id);
          const pending = log.pop();
          if (
            pending?.turn_id !== turn ||
            pending.status !== "pending" ||
            !isModel(pending.dm_model)
          )
            throw new Error("Lost turn");
          emit({ type: "started", model: pending.dm_model });
          const content = await narrate({
            model: pending.dm_model,
            campaign: id,
            record,
            messages: log,
            saved: pending.rolls,
            saveRolls: (rolls) => update({ rolls: [...rolls] }),
            emit,
            signal,
          });
          await saveUsage();
          await update({
            status: "complete",
            attempt: null,
            content,
            title_pending_until:
              log.length === 1 ? new Date(Date.now() + 120000).toISOString() : null,
          });
          emit({ type: "done" });
          // Only the attempt that committed the first reply can name the campaign.
          if (log.length === 1) opening = [log[0].content, content];
        } catch (e) {
          await saveUsage();
          await update({ started_at: new Date(0).toISOString() }).catch(() => {});
          const tooLong = e instanceof Error && "code" in e && e.code === "context_length_exceeded";
          emit({
            type: "error",
            message: tooLong
              ? "This campaign is too long for the DM’s current memory. Your history is safe."
              : "The reply was interrupted. Retry to use the same saved rolls.",
          });
        }
        try {
          if (opening) {
            const title = await nameCampaign(...opening, record);
            await saveUsage();
            if (title) {
              const { data, error } = await db
                .from("campaigns")
                .update({ title })
                .eq("id", id)
                .eq("manual_title", false)
                .select("id")
                .maybeSingle();
              if (data && !error) emit({ type: "title", title });
            }
          }
        } catch {
          console.warn("Could not save the campaign title");
        } finally {
          if (opening) {
            const { error } = await db
              .from("messages")
              .update({ title_pending_until: null })
              .eq("campaign_id", id)
              .eq("turn_id", turn)
              .eq("role", "assistant");
            if (error) console.warn("Could not clear title status", error.code);
          }
          if (!abort.signal.aborted) controller.close();
        }
      },
      cancel() {
        abort.abort();
      },
    });
    return new Response(stream, {
      headers: {
        "Content-Type": "application/x-ndjson; charset=utf-8",
        "Cache-Control": "no-store, no-transform",
        "X-Accel-Buffering": "no",
      },
    });
  } catch (e) {
    return failure(e);
  }
}
