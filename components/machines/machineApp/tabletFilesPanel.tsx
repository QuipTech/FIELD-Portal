"use client";

import { useEffect, useState } from "react";
import { Icon } from "@/components/icons/icon";
import { ReceivedFromTablet } from "./receivedFromTablet";
import { SendToTablet } from "./sendToTablet";
import { useTabletDocuments } from "./useTabletDocuments";

type FilesTab = "send" | "received";

// How long a new arrival stays highlighted once its tab is on screen.
const FRESH_SHOWN_MS = 6000;

interface TabletFilesPanelProps {
  machineId: string;
  canSend: boolean;
  canReceive: boolean;
  // Whether the panel is on screen; files from the tablet are only looked for then.
  open?: boolean;
  // Files dropped elsewhere in the window: shown on the Send tab.
  incoming?: File[] | null;
}

// Files between the Portal and the machine's tablet: Send (Portal to tablet)
// and Received (tablet to Portal) as two tabs. Both stay mounted, so chosen
// files and a running upload survive a switch of tab.
export const TabletFilesPanel = ({ machineId, canSend, canReceive, open = true, incoming }: TabletFilesPanelProps) => {
  const [tab, setTab] = useState<FilesTab>(canSend ? "send" : "received");
  const received = useTabletDocuments(machineId, canReceive, canReceive && open);
  const { freshIds, acknowledge } = received;

  useEffect(() => {
    if (incoming?.length && canSend) setTab("send");
  }, [incoming, canSend]);

  useEffect(() => {
    if (!open || tab !== "received" || freshIds.size === 0) return;
    const timer = setTimeout(acknowledge, FRESH_SHOWN_MS);
    return () => clearTimeout(timer);
  }, [open, tab, freshIds, acknowledge]);

  const tabs: { id: FilesTab; label: string; icon: "upload" | "download"; badge: number }[] = [];
  if (canSend) tabs.push({ id: "send", label: "Send to tablet", icon: "upload", badge: 0 });
  if (canReceive) tabs.push({ id: "received", label: "From the tablet", icon: "download", badge: tab === "received" ? 0 : freshIds.size });

  return (
    <div className="flex w-full flex-col gap-3">
      {tabs.length > 1 && (
        <div role="tablist" aria-label="Files" className="grid grid-cols-2 gap-1 rounded-lg bg-fillGray p-1">
          {tabs.map((item) => (
            <button
              key={item.id}
              type="button"
              role="tab"
              id={`files-tab-${item.id}`}
              aria-selected={tab === item.id}
              aria-controls={`files-panel-${item.id}`}
              onClick={() => setTab(item.id)}
              className={`flex items-center justify-center gap-1.5 rounded-md px-2 py-1.5 text-sm transition-colors ${
                tab === item.id ? "bg-surface font-medium text-ink shadow-sm" : "text-bodyGray hover:text-ink"
              }`}
            >
              <Icon name={item.icon} className="h-3.5 w-3.5" />
              {item.label}
              {item.badge > 0 && (
                <span
                  aria-label={`${item.badge} new`}
                  className="flex h-4 min-w-4 items-center justify-center rounded-full bg-primary px-1 text-[10px] font-medium text-white"
                >
                  {item.badge}
                </span>
              )}
            </button>
          ))}
        </div>
      )}
      {canSend && (
        <div role="tabpanel" id="files-panel-send" aria-labelledby="files-tab-send" hidden={tab !== "send"}>
          <SendToTablet machineId={machineId} incoming={incoming} />
        </div>
      )}
      {canReceive && (
        <div role="tabpanel" id="files-panel-received" aria-labelledby="files-tab-received" hidden={tab !== "received"}>
          <ReceivedFromTablet
            files={received.files}
            isLoading={received.isLoading}
            error={received.error}
            freshIds={received.freshIds}
            onRefresh={() => void received.refresh()}
          />
        </div>
      )}
    </div>
  );
};
