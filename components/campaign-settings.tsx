import { Settings, X } from "lucide-react";
import { CampaignCostLog, useCampaignCost } from "./campaign-cost-log";
import { displayRate, exampleTurn, minSampleTurns, breakMinutes } from "@/lib/costs";
import { models, type Model } from "@/lib/models";
import { Button } from "./ui/button";
import { Popover, PopoverClose, PopoverContent, PopoverTrigger } from "./ui/popover";

type SettingsProps = {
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
  const { model, disabled } = props;
  return (
    <Popover>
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
        align="end"
        collisionPadding={10}
        aria-labelledby="campaign-settings"
        className="w-[min(350px,calc(100vw-20px))]"
      >
        <div className="flex items-center justify-between border-b border-border py-2 pr-2 pl-5">
          <h2 id="campaign-settings" className="text-base font-semibold">
            Campaign settings
          </h2>
          <PopoverClose asChild>
            <Button size="icon" variant="ghost" aria-label="Close settings">
              <X size={17} />
            </Button>
          </PopoverClose>
        </div>
        <SettingsBody {...props} />
      </PopoverContent>
    </Popover>
  );
}

function SettingsBody({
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
