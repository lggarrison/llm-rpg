import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { emptyWorld, type Book, type JournalRequest } from "./journal";
import {
  applyTurn,
  correct,
  mergeDraft,
  memoryView,
  templateFor,
  view,
  terms,
  family,
  type Template,
  type World,
  type Reference,
} from "./world";
import { checkExchange, type Job } from "./journal-check";
import { usageLog } from "./usage-log";
import { Problem } from "./request";
import { lookupSRD } from "./srd";
import type { Message } from "./types";

type PrivateBook = Omit<Book, "world" | "draft"> & {
  world: World;
  draft: World | null;
  unchecked: number[];
};
export class JournalService {
  constructor(
    private db: SupabaseClient,
    private game: string,
  ) {}
  private async rpc<T>(op: string, payload: object = {}): Promise<T> {
    const credential = process.env.MISTLOCK_JOURNAL_KEY;
    if (!credential) throw new Problem(503, "The journal needs server setup.");
    const { data, error } = await this.db.rpc("mistlock_journal", {
      game: this.game,
      credential,
      op,
      payload,
    });
    if (error) {
      if (error.code === "PT409")
        throw new Problem(409, "The campaign changed. Review the latest entry before saving.");
      if (error.code === "PT404") throw new Problem(404, "Journal unavailable.");
      throw new Problem(503, "Couldn’t load the journal. Your story is saved separately.");
    }
    return data as T;
  }
  private read() {
    return this.rpc<PrivateBook>("read");
  }
  async branch(mode: "safe" | "hero", destination: string) {
    return this.rpc<{ id: string; restart: boolean }>("branch", { mode, destination });
  }
  async publicBook(): Promise<Book> {
    const { unchecked, ...b } = await this.read();
    return {
      ...b,
      nextCheck: unchecked[0],
      world: view(b.world),
      draft: b.choice === "review" && b.draft ? view(b.draft) : null,
    };
  }

  // Pin the relevant records before streaming. A continued turn uses the same
  // facts even if an earlier journal check has since caught up.
  async memory(reply: Message, attempt: string, action: string, rules: string) {
    const book = await this.read();
    const world = memoryView(book.world, book.unchecked, reply.ruleset === "story");
    const scene = world.entries.find((e) => e.id === world.scene);
    const words = terms(action + " " + (scene?.name ?? "") + " " + (scene?.detail ?? ""));
    const group = family(reply.ruleset, book.edition, rules);
    const templates = await this.rpc<Template[]>("templates", { family: group, terms: words });
    const score = (entry: (typeof world.entries)[number]) => {
      if (entry.kind === "hero" || entry.id === world.scene) return 100;
      if (entry.corrections?.length) return 95;
      if (terms(entry.name).some((s) => words.includes(s))) return 90;
      if (entry.place === world.scene && world.scene) return 70;
      if (
        entry.holdings &&
        (world.entries.some((x) => x.kind === "hero" && Object.hasOwn(entry.holdings!, x.id)) ||
          Object.hasOwn(entry.holdings, world.scene ?? ""))
      )
        return 60;
      if (entry.kind === "rule") return 50;
      return 0;
    };
    const records = world.entries
      .filter((e) => reply.ruleset !== "story" || e.kind !== "rule")
      .sort((a, b) => score(b) - score(a) || (b.lastSeen ?? 0) - (a.lastSeen ?? 0))
      .slice(0, 36);
    const context = {
      clockSeconds: world.clock,
      combatRound: reply.ruleset === "d20" ? world.combatRound : undefined,
      scene: world.scene,
      visits: world.visits.slice(-5),
      records,
      templates: templates.map(({ kind, name, base, traits }) => ({ kind, name, base, traits })),
      behind: book.behind,
      completedTurnsSinceJournal: book.unchecked.length,
      edition: book.edition,
    };
    const pin = { turn: reply.turn_id, attempt };
    const snapshot = await this.rpc<{ context: typeof context; sources: Reference[] }>("pin", {
      ...pin,
      context,
    });
    return {
      actors: snapshot.context.records
        .filter((e) => e.kind === "person" || e.kind === "monster")
        .map((e) => e.name),
      data: JSON.stringify({ world: snapshot.context, priorLookups: snapshot.sources }),
      lookup: async (topic: string) => {
        const entry = await lookupSRD(
          topic,
          (key) => this.rpc<Reference | null>("reference", { topic: key }),
          (key, entry) => this.rpc("reference", { topic: key, entry }),
        );
        await this.rpc("source", { ...pin, entry });
        return entry;
      },
    };
  }

  private async process(scan: boolean) {
    const job = await this.rpc<Job | null>("claim", { scan });
    if (!job) return false;
    try {
      const changes = await checkExchange(
        job,
        scan,
        usageLog(this.db, this.game, job.reply.turn_id),
      );
      const world = applyTurn(
        job.world,
        { ...job.reply, action: job.action },
        changes,
        job.sources,
      );
      const group = family(
        job.reply.ruleset,
        "5.2.1",
        job.reply.rule_draft ?? job.reply.active_rules ?? "",
      );
      // Only the first established design defines a template. Local damage or a
      // change of owner on a later turn must never publish a new revision.
      const templates = world.entries.flatMap((e) => {
        if (e.source !== job.reply.turn_id || e.template || !e.design) return [];
        const t = templateFor(e, e.design, group);
        if (t) {
          e.template = t.key;
          e.designFamily = group;
        }
        return t ? [t] : [];
      });
      await this.rpc("finish", {
        world,
        safe: changes.safeToReturn === true && !changes.combatRound,
        token: job.token,
        revision: job.revision,
        templates,
      });
      return true;
    } catch (e) {
      await this.rpc("release", { token: job.token }).catch(() => {});
      throw e;
    }
  }
  async change(input: JournalRequest) {
    const { action, revision, latest, id, fields, draft } = input;
    if (action === "sync" || action === "scan") {
      const done = await this.process(action === "scan");
      if (done && action === "sync") await this.process(false);
      return;
    }
    const b = await this.read();
    if (b.revision !== revision || b.latest !== latest)
      throw new Problem(409, "The journal changed. Compare your draft with the latest entry.");
    if (action === "build" || action === "skip") {
      await this.rpc("decision", { revision, scan: action === "build", world: emptyWorld() });
    } else if (action === "accept" && b.choice === "review" && b.draft) {
      const templates = b.draft.entries.flatMap((e) => {
        const t = e.designFamily && templateFor(e, e.design ?? null, e.designFamily);
        return t ? [t] : [];
      });
      await this.rpc("accept", {
        revision,
        latest,
        world: mergeDraft(b.draft, b.world),
        templates,
      });
    } else if (action === "edit" && id && fields) {
      const world = draft ? b.draft : b.world;
      if (!world || typeof id !== "string") throw new Problem(409, "The draft changed.");
      if (
        input.repairAt !== undefined &&
        (draft || input.repairAt !== b.unchecked[0] || !fields.holdings)
      ) {
        throw new Problem(409, "That turn changed. Review the inventory again.");
      }
      await this.rpc(draft ? "draft" : "edit", {
        revision,
        latest,
        world: correct(world, id, fields, draft ? 0 : (input.repairAt ?? latest), b.checkpoint),
      });
    } else if (action === "remove" && id && draft && b.draft) {
      const world = b.draft;
      world.entries = world.entries.filter((e) => e.id !== id);
      world.visits = world.visits.filter((v) => v.place !== id);
      if (world.scene === id) world.scene = null;
      for (const e of world.entries) {
        if (e.place === id) delete e.place;
        if (e.holdings) delete e.holdings[id];
      }
      await this.rpc("draft", { revision, world });
    } else throw new Problem(400, "Check the journal action.");
  }
}
