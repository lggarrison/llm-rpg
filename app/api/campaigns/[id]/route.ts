import { randomUUID } from "node:crypto";
import { authenticated, body, failure, history, json, Problem } from "@/lib/server";
import { campaignName, idPattern, maxAction, maxTitle, type StreamEvent } from "@/lib/types";
import { nameCampaign, narrate, ReplyChanged, ReplyLimit } from "@/lib/dungeon-master";
import { isModel } from "@/lib/models";
import { usageLog } from "@/lib/usage-log";
import { JournalService } from "@/lib/journal-service";
import { validRevision, type Mode } from "@/lib/rules";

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

function interruptionMessage(error: unknown) {
  if (error instanceof ReplyChanged)
    return "The saved reply changed. Check the latest text before continuing.";
  if (error instanceof ReplyLimit)
    return "The reply reached its length limit. No further text was saved.";
  if (error instanceof Error && "code" in error && error.code === "context_length_exceeded")
    return "This campaign is too long for the DM’s current memory. Your history is safe.";
  return "The reply was interrupted. Your saved rolls are unchanged.";
}

export async function POST(request: Request, { params }: Context) {
  try {
    const { id } = await params;
    const {
      turn,
      action,
      previous,
      rules_revision,
      decision = null,
      shorter = false,
      continueFrom = 0,
    } = await body(request);
    if (
      !validRevision(rules_revision) ||
      typeof shorter !== "boolean" ||
      typeof continueFrom !== "number" ||
      !Number.isSafeInteger(continueFrom) ||
      continueFrom < 0 ||
      (shorter && continueFrom > 0) ||
      (decision !== null && decision !== "switch" && decision !== "keep") ||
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
    // A short retry or continuation may only claim an existing turn. The RPC handles a
    // concurrent completion without starting another model request.
    if (shorter || continueFrom > 0) {
      const { data, error } = await db
        .from("messages")
        .select("turn_id")
        .eq("campaign_id", id)
        .eq("turn_id", turn)
        .eq("role", "assistant")
        .maybeSingle();
      if (error) throw error;
      if (!data) throw new Problem(409, "The campaign changed. Reopen it to continue.");
    }
    const claim = randomUUID();
    const { data: state, error } = await db.rpc("mistlock_begin", {
      game: id,
      turn,
      action,
      claim,
      previous,
      expected_revision: rules_revision,
      choice: decision,
    });
    if (error?.code === "PT409")
      throw new Problem(409, "This adventure has ended. Reopen it to see the epilogue.");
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
        const reserve = usageLog(db, id, turn);
        const emit = (event: StreamEvent) => {
          if (!abort.signal.aborted && controller.desiredSize !== null)
            controller.enqueue(encoder.encode(JSON.stringify(event) + "\n"));
        };
        let opening: [string, string] | undefined;
        try {
          const [log, snapshot] = await Promise.all([
            history(db, id),
            db
              .from("messages")
              .select("active_rules,recover_rules,rule_draft")
              .eq("campaign_id", id)
              .eq("turn_id", turn)
              .eq("attempt", claim)
              .eq("status", "pending")
              .single(),
          ]);
          if (snapshot.error) throw snapshot.error;
          const { active_rules, recover_rules, rule_draft } = snapshot.data;
          const pending = log.pop();
          if (
            pending?.turn_id !== turn ||
            pending.status !== "pending" ||
            !isModel(pending.dm_model)
          )
            throw new Error("Lost turn");
          emit({
            type: "started",
            model: pending.dm_model,
            mode: pending.ruleset,
            revision: pending.rules_revision,
          });
          const changes: { rule_draft: string | null; proposed_ruleset: Mode | null } = {
            rule_draft,
            proposed_ruleset: null,
          };
          const memory =
            pending.ruleset && process.env.MISTLOCK_JOURNAL_KEY
              ? await new JournalService(db, id)
                  .memory(pending, claim, log.at(-1)?.content ?? "", rule_draft ?? active_rules)
                  .catch(() => {
                    console.warn(
                      "Journal context unavailable. Continuing with the saved conversation.",
                    );
                    return undefined;
                  })
              : undefined;
          let ending = false;
          const content = await narrate({
            onEnding: () => {
              ending = true;
            },
            memory,
            model: pending.dm_model,
            campaign: id,
            reserve,
            messages: log,
            saved: pending.rolls,
            partial: pending.content,
            continueFrom,
            shorter,
            rules: pending.ruleset
              ? {
                  mode: pending.ruleset,
                  text: rule_draft ?? active_rules,
                  recover: recover_rules && !pending.rolls.length && !pending.content,
                  decision: pending.decision,
                }
              : null,
            saveRolls: (rolls, draft) => update({ rolls: [...rolls], rule_draft: draft }),
            onRules: (draft, proposal) => {
              changes.rule_draft = draft ?? rule_draft;
              changes.proposed_ruleset = proposal;
            },
            emit,
            signal,
          });
          await update({
            ...changes,
            ending,
            status: "complete",
            attempt: null,
            content,
            title_pending_until:
              log.length === 1 ? new Date(Date.now() + 120000).toISOString() : null,
          });
          if (pending.ruleset)
            emit({
              type: "rules",
              ending,
              mode: pending.ruleset,
              revision: pending.rules_revision!,
              proposal: changes.proposed_ruleset,
              text: changes.rule_draft === active_rules ? null : changes.rule_draft,
            });
          emit({ type: "done" });
          // Only the attempt that committed the first reply can name the campaign.
          if (log.length === 1) opening = [log[0].content, content];
        } catch (e) {
          const release = { started_at: new Date(0).toISOString() };
          let paused = false;
          if (e instanceof ReplyLimit && e.content) {
            // Leave the turn pending. Only the current attempt can save its
            // text, and a second pause must preserve any earlier staged edit.
            try {
              await update({
                ...release,
                content: e.content,
                ...(e.draft !== null && { rule_draft: e.draft }),
              });
              paused = true;
            } catch {
              // Never promise a continuation if the save failed.
            }
          }
          if (paused) emit({ type: "paused" });
          else {
            await update(release).catch(() => {});
            emit({ type: "error", message: interruptionMessage(e) });
          }
        }
        try {
          if (opening) {
            const title = await nameCampaign(...opening, reserve);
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
