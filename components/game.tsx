"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  ArrowDown,
  ArrowUp,
  BookOpen,
  ChevronDown,
  Compass,
  Flame,
  Menu,
  Moon,
  PanelLeftOpen,
  RotateCcw,
  SquarePen,
} from "lucide-react";
import { api, explain, readTurn, request, RequestError } from "@/lib/client";
import { idPattern, maxAction, titleFrom, type Campaign, type Message } from "@/lib/types";
import { defaultModel, type Model } from "@/lib/models";
import { CampaignSettings } from "./campaign-settings";
import { useRules, loadRules, saveRules } from "./use-rules";
import { modeLabel, type RuleSettings, type Decision } from "@/lib/rules";
import type { ManageCampaign } from "./campaign-actions";
import { Button } from "./ui/button";
import { Sidebar } from "./sidebar";
import { StoryMessage } from "./story";
import { Crest } from "./mark";
import { nonPlayerHandoff, type Combatants } from "@/lib/combat";
import { CampaignJournal } from "./journal";

const replyReady = "A new reply from the Dungeon Master is ready.";

const starts = [
  {
    title: "Coastal mystery",
    icon: Moon,
    text: "A lantern burns in Saltwatch Tower for the first time in a hundred years. I’m the keeper’s last descendant. Let’s play a coastal mystery.",
  },
  {
    title: "Wilderness quest",
    icon: Compass,
    text: "I’m a ranger following a trail of summer flowers through a frozen forest. Give me an adventure about exploration and unlikely allies.",
  },
  {
    title: "Tavern intrigue",
    icon: Flame,
    text: "I want a heist full of witty banter. I’m a bard in a crowded tavern, and someone has just paid me to steal my own lute.",
  },
];

export default function Game({ email, onExit }: { email: string; onExit: () => void }) {
  const [library, setLibrary] = useState<Campaign[]>([]);
  const [active, setActive] = useState<string | null>(null);
  const [log, setLog] = useState<Message[]>([]);
  const [draft, setDraft] = useState("");
  const [draftModel, setDraftModel] = useState<Model>(defaultModel);
  const [savingModel, setSavingModel] = useState<Model | null>(null);
  const [settingsError, setSettingsError] = useState("");
  const [costVersion, setCostVersion] = useState(0);
  const [completed, setCompleted] = useState<{ game: string; turn: string } | null>(null);
  const [claiming, setClaiming] = useState(false);
  const drafts = useRef(new Map<string, { text: string; turn?: string }>());
  const [busy, setBusy] = useState<"loading" | "sending" | "leaving" | null>("loading");
  const [problem, setProblem] = useState("");
  const [announcement, setAnnouncement] = useState("");
  const [drawer, setDrawer] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const [away, setAway] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const [panel, setPanel] = useState<"main" | "rules" | null>(null);
  const newCampaign = useRef<string | null>(null);
  const [creationConflict, setCreationConflict] = useState<RuleSettings | null>(null);
  const stick = useRef(true);
  const editor = useRef<HTMLTextAreaElement>(null);
  const scroll = useRef<HTMLDivElement>(null);
  const end = log.at(-1);
  const pending = end?.status === "pending";
  // Failed streams can leave unsaved text on screen. Only offer to continue
  // once a pending reply with content has been read back from the server.
  const paused = pending && !!end.content.trim();
  const opening = !log.length && !loadFailed && !busy;
  const draftKey = active || "new";
  const campaign = library.find((c) => c.id === active);
  const title = campaign?.title || "New campaign";
  const rules = useRules(
    active,
    !!busy || pending,
    async () => {
      if (active) await refresh(active);
    },
    onExit,
  );
  const saving = !!savingModel || rules.saving;
  const [actors, setActors] = useState<{ game: string; names: Combatants }>();
  const onActors = useCallback((game: string, names: Combatants) => setActors({ game, names }), []);
  const ended = end?.status === "complete" && end.ending;
  const npcTurn =
    !ended &&
    !pending &&
    !end?.successor &&
    end?.role === "assistant" &&
    rules.settings.ruleset === "d20" &&
    end.ruleset === "d20" &&
    nonPlayerHandoff(end.content, actors?.game === active ? actors?.names : undefined);
  const proposal =
    !ended &&
    end?.status === "complete" &&
    end.rules_revision === rules.settings.rules_revision &&
    end.proposed_ruleset;
  const ruleButton = useRef<HTMLButtonElement>(null);

  function changeCampaign(id: string, changes: Partial<Campaign>) {
    setLibrary((old) => old.map((c) => (c.id === id ? { ...c, ...changes } : c)));
  }

  const manageCampaign: ManageCampaign = async (id, change) => {
    try {
      const path = "campaigns/" + id;
      if (change.action === "rename") {
        await request(path, { title: change.title }, "PATCH");
        changeCampaign(id, { title: change.title, manual_title: true });
      } else {
        await request(path, {}, "DELETE");
        drafts.current.delete(id);
        if (active === id)
          await enter(
            null,
            library.filter((c) => c.id !== id),
          );
        else setLibrary((old) => old.filter((c) => c.id !== id));
      }
    } catch (e) {
      if (e instanceof RequestError && e.status === 401) onExit();
      else throw e;
    }
  };
  async function chooseModel(next: Model) {
    setSettingsError("");
    if (!active) {
      setDraftModel(next);
      return;
    }
    setSavingModel(next);
    try {
      await request("campaigns/" + active, { dm_model: next }, "PATCH");
      changeCampaign(active, { dm_model: next });
    } catch (e) {
      if (e instanceof RequestError && e.status === 401) onExit();
      else setSettingsError("Couldn’t save the DM model. Please try again.");
    } finally {
      setSavingModel(null);
    }
  }

  function handleError(e: unknown) {
    if (e instanceof RequestError && e.status === 401) {
      onExit();
      return;
    }
    setProblem(explain(e));
  }
  function bottom() {
    const el = scroll.current;
    if (el) el.scrollTop = el.scrollHeight;
    stick.current = true;
    setAway(false);
  }

  useEffect(() => {
    if (stick.current) bottom();
  }, [log, busy, problem]);
  useEffect(() => {
    const el = editor.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = Math.min(el.scrollHeight, 180) + "px";
  }, [draft, busy]);

  const restoreDraft = useCallback((key: string, messages: Message[]) => {
    const saved = drafts.current.get(key);
    if (saved?.turn && messages.some((m) => m.turn_id === saved.turn)) drafts.current.delete(key);
    setDraft(drafts.current.get(key)?.text ?? "");
  }, []);

  async function refresh(id: string) {
    const [messages, settings] = await Promise.all([
      api<Message[]>("campaigns/" + id),
      loadRules(id),
    ]);
    rules.setSaved(settings);
    restoreDraft(id, messages);
    setLog(messages);
    return messages;
  }

  const enter = useCallback(
    async (id: string | null, list?: Campaign[]) => {
      setDrawer(false);
      setCompleted(null);
      setPanel(null);
      setAnnouncement("");
      setSettingsError("");
      setBusy("loading");
      setProblem("");
      setLoadFailed(false);
      try {
        const campaigns = list ?? (await api<Campaign[]>("campaigns"));
        setLibrary(campaigns);
        const current = id && campaigns.some((c) => c.id === id) ? id : null;
        const [messages, settings] = current
          ? await Promise.all([api<Message[]>("campaigns/" + current), loadRules(current)])
          : [[], null];
        if (settings) rules.setSaved(settings);
        // Opening the saved campaign ends its creation retry. Keep any unsent draft separate.
        if (current && current === newCampaign.current) {
          newCampaign.current = null;
          setCreationConflict(null);
        }
        setActive(current);
        history.replaceState(null, "", current ? "#" + current : location.pathname);
        setLog(messages);
        restoreDraft(current || "new", messages);
        bottom();
      } catch (e) {
        if (e instanceof RequestError && e.status === 401) {
          onExit();
          return;
        }
        setLoadFailed(true);
        setProblem(explain(e));
      } finally {
        setBusy(null);
      }
    },
    [onExit, restoreDraft],
  );

  function load() {
    const id = location.hash.slice(1);
    void enter(idPattern.test(id) ? id : null);
  }
  useEffect(() => {
    load();
  }, []);

  async function branch(mode: "hero" | "safe") {
    if (!active || !ended || busy || saving) return;
    setProblem("");
    setBusy("loading");
    try {
      const { id, restart } = await api<{ id: string; restart: boolean }>(
        "campaigns/" + active + "/branch",
        { mode },
      );
      if (restart) drafts.current.set(id, { text: log[0]?.content ?? "" });
      await enter(id);
      if (restart)
        setProblem("No safe scene was recorded. Your opening message is ready to edit and replay.");
    } catch (e) {
      handleError(e);
      setBusy(null);
    }
  }

  async function send(intent?: Decision | "shorter" | "combat") {
    const decision = intent === "shorter" || intent === "combat" ? undefined : intent;
    const submission =
      intent === "combat"
        ? "Continue combat in initiative order until I can make a decision."
        : draft;
    if (ended || (intent === "combat" && (!npcTurn || draft.trim()))) return;
    if (
      busy ||
      saving ||
      (!active && creationConflict) ||
      !rules.ready ||
      (decision ? !proposal : !pending && !submission.trim())
    )
      return;
    const action = pending
      ? log.at(-2)!.content
      : decision === "switch" && proposal
        ? "Switch to " + modeLabel(proposal) + " and continue"
        : decision === "keep"
          ? "Keep " + modeLabel(rules.settings.ruleset) + " and continue"
          : submission.trim();
    const unconfirmed = !decision ? drafts.current.get(draftKey)?.turn : undefined;
    const turn = pending ? end!.turn_id : (unconfirmed ?? crypto.randomUUID());
    const previous = pending ? (log.at(-3)?.turn_id ?? null) : (end?.turn_id ?? null);
    let game = active;
    let revision = rules.settings.rules_revision;
    setAnnouncement("");
    setProblem("");
    setSettingsError("");
    setClaiming(true);
    setBusy("sending");
    bottom();
    try {
      if (!game) {
        newCampaign.current ??= crypto.randomUUID();
        const saved = await api<Campaign & RuleSettings>("campaigns", {
          ...rules.settings,
          id: newCampaign.current,
          title: titleFrom(action),
          dm_model: draftModel,
        });
        const { ruleset, rules_revision, house_rules, custom_rules } = saved;
        let initial = { ruleset, rules_revision, house_rules, custom_rules };
        // A lost response can leave this ID saved with an earlier draft.
        // Reconcile edits before sending the pitch or clearing either draft.
        const desired = rules.settings;
        if (
          ruleset !== desired.ruleset ||
          house_rules !== desired.house_rules ||
          custom_rules !== desired.custom_rules
        ) {
          if (rules_revision !== desired.rules_revision) {
            setCreationConflict(initial);
            return;
          }
          initial = await saveRules(saved.id, desired);
        }
        newCampaign.current = null;
        setCreationConflict(null);
        rules.setSaved(initial);
        rules.clearDraft();
        revision = initial.rules_revision;
        setActive(saved.id);
        setDraftModel(defaultModel);
        game = saved.id;
        setLibrary((old) => [{ ...saved, ...initial }, ...old.filter((c) => c.id !== saved.id)]);
        history.replaceState(null, "", "#" + game);
      }
      const campaignId = game;
      const path = "campaigns/" + campaignId;
      const before = pending ? log.slice(0, -2) : log;
      const player: Message = {
        turn_id: turn,
        role: "user",
        content: action,
        status: "complete",
        rolls: [],
      };
      let reply: Message = {
        turn_id: turn,
        role: "assistant",
        status: "pending",
        content: "",
        rolls: pending ? end!.rolls : [],
      };
      const display = () => setLog([...before, player, reply]);
      setLibrary((old) => [
        ...old.filter((c) => c.id === game),
        ...old.filter((c) => c.id !== game),
      ]);
      if (!pending && !decision) {
        drafts.current.delete(draftKey);
        // Keep the submission and its id until the server accepts it. A
        // connection loss can hide a successful reservation from this tab.
        drafts.current.set(campaignId, { text: submission, turn });
        setDraft("");
      }
      display();
      const res = await request(path, {
        turn,
        previous,
        action,
        rules_revision: revision,
        decision,
        ...(pending && intent === "shorter" && { shorter: true }),
        ...(paused && { continueFrom: end.content.length }),
      });
      if (drafts.current.get(campaignId)?.turn === turn) drafts.current.delete(campaignId);
      const result = await readTurn(
        res,
        (event) => {
          if (event.type === "started") {
            reply = { ...reply, dm_model: event.model };
            if (event.mode && event.revision !== undefined) {
              const { mode, revision } = event;
              rules.setSaved((old) => ({ ...old, ruleset: mode, rules_revision: revision }));
            }
            setClaiming(false);
          }
          if (event.type === "text") reply = { ...reply, content: reply.content + event.text };
          if (event.type === "roll") reply = { ...reply, rolls: [...reply.rolls, event.roll] };
          if (event.type === "rules") {
            rules.committed(event);
            reply = {
              ...reply,
              ruleset: event.mode,
              rules_revision: event.revision,
              proposed_ruleset: event.proposal,
              ending: event.ending,
            };
          }
          display();
        },
        // A late title event can arrive after the player has already renamed the campaign.
        (title) =>
          setLibrary((old) =>
            old.map((c) => (c.id === campaignId && !c.manual_title ? { ...c, title } : c)),
          ),
        () => setCostVersion((v) => v + 1),
      );
      // An earlier attempt may have saved dice before its response reached us.
      // The retry uses those dice without streaming new roll events.
      if (result === "reload" || pending || unconfirmed) {
        const saved = await refresh(campaignId);
        reply = saved.find((m) => m.role === "assistant" && m.turn_id === turn) ?? reply;
      } else {
        reply = { ...reply, status: "complete" };
        display();
      }
      if (reply.status === "complete") {
        setAnnouncement(replyReady);
        setCompleted({ game: campaignId, turn });
      }
    } catch (e) {
      handleError(e);
      if (game && !(e instanceof RequestError && e.status === 401)) {
        // A lost response can hide a successful save. Conversely the stream
        // may include words that never made it to storage. Trust only a readback.
        try {
          const saved = await refresh(game);
          if (
            saved.some(
              (m) => m.turn_id === turn && m.role === "assistant" && m.status === "complete",
            )
          ) {
            setProblem("");
            setCompleted({ game, turn });
            setAnnouncement(replyReady);
          }
        } catch (refreshError) {
          setLog(log);
          setLoadFailed(true);
          handleError(refreshError);
        }
      }
    } finally {
      setClaiming(false);
      setBusy(null);
      if (matchMedia("(pointer:fine)").matches && !document.querySelector('[role="dialog"]'))
        requestAnimationFrame(() => editor.current?.focus());
    }
  }

  async function logout() {
    setBusy("leaving");
    try {
      await api("session", { action: "logout" });
      history.replaceState(null, "", "/");
      onExit();
    } catch (e) {
      handleError(e);
      setBusy(null);
    }
  }
  function edit(s: string) {
    setDraft(s);
    drafts.current.set(draftKey, { text: s });
  }

  async function resolveCreation(settings: RuleSettings) {
    if (await rules.save(settings)) setCreationConflict(null);
  }

  const composer = (
    <div className="composer-area">
      {!active && creationConflict && (
        <div
          className="mb-3 space-y-2 rounded-xl border border-border bg-card p-3 text-left text-sm"
          role="alert"
        >
          <p>Saved rules changed before the first turn. Review them before sending your draft.</p>
          <div className="max-h-36 overflow-auto whitespace-pre-wrap wrap-anywhere text-muted-foreground">
            <p>{modeLabel(creationConflict.ruleset)}</p>
            <p>Open d20 house rules · {creationConflict.house_rules || "None"}</p>
            <p>Custom rules · {creationConflict.custom_rules || "None"}</p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button
              size="sm"
              variant="outline"
              disabled={saving || !!busy}
              onClick={() => void resolveCreation(creationConflict)}
            >
              Use saved rules
            </Button>
            <Button
              size="sm"
              disabled={saving || !!busy}
              onClick={() =>
                void resolveCreation({
                  ...rules.settings,
                  rules_revision: creationConflict.rules_revision,
                })
              }
            >
              Keep draft rules
            </Button>
          </div>
        </div>
      )}
      {settingsError && (
        <p className="error" role="alert">
          {settingsError}
        </p>
      )}
      {problem && (
        <p className="error" role="alert">
          {problem}
        </p>
      )}
      {loadFailed ? (
        <Button variant="outline" onClick={load}>
          Reconnect
        </Button>
      ) : ended ? (
        <div className="retry">
          <p>
            The adventure has ended. Your story stays here. Continuing opens a separate campaign.
          </p>
          <div className="flex flex-wrap justify-center gap-2">
            <Button disabled={!!busy || saving} onClick={() => void enter(null, library)}>
              Start a new campaign
            </Button>
            <Button
              variant="outline"
              disabled={!!busy || saving}
              onClick={() => void branch("hero")}
            >
              Continue with a new hero
            </Button>
            <Button
              variant="outline"
              disabled={!!busy || saving}
              onClick={() => void branch("safe")}
            >
              Return to last safe point
            </Button>
          </div>
        </div>
      ) : pending && !busy ? (
        <div className="retry">
          {!problem && (
            <p>
              {paused
                ? "The reply reached its length limit. Your progress is saved."
                : "This reply didn’t finish."}
            </p>
          )}
          <div className="flex flex-wrap justify-center gap-2">
            <Button variant="outline" onClick={() => void send()} disabled={saving}>
              <RotateCcw size={16} />
              {paused ? "Continue reply" : "Retry turn"}
            </Button>
            {!paused && (
              <Button variant="outline" onClick={() => void send("shorter")} disabled={saving}>
                Retry with a shorter reply
              </Button>
            )}
          </div>
        </div>
      ) : (
        <form
          className="composer"
          onSubmit={(e) => {
            e.preventDefault();
            void send();
          }}
        >
          <textarea
            ref={editor}
            rows={1}
            value={draft}
            maxLength={maxAction}
            disabled={!!busy}
            aria-label="Message the Dungeon Master"
            placeholder={
              busy === "sending"
                ? "The Dungeon Master is writing…"
                : opening
                  ? "Describe the adventure you want…"
                  : npcTurn
                    ? "Ask the Dungeon Master…"
                    : end?.successor
                      ? "Who will take up the story?"
                      : "What do you do?"
            }
            onChange={(e) => edit(e.target.value)}
            onKeyDown={(e) => {
              if (
                e.key === "Enter" &&
                !e.shiftKey &&
                !e.nativeEvent.isComposing &&
                !matchMedia("(pointer:coarse)").matches
              ) {
                e.preventDefault();
                void send();
              }
            }}
          />
          <Button
            type="submit"
            size="icon"
            className="send"
            disabled={
              !!busy || saving || (!active && !!creationConflict) || !rules.ready || !draft.trim()
            }
            aria-label="Send message"
          >
            <ArrowUp size={21} />
          </Button>
        </form>
      )}
    </div>
  );

  return (
    <div className={"game" + (collapsed ? " collapsed" : "")}>
      <Sidebar
        campaigns={library}
        active={active}
        email={email}
        drawer={drawer}
        onDrawer={setDrawer}
        disabled={!!busy || saving}
        onManage={manageCampaign}
        onSelect={(id) => {
          void enter(id, library);
        }}
        onClose={() => setCollapsed(true)}
        logout={logout}
      />
      <main className={"chat" + (opening ? " welcome" : "")}>
        <div className="sr-only" role="status" aria-live="polite" aria-atomic="true">
          {announcement}
        </div>
        <header className="chatbar">
          <Button
            size="icon"
            variant="ghost"
            className="mobile-menu"
            aria-label="Open campaigns"
            onClick={() => setDrawer(true)}
          >
            <Menu size={20} />
          </Button>
          {collapsed && (
            <Button
              size="icon"
              variant="ghost"
              className="open-sidebar"
              aria-label="Open sidebar"
              onClick={() => setCollapsed(false)}
            >
              <PanelLeftOpen size={18} />
            </Button>
          )}
          <h1>{title}</h1>
          <Button
            className="mobile-new"
            size="icon"
            variant="ghost"
            aria-label="New campaign"
            disabled={!!busy || saving}
            onClick={() => void enter(null, library)}
          >
            <SquarePen size={19} />
          </Button>
          {active && (
            <CampaignJournal
              key={"journal-" + active}
              game={active}
              onActors={onActors}
              completed={completed?.game === active ? completed.turn : undefined}
              pending={!!busy || pending || loadFailed}
              costChanged={() => setCostVersion((v) => v + 1)}
              rules={rules.settings}
              openRules={() => setPanel("rules")}
              showTurn={(turn) => {
                stick.current = false;
                document.getElementById("turn-" + turn)?.scrollIntoView({ block: "center" });
              }}
            />
          )}
          <CampaignSettings
            key={draftKey}
            panel={panel}
            setPanel={setPanel}
            ruleButton={ruleButton}
            rules={rules}
            campaigns={library}
            campaignId={active}
            costVersion={costVersion}
            model={savingModel ?? campaign?.dm_model ?? draftModel}
            saving={!!savingModel}
            disabled={claiming || busy === "loading" || busy === "leaving" || loadFailed}
            interrupted={pending && !busy}
            onChoose={chooseModel}
            error={settingsError}
          />
        </header>
        {opening ? (
          <section className="welcome-inner">
            <Crest />
            <h2>Where does your story begin?</h2>
            <p>Tell me about your hero, a world you want to explore, or just a feeling.</p>
            <Button
              ref={ruleButton}
              variant="ghost"
              size="sm"
              className="mt-3 text-primary"
              aria-haspopup="dialog"
              aria-expanded={panel === "rules"}
              onClick={() => setPanel("rules")}
            >
              <BookOpen size={16} />
              {rules.ready
                ? modeLabel(rules.settings.ruleset)
                : rules.preference === null
                  ? "Choose rules"
                  : "Loading rules…"}
              <ChevronDown size={14} />
            </Button>
            {composer}
            <div className="ideas">
              {starts.map(({ title, icon: Icon, text }) => (
                <Button
                  key={title}
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    edit(text);
                    editor.current?.focus();
                  }}
                >
                  <Icon size={15} />
                  {title}
                </Button>
              ))}
            </div>
          </section>
        ) : busy === "loading" ? (
          <div className="loading" role="status">
            Opening your adventures…
          </div>
        ) : (
          <>
            <div
              className="thread"
              ref={scroll}
              onScroll={(e) => {
                const el = e.currentTarget;
                stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 70;
                setAway(!stick.current);
              }}
            >
              <div className="transcript">
                {log.map((m) => (
                  <StoryMessage
                    key={m.turn_id + m.role}
                    message={m}
                    writing={m.status === "pending" && busy === "sending"}
                  />
                ))}
                {npcTurn && !busy && !draft.trim() && !proposal && (
                  <div className="pb-4">
                    <Button disabled={saving || !rules.ready} onClick={() => void send("combat")}>
                      Continue combat
                    </Button>
                  </div>
                )}
                {proposal && (
                  <div className="flex flex-wrap gap-2 pb-4">
                    <Button disabled={!!busy || saving} onClick={() => void send("switch")}>
                      Switch to {modeLabel(proposal)} and continue
                    </Button>
                    <Button
                      variant="outline"
                      disabled={!!busy || saving}
                      onClick={() => void send("keep")}
                    >
                      Keep {modeLabel(rules.settings.ruleset)} and continue
                    </Button>
                  </div>
                )}
              </div>
            </div>
            <div className="dock">
              {away && (
                <Button variant="outline" size="icon" aria-label="Jump to latest" onClick={bottom}>
                  <ArrowDown size={18} />
                </Button>
              )}
              {composer}
            </div>
          </>
        )}
      </main>
    </div>
  );
}
