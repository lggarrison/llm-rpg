import { useEffect, useState } from "react";
import { api, explain, request, RequestError } from "@/lib/client";
import { emptyRules, groupFor, type Mode, type RuleSettings } from "@/lib/rules";
import type { StreamEvent } from "@/lib/types";

export function loadRules(id: string) {
  return api<RuleSettings>("campaigns/" + id + "/rules");
}

export async function saveRules(id: string, settings: RuleSettings): Promise<RuleSettings> {
  const response = await request("campaigns/" + id + "/rules", settings, "PATCH");
  return response.json();
}

export function useRules(
  active: string | null,
  locked: boolean,
  refresh: () => Promise<void>,
  onExit: () => void,
) {
  const [preference, setPreference] = useState<Mode | null>();
  const [reload, setReload] = useState(0);
  const [saved, setSaved] = useState<RuleSettings>(emptyRules);
  const [draft, setDraft] = useState<RuleSettings | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let current = true;
    setError("");
    setPreference(undefined);
    api<Mode>("preferences")
      .then((mode) => {
        if (current) setPreference(mode);
      })
      .catch((e) => {
        if (!current) return;
        if (e instanceof RequestError && e.status === 401) onExit();
        else setPreference(null);
      });
    return () => {
      current = false;
    };
  }, [active, reload]);

  const settings = active ? saved : (draft ?? { ...emptyRules, ruleset: preference ?? "d20" });
  const ready = !!(active || draft || preference);

  async function save(next: RuleSettings | Mode) {
    setError("");
    if (saving || (typeof next !== "string" && locked)) return false;
    setSaving(true);
    try {
      if (typeof next === "string") {
        setPreference(await api<Mode>("preferences", { default_ruleset: next }));
      } else if (active) {
        setSaved(await saveRules(active, next));
      } else {
        setDraft(next);
      }
      return true;
    } catch (e) {
      if (e instanceof RequestError && e.status === 401) onExit();
      else {
        setError(explain(e));
        if (e instanceof RequestError && e.status === 409)
          await refresh().catch(() => setError("Couldn’t refresh the campaign. Try saving again."));
      }
      return false;
    } finally {
      setSaving(false);
    }
  }
  function committed(event: Extract<StreamEvent, { type: "rules" }>) {
    setSaved((old) => {
      const group = groupFor(event.mode);
      return {
        ...old,
        ruleset: event.mode,
        rules_revision: event.revision + Number(event.text !== null),
        ...(group && event.text !== null && { [group]: event.text }),
      };
    });
  }
  return {
    settings,
    ready,
    saving,
    error,
    locked,
    preference,
    save,
    setSaved,
    committed,
    clearDraft: () => setDraft(null),
    retry: () => {
      setPreference(undefined);
      setReload((r) => r + 1);
    },
  };
}
export type Rules = ReturnType<typeof useRules>;
