"use client";

import { useRouter } from "next/navigation";
import { Icon } from "@/components/icons/icon";
import { LinkButton } from "@/components/ui/linkButton";
import { TopBar } from "@/components/shell/topBar";
import { PermissionButton } from "@/components/auth/permissionButton";
import { PERMISSIONS } from "@/lib/auth/permissionCodes";
import { buildAssistantHref } from "@/lib/machineDetail/assistantHref";
import type { Machine } from "@/lib/types/machine";
import type { OperatingStatus } from "@/lib/types/machineFleet";
import { MachineStatusSelect } from "./machineStatusSelect";

interface MachineDetailHeaderProps {
  machine: Machine;
  onStatusChange: (status: OperatingStatus) => Promise<void>;
}

// The app's top bar (notifications, theme, account menu) with the way back
// to the list and this machine's actions.
export const MachineDetailHeader = ({ machine, onStatusChange }: MachineDetailHeaderProps) => {
  const router = useRouter();

  return (
    <TopBar
      actions={
        <>
          {/* A shared machine's status is its owner's to set. */}
          {!machine.isShared && <MachineStatusSelect status={machine.status} onChange={onStatusChange} />}
          <PermissionButton
            permission={PERMISSIONS.useAiAssistant}
            variant="primary"
            onClick={() => router.push(buildAssistantHref(machine.id))}
          >
            <Icon name="spark" />
            Ask AI about this
          </PermissionButton>
        </>
      }
    >
      <LinkButton href="/machines" variant="ghost">Back</LinkButton>
      <span className="min-w-0 truncate text-[15px] font-medium text-ink max-sm:flex-1">
        {machine.manufacturer} {machine.model} · {machine.assetId}
      </span>
    </TopBar>
  );
};
