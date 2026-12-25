import { useRef, useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { Ellipsis, Pencil, Trash2 } from "lucide-react";
import { explain } from "@/lib/client";
import { campaignName, maxTitle, type Campaign } from "@/lib/types";
import { Button } from "./ui/button";
import { Input } from "./ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "./ui/popover";

export type ManageCampaign = (
  id: string,
  change: { action: "rename"; title: string } | { action: "delete" },
) => Promise<void>;

export function CampaignActions({
  campaign,
  disabled,
  onManage,
}: {
  campaign: Campaign;
  disabled: boolean;
  onManage: ManageCampaign;
}) {
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<"rename" | "delete" | null>(null);
  const [name, setName] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const trigger = useRef<HTMLButtonElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const renaming = mode === "rename";
  const title = campaignName(name);

  function begin(action: "rename" | "delete") {
    setOpen(false);
    setName(campaign.title);
    setError("");
    setMode(action);
  }

  async function submit() {
    if (!mode || saving || disabled || (renaming && !title)) return;
    setSaving(true);
    setError("");
    try {
      if (mode === "delete") await onManage(campaign.id, { action: "delete" });
      else if (title) await onManage(campaign.id, { action: "rename", title });
      setMode(null);
    } catch (e) {
      setError(explain(e));
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button
            ref={trigger}
            size="icon"
            variant="ghost"
            disabled={disabled}
            className="campaign-options"
            title="Campaign options"
            aria-label={"Campaign options for " + campaign.title}
          >
            <Ellipsis size={18} />
          </Button>
        </PopoverTrigger>
        <PopoverContent
          align="end"
          sideOffset={3}
          collisionPadding={8}
          className="w-44 rounded-xl p-1.5"
          aria-label="Campaign options"
          onCloseAutoFocus={(event) => {
            if (mode) event.preventDefault();
          }}
        >
          <Button
            variant="ghost"
            className="w-full justify-start gap-3 px-3 text-foreground"
            onClick={() => begin("rename")}
          >
            <Pencil size={16} /> Rename
          </Button>
          <Button
            variant="ghost"
            className="w-full justify-start gap-3 px-3 text-[#ffa7a1] hover:bg-red-400/10 hover:text-[#ffbab4]"
            onClick={() => begin("delete")}
          >
            <Trash2 size={16} /> Delete
          </Button>
        </PopoverContent>
      </Popover>
      <Dialog.Root
        open={mode !== null}
        onOpenChange={(next) => {
          if (!next && !saving) setMode(null);
        }}
      >
        <Dialog.Portal>
          <Dialog.Overlay className="fixed inset-0 z-[60] bg-black/60" />
          <Dialog.Content
            className="fixed top-1/2 left-1/2 z-[61] max-h-[90dvh] w-[min(420px,calc(100vw-32px))] -translate-x-1/2 -translate-y-1/2 overflow-auto rounded-2xl border border-border bg-card p-6 text-foreground shadow-2xl outline-none"
            onOpenAutoFocus={(event) => {
              if (input.current) {
                event.preventDefault();
                input.current.focus();
                input.current.select();
              }
            }}
            onCloseAutoFocus={(event) => {
              event.preventDefault();
              trigger.current?.focus();
            }}
          >
            <Dialog.Title className="text-lg font-semibold">
              {renaming ? "Rename campaign" : "Delete campaign?"}
            </Dialog.Title>
            <Dialog.Description className="mt-2 text-sm leading-relaxed text-muted-foreground [overflow-wrap:anywhere]">
              {renaming ? (
                "Choose a new name for this adventure."
              ) : (
                <>
                  This permanently deletes{" "}
                  <strong className="font-medium text-foreground">“{campaign.title}”</strong> and
                  its entire conversation. You can’t undo this.
                </>
              )}
            </Dialog.Description>
            <form
              onSubmit={(event) => {
                event.preventDefault();
                void submit();
              }}
            >
              {renaming ? (
                <Input
                  ref={input}
                  className="mt-4 bg-black/10"
                  aria-label="Campaign name"
                  value={name}
                  maxLength={maxTitle}
                  required
                  disabled={saving}
                  onChange={(e) => setName(e.target.value)}
                />
              ) : (
                <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
                  Usage records remain in the project spending log without the campaign name or
                  story.
                </p>
              )}
              {error && (
                <p className="error" role="alert">
                  {error}
                </p>
              )}
              <div className="mt-6 flex flex-wrap justify-end gap-2">
                <Dialog.Close asChild>
                  <Button variant="ghost" disabled={saving}>
                    Cancel
                  </Button>
                </Dialog.Close>
                <Button
                  type="submit"
                  disabled={saving || disabled || (renaming && !title)}
                  className={
                    renaming ? undefined : "bg-[#ffaaa4] text-[#34130f] hover:bg-[#ffc0bb]"
                  }
                >
                  {renaming
                    ? saving
                      ? "Saving…"
                      : "Save"
                    : saving
                      ? "Deleting…"
                      : "Delete campaign"}
                </Button>
              </div>
            </form>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    </>
  );
}
