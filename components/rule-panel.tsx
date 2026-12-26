import { useEffect, useState } from "react";
import { Check, Copy, PencilLine } from "lucide-react";
import { api } from "@/lib/client";
import {
  groupFor,
  maxRules,
  modeLabel,
  modes,
  validRules,
  type Group,
  type Mode,
} from "@/lib/rules";
import type { Campaign } from "@/lib/types";
import type { Rules } from "./use-rules";
import { Button } from "./ui/button";
import { NativeSelect } from "./ui/native-select";
import { Textarea } from "./ui/textarea";

const groups = { house_rules: "Open d20 house rules", custom_rules: "Custom rules" };
const choices = [
  ["d20", "Open d20", "Fifth edition rules from SRD 5.2.1."],
  ["story", "No rules", "Pure storytelling without dice or stats."],
  ["player", "Custom rules", "Make your own rules during play."],
] as const;
const custom = {
  player: "Only you can introduce a rule.",
  suggest: "You approve each suggested rule before it applies.",
  dm: "The DM can invent a rule and use it immediately.",
};
const optionStyle =
  "border border-transparent text-foreground aria-pressed:border-primary/45 aria-pressed:bg-primary/10 aria-pressed:text-primary";

export type RuleDraft = { group: Group; text: string; original: string };
type Props = {
  campaigns: Campaign[];
  rules: Rules;
  editing: RuleDraft | null;
  setEditing: (value: RuleDraft | null) => void;
};

export function RulePanel(props: Props) {
  const { rules, editing, setEditing } = props;
  const { settings, preference, ready, saving, locked, save, error } = rules;
  const [account, setAccount] = useState(false);
  const selected = account ? preference : ready ? settings.ruleset : null;
  const isCustom = selected && groupFor(selected) === "custom_rules";
  const disabled = saving || (account ? preference === undefined : locked);
  function choose(mode: Mode) {
    if (mode !== selected) void save(account ? mode : { ...settings, ruleset: mode });
  }
  if (editing) return <RulesEditor {...props} editing={editing} />;
  return (
    <div className="space-y-3 p-3 text-sm">
      <div className="grid grid-cols-2 rounded-xl bg-background p-1">
        {["This campaign", "Account default"].map((label, i) => (
          <Button
            key={label}
            variant="ghost"
            size="sm"
            className="px-1 text-xs aria-pressed:bg-muted aria-pressed:text-foreground"
            aria-pressed={account === !!i}
            onClick={() => setAccount(!!i)}
          >
            {label}
          </Button>
        ))}
      </div>
      {preference === null && (
        <div role="alert" className="px-1 text-xs text-primary">
          Couldn’t load your default. Choose a mode or{" "}
          <Button
            variant="ghost"
            size="sm"
            className="min-h-0 px-0 text-xs text-primary underline"
            onClick={rules.retry}
          >
            retry
          </Button>
          .
        </div>
      )}
      <p className="px-1 text-xs leading-relaxed text-muted-foreground">
        {account
          ? "Applies to new campaigns. Each starts with an empty rules list."
          : locked
            ? "Finish this turn before changing campaign rules."
            : "Applies to the next turn in this campaign."}
      </p>
      <div className="space-y-1">
        {choices.map(([mode, title, description]) => (
          <Button
            key={mode}
            disabled={disabled}
            variant="ghost"
            aria-label={title}
            aria-pressed={mode === "player" ? !!isCustom : mode === selected}
            onClick={() => choose(mode === "player" && isCustom ? selected : mode)}
            className={optionStyle + " group w-full justify-between px-2.5 py-2 text-left"}
          >
            <span>
              {title}
              <span className="mt-0.5 block text-xs font-normal text-muted-foreground">
                {description}
              </span>
            </span>
            <Check size={16} className="invisible group-aria-pressed:visible" />
          </Button>
        ))}
      </div>
      {isCustom && (
        <div className="space-y-2" role="group" aria-label="Who introduces new rules?">
          <p className="px-1 text-sm font-medium">Who introduces new rules?</p>
          <div className="grid grid-cols-3 gap-1">
            {(Object.keys(custom) as (keyof typeof custom)[]).map((mode) => (
              <Button
                key={mode}
                variant="outline"
                size="sm"
                className={optionStyle + " border-border px-1 text-xs"}
                aria-pressed={selected === mode}
                disabled={disabled}
                onClick={() => choose(mode)}
              >
                {modes[mode]}
              </Button>
            ))}
          </div>
          <p className="px-1 text-xs text-muted-foreground">
            {custom[selected as keyof typeof custom]}
          </p>
        </div>
      )}
      {!account && ready && (
        <div className="space-y-1 border-t border-border pt-2">
          {(Object.keys(groups) as Group[]).map((group) => (
            <Button
              key={group}
              onClick={() =>
                setEditing({ group, text: settings[group], original: settings[group] })
              }
              variant="ghost"
              aria-label={"Edit " + groups[group]}
              className="w-full justify-start px-2 text-foreground"
            >
              <PencilLine size={15} className="text-primary" />
              {groups[group]}
              <span className="ml-auto text-xs text-muted-foreground">
                {groupFor(settings.ruleset) === group ? "Active" : "Paused"}
              </span>
            </Button>
          ))}
        </div>
      )}
      <div role="status" className="space-y-1.5 border-t border-border px-1 pt-3 text-xs">
        {error && (
          <p role="alert" className="text-primary">
            {error}
          </p>
        )}
        {saving && <p>Saving…</p>}
        <p className="flex justify-between gap-2 text-muted-foreground">
          This campaign{" "}
          <span className="text-right font-medium text-foreground">
            {ready ? modeLabel(settings.ruleset) : "Choose rules"}
          </span>
        </p>
        <p className="flex justify-between gap-2 text-muted-foreground">
          New campaigns{" "}
          <span className="text-right font-medium text-foreground">
            {preference
              ? modeLabel(preference)
              : preference === undefined
                ? "Loading…"
                : "Unavailable"}
          </span>
        </p>
      </div>
      {selected === "d20" && (
        <details className="px-1 text-xs leading-relaxed text-muted-foreground">
          <summary>Open d20 attribution</summary>
          <p className="mt-2">
            This work includes material from the{" "}
            <a
              className="underline"
              href="https://www.dndbeyond.com/srd"
              target="_blank"
              rel="noreferrer"
            >
              System Reference Document 5.2.1
            </a>{" "}
            (“SRD 5.2.1”) by Wizards of the Coast LLC. The SRD 5.2.1 is licensed under the{" "}
            <a
              className="underline"
              href="https://creativecommons.org/licenses/by/4.0/legalcode"
              target="_blank"
              rel="noreferrer"
            >
              Creative Commons Attribution 4.0 International License
            </a>
            . Mistlock adapts the rules for solo play.
          </p>
        </details>
      )}
    </div>
  );
}

function RulesEditor({ campaigns, rules, editing, setEditing }: Props & { editing: RuleDraft }) {
  const { settings, saving, locked, save, error } = rules;
  const { group, text, original } = editing;
  const [source, setSource] = useState("");
  const [preview, setPreview] = useState<string | null>();
  useEffect(() => {
    if (!source) return;
    let active = true;
    api<Record<Group, string>>("campaigns/" + source + "/rules?group=" + group)
      .then((result) => {
        if (active) setPreview(result[group]);
      })
      .catch(() => {
        if (active) setPreview(null);
      });
    return () => {
      active = false;
    };
  }, [source, group]);
  const combined = [text, preview].filter(Boolean).join("\n");
  const conflict = settings[group] !== original;
  return (
    <div className="space-y-3 p-4 text-sm">
      <label htmlFor="campaign-rules" className="block font-medium">
        {groups[group]}
      </label>
      <p className="text-xs leading-relaxed text-muted-foreground">
        {locked
          ? "Finish this turn before editing."
          : "You and the DM use this list. Changes apply after you save."}
      </p>
      {conflict && (
        <div role="alert" className="space-y-2 rounded-xl bg-background p-3 text-xs">
          <p className="text-primary">Saved rules changed. Review them alongside your draft.</p>
          <p className="max-h-36 overflow-auto whitespace-pre-wrap wrap-anywhere">
            {settings[group] || "The list is empty."}
          </p>
          <Button
            size="sm"
            variant="outline"
            onClick={() => setEditing({ ...editing, original: settings[group] })}
          >
            Keep my draft
          </Button>
        </div>
      )}
      <Textarea
        id="campaign-rules"
        rows={6}
        value={text}
        disabled={locked || saving}
        onChange={(event) => setEditing({ ...editing, text: event.target.value })}
        placeholder="Add a rule…"
      />
      <p className="text-right text-xs text-muted-foreground">
        {Array.from(text).length.toLocaleString("en-US")} / 4,000
      </p>
      {!validRules(text) && (
        <p role="alert" className="text-xs text-primary">
          Use up to {maxRules} characters of plain text.
        </p>
      )}
      {campaigns.length > 0 && (
        <div className="space-y-2">
          <label htmlFor="rule-source" className="flex items-center gap-2">
            <Copy size={15} />
            Copy from campaign
          </label>
          <NativeSelect
            id="rule-source"
            disabled={locked || saving}
            value={source}
            onChange={(e) => {
              setPreview(undefined);
              setSource(e.target.value);
            }}
          >
            <option value="">Choose a campaign…</option>
            {campaigns.map((c) => (
              <option key={c.id} value={c.id}>
                {c.title}
              </option>
            ))}
          </NativeSelect>
          {source && (
            <div className="space-y-2 rounded-xl bg-background p-3 text-xs" aria-live="polite">
              <p className="max-h-36 overflow-auto whitespace-pre-wrap wrap-anywhere">
                {preview === undefined
                  ? "Loading…"
                  : preview === null
                    ? "Couldn’t load these rules. Choose another campaign."
                    : preview || "No saved rules in this group."}
              </p>
              {preview && (
                <>
                  {!validRules(combined) && (
                    <p className="text-primary">
                      This would exceed 4,000 characters. Shorten your draft first.
                    </p>
                  )}
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={locked || saving || !validRules(combined)}
                    onClick={() => {
                      setEditing({ ...editing, text: combined });
                      setSource("");
                    }}
                  >
                    Add to draft
                  </Button>
                </>
              )}
            </div>
          )}
        </div>
      )}
      {error && (
        <p role="alert" className="text-xs text-primary">
          {error}
        </p>
      )}
      <div className="flex justify-end gap-2 border-t border-border pt-3">
        <Button disabled={saving} variant="ghost" onClick={() => setEditing(null)}>
          Discard
        </Button>
        <Button
          disabled={saving || locked || conflict || !validRules(text)}
          onClick={async () => {
            if (await save({ ...settings, [group]: text })) setEditing(null);
          }}
        >
          Save rules
        </Button>
      </div>
    </div>
  );
}
