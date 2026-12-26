"use client";
import { useEffect, useState, useRef } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import {
  BookOpenText,
  Clock3,
  MapPin,
  Pencil,
  Search,
  X,
  ArrowUpRight,
  Backpack,
  Feather,
  Compass,
  Users,
  ScrollText,
  Cat,
} from "lucide-react";
import { api, explain, RequestError } from "@/lib/client";
import {
  sections,
  storyTime,
  type Book,
  type Entry,
  type Fields,
  type Journal,
  type JournalRequest,
  type Kind,
} from "@/lib/journal";
import type { RuleSettings } from "@/lib/rules";
import { Button } from "./ui/button";
import { combatants, type Combatants } from "@/lib/combat";

type Props = {
  game: string;
  onActors: (game: string, names: Combatants) => void;
  completed?: string;
  pending: boolean;
  costChanged: () => void;
  rules: RuleSettings;
  openRules: () => void;
  showTurn: (turn: string) => void;
};
const icons = {
  hero: Feather,
  item: Backpack,
  person: Users,
  monster: Cat,
  place: Compass,
  rule: ScrollText,
};
const kinds: Kind[] = ["hero", "item", "person", "monster", "place", "rule"];
const field =
  "block w-full mt-1 rounded-lg border border-border bg-background p-2.5 text-sm text-foreground";

export function CampaignJournal({
  game,
  onActors,
  completed,
  pending,
  costChanged,
  rules,
  openRules,
  showTurn,
}: Props) {
  const path = "campaigns/" + game + "/journal";
  const [book, setBook] = useState<Book>();
  useEffect(() => {
    if (book) onActors(game, combatants(book.world.entries));
  }, [book, game, onActors]);
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<{ entry: Entry; revision: number }>();
  const [kind, setKind] = useState<Kind>("hero");
  const [search, setSearch] = useState("");
  const [error, setError] = useState("");
  const [working, setWorking] = useState(false);
  const [catching, setCatching] = useState(false);
  const [draft, setDraft] = useState(false);
  const scanning = useRef(false);
  function update(b: Book) {
    setBook((old) =>
      !old || b.revision > old.revision || (b.revision === old.revision && b.latest >= old.latest)
        ? b
        : old,
    );
  }
  async function refresh() {
    try {
      update(await api<Book>(path));
    } catch (e) {
      setError(explain(e));
    }
  }
  useEffect(() => {
    void refresh();
    return () => {
      scanning.current = false;
    };
  }, [path]);
  useEffect(() => {
    if (!completed) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout>;
    async function sync(retry: boolean) {
      try {
        const b = await api<Book>(path, { action: "sync" });
        if (cancelled) return;
        update(b);
        setCatching(b.behind);
        if (!b.behind) return;
      } catch {
        if (cancelled) return;
        setCatching(true);
        await refresh();
      } finally {
        costChanged();
      }
      if (!cancelled && !retry) timer = setTimeout(() => void sync(true), 3000);
    }
    void sync(false);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [completed, path]);
  const preview = draft && book?.choice === "review";
  const world = preview ? book?.draft : book?.world;
  const entries = world?.entries ?? [];
  const location = entries.find((e) => e.id === world?.scene);
  const stale = editing && editing.revision !== book?.revision;
  const locked = working || pending;
  const behind = book?.behind ?? catching;
  const group =
    rules.ruleset === "d20"
      ? rules.house_rules
      : rules.ruleset === "story"
        ? ""
        : rules.custom_rules;
  async function change(req: JournalRequest) {
    if (locked || !book) return;
    setError("");
    setWorking(true);
    if (req.action === "build" || req.action === "scan") scanning.current = true;
    try {
      const b = await api<Book>(path, {
        revision: book.revision,
        latest: book.latest,
        draft: preview,
        ...req,
      });
      update(b);
      setEditing(undefined);
      if (req.action === "sync") setCatching(b.behind);
      if (req.action === "accept" || req.action === "skip") setDraft(false);
      if (req.action === "build" || req.action === "scan") {
        let next = b;
        while (next.choice === "scan" && scanning.current) {
          const page = await api<Book>(path, { action: "scan" });
          if (page.remaining === next.remaining && page.choice === "scan")
            throw new Error("A check is still running. Resume in a moment.");
          update(page);
          next = page;
        }
        if (next.choice === "review") setDraft(true);
      }
    } catch (e) {
      if (e instanceof RequestError && e.status === 409) await refresh();
      setError(explain(e));
    } finally {
      setWorking(false);
      costChanged();
    }
  }
  function leave() {
    setOpen(false);
    scanning.current = false;
    setEditing(undefined);
    setError("");
  }
  function jump(turn: string) {
    leave();
    requestAnimationFrame(() => showTurn(turn));
  }
  const shown = entries.filter((e) =>
    search.trim()
      ? [e.name, e.detail, e.stats].join(" ").toLowerCase().includes(search.trim().toLowerCase())
      : e.kind === kind,
  );
  const label =
    book?.choice === "offer" ? "Start your journal" : behind ? "Journal catching up" : "Journal";
  return (
    <Dialog.Root
      open={open}
      onOpenChange={(v) => {
        if (v) {
          setOpen(true);
          setError("");
          void refresh();
        } else leave();
      }}
    >
      <Dialog.Trigger asChild>
        <Button
          size="sm"
          variant="ghost"
          aria-label="Campaign journal"
          title={label}
          className="relative px-2 text-primary"
        >
          <BookOpenText size={19} />
          <span className="hidden md:inline">{label}</span>
          {(behind || book?.choice === "offer") && (
            <span className="absolute right-0 top-1 size-1.5 rounded-full bg-primary md:hidden" />
          )}
        </Button>
      </Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-40 bg-black/60 backdrop-blur-sm" />
        <Dialog.Content
          aria-describedby={undefined}
          className="fixed top-1/2 left-1/2 z-50 flex max-h-[92dvh] w-[min(720px,96vw)] -translate-x-1/2 -translate-y-1/2 flex-col overflow-hidden rounded-2xl border border-border bg-card shadow-2xl"
        >
          <div className="flex items-center gap-3 border-b border-border px-4 py-4 sm:px-6">
            <BookOpenText size={25} className="text-primary" />
            <div className="min-w-0 flex-1">
              <Dialog.Title className="font-serif text-2xl">
                {preview ? "Review past turns" : "Campaign journal"}
              </Dialog.Title>
              {world && (
                <div className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                  <span className="flex items-center gap-1.5 whitespace-nowrap">
                    <Clock3 size={13} />
                    {storyTime(world.clock)}
                  </span>
                  {!!world.combatRound && (
                    <span className="whitespace-nowrap">Round {world.combatRound}</span>
                  )}
                  {location && (
                    <span className="flex min-w-0 items-center gap-1.5">
                      <MapPin size={13} className="shrink-0" />
                      <span className="truncate">{location.name}</span>
                    </span>
                  )}
                </div>
              )}
            </div>
            <Dialog.Close asChild>
              <Button variant="ghost" size="icon" aria-label="Close journal">
                <X size={18} />
              </Button>
            </Dialog.Close>
          </div>
          <div className="overflow-y-auto overscroll-contain p-4 text-sm sm:p-6">
            {error && (
              <div className="mb-4 text-red-200" role="alert">
                {error}{" "}
                <button
                  className="underline"
                  onClick={() => {
                    setError("");
                    void refresh();
                  }}
                >
                  Refresh
                </button>
              </div>
            )}
            {book && behind && (
              <div className="mb-4 flex items-center justify-between gap-3 text-xs text-primary">
                <span>Journal catching up · You can keep playing.</span>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={locked}
                  onClick={() => change({ action: "sync" })}
                >
                  Retry check
                </Button>
              </div>
            )}
            {book && book.choice !== "live" && !editing && (
              <section className="mb-5 rounded-xl border border-primary/25 bg-primary/5 p-4">
                <h3 className="font-semibold text-primary">
                  {book.choice === "offer"
                    ? "Bring your story into the journal"
                    : book.choice === "scan"
                      ? "Reading past turns"
                      : "Your draft is ready"}
                </h3>
                <p className="my-2 leading-relaxed">
                  {book.choice === "offer"
                    ? "Review a draft from " +
                      book.total +
                      " past turns. Each turn uses a paid AI request. Or start with new discoveries as you play."
                    : book.choice === "scan"
                      ? book.total -
                        book.remaining +
                        " of " +
                        book.total +
                        " turns checked. Resume from here with paid AI requests."
                      : "Correct or remove entries before saving. More recent discoveries take priority."}
                </p>
                <div className="flex flex-wrap gap-2">
                  {book.choice === "offer" && (
                    <Button size="sm" disabled={locked} onClick={() => change({ action: "build" })}>
                      Build from past turns
                    </Button>
                  )}
                  {book.choice === "scan" &&
                    (working ? (
                      <Button
                        size="sm"
                        onClick={() => {
                          scanning.current = false;
                        }}
                      >
                        Pause after this turn
                      </Button>
                    ) : (
                      <Button
                        size="sm"
                        disabled={locked}
                        onClick={() => change({ action: "scan" })}
                      >
                        Resume scan
                      </Button>
                    ))}
                  {book.choice === "review" && (
                    <>
                      {preview && (
                        <Button
                          size="sm"
                          disabled={locked}
                          onClick={() => change({ action: "accept" })}
                        >
                          Save draft
                        </Button>
                      )}
                      <Button size="sm" variant="outline" onClick={() => setDraft(!preview)}>
                        {preview ? "View current journal" : "Review draft"}
                      </Button>
                    </>
                  )}
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={locked}
                    onClick={() => change({ action: "skip" })}
                  >
                    {book.choice === "offer" ? "Build as I play" : "Discard draft"}
                  </Button>
                </div>
              </section>
            )}
            {book && world ? (
              <>
                {editing ? (
                  <div>
                    {stale && (
                      <aside className="mb-3 rounded-xl border border-primary/40 p-3">
                        <b className="text-primary">This journal changed. Compare before saving.</b>
                        {entries
                          .filter((e) => e.id === editing.entry.id)
                          .map((e) => (
                            <Details key={e.id} entry={e} world={world} jump={jump} />
                          ))}
                      </aside>
                    )}
                    <EntryEditor
                      entry={editing.entry}
                      world={world}
                      disabled={locked}
                      discard={() => setEditing(undefined)}
                      nextCheck={!preview && behind ? book?.nextCheck : undefined}
                      latest={book?.latest}
                      save={(fields, repairAt) =>
                        change({ action: "edit", id: editing.entry.id, fields, repairAt })
                      }
                    />
                  </div>
                ) : (
                  <>
                    <div className="mb-4 flex flex-wrap gap-2">
                      {kinds.map((k) => {
                        const Icon = icons[k];
                        return (
                          <Button
                            key={k}
                            size="sm"
                            variant={kind === k && !search ? "default" : "outline"}
                            aria-pressed={kind === k && !search}
                            onClick={() => {
                              setKind(k);
                              setSearch("");
                            }}
                          >
                            <Icon size={15} />
                            {sections[k]}
                          </Button>
                        );
                      })}
                    </div>
                    <label className="mb-4 flex items-center gap-2 rounded-xl border border-border bg-background px-3 text-muted-foreground">
                      <Search size={16} />
                      <input
                        type="search"
                        aria-label="Search journal"
                        placeholder="Search discoveries"
                        value={search}
                        onChange={(e) => setSearch(e.target.value)}
                        className="min-w-0 flex-1 py-2.5 text-foreground outline-none"
                      />
                    </label>
                    {kind === "rule" && !search && !preview && (
                      <section className="mb-3 rounded-xl border border-border p-4">
                        <h3 className="font-semibold text-primary">
                          {rules.ruleset === "d20"
                            ? "Open d20 · SRD " + book.edition
                            : "Campaign rules"}
                        </h3>
                        <p className="my-2 whitespace-pre-wrap">
                          {group || "No active house or custom rules."}
                        </p>
                        <button
                          className="text-primary underline"
                          onClick={() => {
                            leave();
                            openRules();
                          }}
                        >
                          Manage rules
                        </button>
                      </section>
                    )}
                    {shown.map((e) => (
                      <article
                        key={e.id}
                        className="relative mb-3 rounded-xl border border-border bg-background/50 p-4"
                      >
                        <Details entry={e} world={world} jump={jump} />
                        <Button
                          variant="ghost"
                          size="icon"
                          className="absolute right-2 top-2"
                          aria-label={"Edit " + e.name}
                          disabled={locked}
                          onClick={() => setEditing({ entry: e, revision: book.revision })}
                        >
                          <Pencil size={15} />
                        </Button>
                        {preview && (
                          <button
                            disabled={locked}
                            className="mt-3 text-xs text-red-200"
                            onClick={() => change({ action: "remove", id: e.id })}
                          >
                            Remove from draft
                          </button>
                        )}
                      </article>
                    ))}
                    {!shown.length && (
                      <div className="py-7 text-center text-muted-foreground">
                        {search
                          ? "No matching discoveries."
                          : "Your discoveries will appear here as you play."}
                      </div>
                    )}
                  </>
                )}
              </>
            ) : (
              !error && "Opening journal…"
            )}
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

function Details({
  entry: e,
  world,
  jump,
}: {
  entry: Entry;
  world: Journal;
  jump: (turn: string) => void;
}) {
  const name = (id: string) => world.entries.find((x) => x.id === id)?.name;
  const items = world.entries.filter((x) => x.holdings && Object.hasOwn(x.holdings, e.id));
  return (
    <div className="space-y-2 leading-relaxed [overflow-wrap:anywhere]">
      <h3 className="pr-9 font-serif text-xl text-primary">{e.name}</h3>
      {e.deceased && <p className="font-medium text-primary">Deceased</p>}
      {e.reviewEnding && (
        <p className="text-sm text-primary">
          Some final details could not be verified. Compare the last turn with the recorded stats
          and inventory.
        </p>
      )}
      {e.detail && <p className="whitespace-pre-wrap">{e.detail}</p>}
      {e.stats && (
        <p className="whitespace-pre-wrap rounded-lg bg-muted p-2.5 text-sm tabular-nums">
          {e.stats}
        </p>
      )}
      {e.place && (
        <p>
          Last seen in {name(e.place)} {e.lastSeen !== undefined && "· " + storyTime(e.lastSeen)}
        </p>
      )}
      {e.unique && <p className="text-xs text-primary">Unique in this campaign</p>}
      {items.length > 0 && (
        <p>
          {e.kind === "place" ? "Contents" : "Inventory"} ·{" "}
          {items.map((i) => i.name + " × " + (i.holdings?.[e.id] ?? "?")).join(", ")}
        </p>
      )}
      {Object.entries(e.holdings ?? {}).map(([id, n]) => (
        <p key={id}>
          {name(id)} × {n ?? "unknown"}
        </p>
      ))}
      {world.visits
        .filter((v) => v.place === e.id)
        .reverse()
        .map((v) => (
          <div className="text-xs text-muted-foreground" key={v.source}>
            <button className="underline" onClick={() => jump(v.source)}>
              {storyTime(v.arrival)} — {v.departure == null ? "present" : storyTime(v.departure)}
            </button>{" "}
            {v.observation}
          </div>
        ))}
      {e.reference && (
        <a
          className="text-primary underline"
          href={e.reference}
          target="_blank"
          rel="noopener noreferrer"
        >
          Published source
        </a>
      )}
      {e.temporary && <p className="text-xs text-primary">Temporary ruling</p>}
      <button
        className="flex items-center gap-1 text-xs text-muted-foreground hover:text-primary"
        onClick={() => jump(e.source)}
      >
        View source turn <ArrowUpRight size={13} />
      </button>
    </div>
  );
}

function EntryEditor({
  entry,
  world,
  disabled,
  nextCheck,
  latest,
  save,
  discard,
}: {
  entry: Entry;
  world: Journal;
  disabled: boolean;
  nextCheck?: number;
  latest?: number;
  save: (fields: Partial<Fields>, repairAt?: number) => void;
  discard: () => void;
}) {
  const [fields, setFields] = useState<Partial<Fields>>({});
  const [repairAt, setRepairAt] = useState<number>();
  const stock = entry.holdings ?? {};
  return (
    <form
      className="space-y-3"
      onSubmit={(e) => {
        e.preventDefault();
        save(fields, fields.holdings ? repairAt : undefined);
      }}
    >
      <h3 className="font-serif text-xl text-primary">Edit {entry.name}</h3>
      <label className="block">
        Name
        <input
          required
          maxLength={100}
          className={field}
          defaultValue={entry.name}
          onChange={(e) => setFields({ ...fields, name: e.target.value })}
        />
      </label>
      <label className="block">
        Description
        <textarea
          className={field}
          rows={3}
          maxLength={1600}
          defaultValue={entry.detail}
          onChange={(e) => setFields({ ...fields, detail: e.target.value })}
        />
      </label>
      {entry.kind !== "rule" && (
        <label className="block">
          Stats and abilities
          <textarea
            className={field}
            rows={2}
            maxLength={1600}
            defaultValue={entry.stats}
            onChange={(e) => setFields({ ...fields, stats: e.target.value })}
          />
        </label>
      )}
      {["hero", "person", "monster"].includes(entry.kind) && (
        <label className="block">
          Last known place
          <select
            className={field}
            defaultValue={entry.place ?? ""}
            onChange={(e) => setFields({ ...fields, place: e.target.value })}
          >
            <option value="">Unknown</option>
            {world.entries
              .filter((e) => e.kind === "place")
              .map((e) => (
                <option value={e.id} key={e.id}>
                  {e.name}
                </option>
              ))}
          </select>
        </label>
      )}
      {entry.kind === "item" && (
        <fieldset className="space-y-2">
          <legend className="mb-1">Quantities by holder or place</legend>
          <p className="text-xs text-muted-foreground">
            Enter 0 to remove a holding. An empty count means unknown.
          </p>
          {nextCheck !== undefined && (
            <div className="space-y-2 text-sm">
              <p>
                To repair a rejected transfer, enter the counts after the handoff for both holders.
                If the recipient is new and missing here, enter the sender’s count. Save and retry
                the check.
              </p>
              {nextCheck !== latest && (
                <label className="flex gap-2">
                  <input
                    type="checkbox"
                    checked={repairAt !== undefined}
                    onChange={(e) => setRepairAt(e.target.checked ? nextCheck : undefined)}
                  />
                  Apply this edit after the oldest unchecked turn instead of the latest one
                </label>
              )}
            </div>
          )}
          {world.entries
            .filter((e) => e.kind !== "item" && e.kind !== "rule")
            .map((e) => (
              <label key={e.id} className="flex items-center justify-between gap-3">
                {e.name}
                <input
                  className="w-24 rounded-md border border-border bg-background p-2"
                  type="number"
                  min={0}
                  max={entry.unique ? 1 : 1000000}
                  defaultValue={stock[e.id] === null ? "" : (stock[e.id] ?? 0)}
                  onChange={(v) =>
                    setFields({
                      ...fields,
                      holdings: {
                        ...fields.holdings,
                        [e.id]: v.target.value === "" ? null : Number(v.target.value),
                      },
                    })
                  }
                />
              </label>
            ))}
        </fieldset>
      )}
      <div className="flex gap-2">
        <Button type="submit" disabled={disabled || !Object.keys(fields).length}>
          Save changes
        </Button>
        <Button variant="outline" onClick={discard}>
          Discard
        </Button>
      </div>
    </form>
  );
}
