import { useRef, useState, type RefObject } from "react";
import { ArrowLeft, BookOpen, ChevronRight, Settings, X } from "lucide-react";
import { modeLabel } from "@/lib/rules";
import type { Campaign } from "@/lib/types";
import type { Rules } from "./use-rules";
import { RulePanel, type RuleDraft } from "./rule-panel";
import { CampaignCostLog, useCampaignCost } from "./campaign-cost-log";
import { displayRate, exampleTurn, minSampleTurns, breakMinutes } from "@/lib/costs";
import { models, type Model } from "@/lib/models";
import { Button } from "./ui/button";
import { Popover, PopoverClose, PopoverContent, PopoverTrigger } from "./ui/popover";

type SettingsProps = {
  panel: "main" | "rules" | null;
  setPanel: (panel: "main" | "rules" | null) => void;
  ruleButton: RefObject<HTMLButtonElement | null>;
  rules: Rules;
  campaigns: Campaign[];
  campaignId: string | null;
  costVersion: number;
  model: Model;
  onChoose: (next: Model) => void;
  saving: boolean;
  disabled: boolean;
  error: string;
  interrupted: boolean;
};

export function CampaignSettings(props: SettingsProps) {
  const { model, disabled, panel, setPanel, rules, campaigns, campaignId } = props;
  const [editing, setEditing] = useState<RuleDraft | null>(null);
  const fromLabel = useRef(false);
  return (
    <Popover open={!!panel} onOpenChange={(open) => setPanel(open ? "main" : null)}>
      <PopoverTrigger asChild>
        <Button
          size="icon"
          variant="ghost"
          className="data-[state=open]:bg-muted data-[state=open]:text-primary"
          aria-label="Campaign settings"
          title={"Campaign settings · " + models[model].name}
          disabled={disabled}
        >
          <Settings size={20} />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        onOpenAutoFocus={() => {
          fromLabel.current = document.activeElement === props.ruleButton.current;
        }}
        onCloseAutoFocus={(event) => {
          if (fromLabel.current && props.ruleButton.current) {
            event.preventDefault();
            props.ruleButton.current.focus();
          }
        }}
        align="end"
        collisionPadding={10}
        aria-labelledby="campaign-settings"
        className="w-[min(372px,calc(100vw-20px))]"
      >
        <div className="sticky top-0 z-10 flex items-center gap-1 border-b border-border bg-card p-2">
          {panel === "rules" && (
            <Button
              size="icon"
              variant="ghost"
              aria-label="Back to campaign settings"
              onClick={() => setPanel("main")}
            >
              <ArrowLeft size={17} />
            </Button>
          )}
          <h2 id="campaign-settings" className="mr-auto ml-2 text-base font-semibold">
            {panel === "rules" ? "RPG ruleset" : "Campaign settings"}
          </h2>
          <PopoverClose asChild>
            <Button size="icon" variant="ghost" aria-label="Close settings">
              <X size={17} />
            </Button>
          </PopoverClose>
        </div>
        {panel === "rules" ? (
          <RulePanel
            rules={rules}
            campaigns={campaigns.filter((c) => c.id !== campaignId)}
            editing={editing}
            setEditing={setEditing}
          />
        ) : (
          <SettingsBody {...props} />
        )}
      </PopoverContent>
    </Popover>
  );
}

function SettingsBody({
  rules,
  setPanel,
  campaignId,
  costVersion,
  model,
  onChoose,
  saving,
  disabled,
  error,
  interrupted,
}: SettingsProps) {
  const cost = useCampaignCost(campaignId, costVersion, interrupted);
  const rates = cost?.play?.perTurn ?? exampleTurn;
  const pace = cost?.play?.turnsPerHour ?? null;
  return (
    <>
      <div className="border-b border-border p-2">
        <Button
          variant="ghost"
          className="w-full justify-start px-3 text-foreground"
          onClick={() => setPanel("rules")}
        >
          <BookOpen size={16} className="text-primary" /> RPG ruleset
          <span className="ml-auto text-right text-xs text-primary">
            {rules.ready ? modeLabel(rules.settings.ruleset) : "Choose rules"}
          </span>
          <ChevronRight size={15} />
        </Button>
      </div>
      <CampaignCostLog campaignId={campaignId} cost={cost} />
      <div className="px-3 pt-4 pb-3">
        <fieldset disabled={saving || disabled}>
          <legend className="px-2 text-sm font-medium">Dungeon Master model</legend>
          <p
            id="model-estimates"
            className="mt-1 mb-3 px-2 text-xs leading-relaxed text-muted-foreground"
          >
            {cost === undefined
              ? "Loading estimates…"
              : cost === null
                ? "Couldn’t load estimates. Reopen settings to try again."
                : pace !== null
                  ? `Your recent pace is about ${Math.round(pace)} turns per hour. Breaks of ${breakMinutes}+ minutes are excluded.`
                  : cost?.play
                    ? `Estimated cost per turn until we can measure your pace. Breaks of ${breakMinutes}+ minutes are excluded.`
                    : `Example cost per turn. Play at least ${minSampleTurns} turns to see estimates based on your pace.`}
          </p>
          {(Object.keys(models) as Model[]).map((id) => {
            const { name } = models[id];
            return (
              <label
                key={id}
                className="flex min-h-11 cursor-pointer items-center gap-2.5 rounded-xl border border-transparent px-2.5 text-sm hover:bg-muted has-checked:border-primary/30 has-checked:bg-primary/10 has-checked:text-primary"
              >
                <input
                  type="radio"
                  name="dm-model"
                  aria-label={name}
                  aria-describedby={`price-${id} model-estimates`}
                  value={id}
                  className="size-4 shrink-0 cursor-pointer accent-primary"
                  checked={id === model}
                  onChange={() => onChoose(id)}
                />
                {name}
                <small
                  id={`price-${id}`}
                  className="ml-auto text-xs whitespace-nowrap text-muted-foreground tabular-nums"
                >
                  {cost === undefined ? "…" : cost === null ? "—" : displayRate(rates[id], pace)}
                </small>
              </label>
            );
          })}
        </fieldset>
        <p
          role="status"
          className="mt-3 border-t border-border px-2 pt-3 pb-1 text-xs leading-relaxed text-muted-foreground"
        >
          {error ||
            (saving
              ? "Saving…"
              : interrupted
                ? "Retries keep the original model. Your choice applies to the next new turn."
                : models[model].name + " will run the next turn.")}
        </p>
      </div>
    </>
  );
}
