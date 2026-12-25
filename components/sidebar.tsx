import { BookOpen, LogOut, PanelLeftClose, SquarePen, X } from "lucide-react";
import * as Dialog from "@radix-ui/react-dialog";
import type { Campaign } from "@/lib/types";
import { Button } from "./ui/button";
import { Die } from "./mark";
import { CampaignActions, type ManageCampaign } from "./campaign-actions";

type Props = {
  campaigns: Campaign[];
  active: string | null;
  email: string;
  disabled: boolean;
  drawer: boolean;
  onDrawer: (open: boolean) => void;
  onSelect: (id: string | null) => void;
  onManage: ManageCampaign;
  onClose: () => void;
  logout: () => void;
};

export function Sidebar({
  campaigns,
  active,
  email,
  disabled,
  drawer,
  onDrawer,
  onSelect,
  onManage,
  onClose,
  logout,
}: Props) {
  function menu(mobile: boolean) {
    const Close = mobile ? X : PanelLeftClose;
    return (
      <>
        <div className="brand">
          <Die size={30} />
          Mistlock
          <Button
            size="icon"
            variant="ghost"
            aria-label="Close sidebar"
            onClick={() => (mobile ? onDrawer(false) : onClose())}
          >
            <Close size={18} />
          </Button>
        </div>
        <Button
          className="new"
          variant="outline"
          disabled={disabled}
          onClick={() => onSelect(null)}
        >
          <SquarePen size={17} /> New campaign
        </Button>
        <nav aria-label="Saved campaigns">
          <h2>Campaigns</h2>
          {!campaigns.length && <p>Your adventures will appear here.</p>}
          {campaigns.map((c) => (
            <div className="campaign-row" key={c.id}>
              <button
                type="button"
                disabled={disabled}
                className="campaign-link"
                title={c.title}
                aria-current={active === c.id ? "page" : undefined}
                onClick={() => onSelect(c.id)}
              >
                <BookOpen size={16} />
                <span>{c.title}</span>
              </button>
              <CampaignActions campaign={c} disabled={disabled} onManage={onManage} />
            </div>
          ))}
        </nav>
        <footer>
          <span className="avatar">{email[0].toUpperCase()}</span>
          <span title={email}>{email}</span>
          <Button
            size="icon"
            aria-label="Sign out"
            title="Sign out"
            variant="ghost"
            disabled={disabled}
            onClick={logout}
          >
            <LogOut size={17} />
          </Button>
        </footer>
      </>
    );
  }
  return (
    <>
      <aside className="sidebar desktop">{menu(false)}</aside>
      <Dialog.Root open={drawer} onOpenChange={onDrawer}>
        <Dialog.Portal>
          <Dialog.Overlay className="overlay" />
          <Dialog.Content className="sidebar drawer" aria-describedby={undefined}>
            <Dialog.Title className="sr-only">Campaigns</Dialog.Title>
            {menu(true)}
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    </>
  );
}
