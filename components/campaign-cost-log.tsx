import { useEffect, useState } from "react";
import { ChevronDown, Download } from "lucide-react";
import { api } from "@/lib/client";
import { displayCost, type CampaignCost } from "@/lib/costs";
import { models } from "@/lib/models";

const empty: CampaignCost = { estimated_usd: 0, incomplete: false, request_count: 0, recent: [] };

export function useCampaignCost(campaignId: string | null, version: number, interrupted: boolean) {
  const [cost, setCost] = useState<CampaignCost | null | undefined>(campaignId ? undefined : empty);

  // Radix mounts this content only while the panel is open.
  useEffect(() => {
    if (!campaignId) return;
    let current = true;
    // A dropped stream can leave the server finishing the request. Recheck
    // only while this interrupted campaign's spending panel stays open.
    const delays = interrupted ? [1500, 5000, 15000, 90000] : [];
    let timer: ReturnType<typeof setTimeout>;
    async function refresh() {
      const data = await api<CampaignCost>("campaigns/" + campaignId + "/cost").catch(() => null);
      if (!current) return;
      setCost(data);
      const delay = delays.shift();
      if (delay) timer = setTimeout(refresh, delay);
    }
    void refresh();
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [campaignId, version, interrupted]);
  return cost;
}

export function CampaignCostLog({
  campaignId,
  cost,
}: {
  campaignId: string | null;
  cost: CampaignCost | null | undefined;
}) {
  const amount = cost && !cost.request_count && !cost.incomplete ? 0 : cost?.estimated_usd;
  return (
    <section
      aria-label="Campaign spending"
      className="border-b border-border bg-black/10 px-5 py-3"
    >
      <div className="flex items-baseline justify-between gap-2 text-sm" aria-live="polite">
        <span>Estimated campaign cost</span>
        <span className="font-semibold text-primary tabular-nums">
          {cost === undefined ? "…" : cost === null ? "Unavailable" : displayCost(amount ?? null)}
        </span>
      </div>
      {cost?.incomplete && (
        <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
          {cost.estimated_usd === null
            ? "No cost data for past requests."
            : "Partial total. Some requests have no cost data."}
        </p>
      )}
      {cost && cost.request_count > 0 && (
        <details className="group mt-1.5 text-xs">
          <summary className="flex w-fit list-none items-center gap-1.5 text-muted-foreground hover:text-foreground">
            <ChevronDown
              size={14}
              className="-rotate-90 transition-transform group-open:rotate-0"
            />
            Cost log · {cost.request_count.toLocaleString("en-US")}{" "}
            {cost.request_count === 1 ? "request" : "requests"}
          </summary>
          <div className="mt-3 flex items-center justify-between gap-2">
            <span className="text-muted-foreground">
              {cost.request_count > 5 ? "Last 5 requests" : "Newest first"}
            </span>
            <a
              href={"/api/campaigns/" + campaignId + "/cost?format=csv"}
              download
              className="flex items-center gap-1.5 py-1 text-primary hover:underline"
            >
              <Download size={13} /> Download full CSV
            </a>
          </div>
          <ol className="divide-y divide-border tabular-nums">
            {cost.recent.map((entry) => (
              <li key={entry.id} className="py-2 last:pb-0">
                <div className="flex items-center justify-between gap-1">
                  <span>
                    {models[entry.model].name} ·{" "}
                    {
                      {
                        dm: "DM",
                        title: "Title",
                        journal: "Journal",
                        reconstruction: "Reconstruction",
                      }[entry.task]
                    }
                  </span>
                  <span>{displayCost(entry.estimated_usd)}</span>
                </div>
                <div className="mt-1 text-muted-foreground">
                  {entry.input_tokens === null ? (
                    "Usage unavailable"
                  ) : (
                    <>
                      {entry.input_tokens.toLocaleString("en-US")} in ·{" "}
                      {entry.cached_tokens?.toLocaleString("en-US")} cached ·{" "}
                      {entry.output_tokens?.toLocaleString("en-US")} out
                    </>
                  )}
                </div>
              </li>
            ))}
          </ol>
        </details>
      )}
    </section>
  );
}
