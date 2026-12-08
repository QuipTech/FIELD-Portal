import { SkeletonBar } from "@/components/ui/skeletonBar";
import { MachineDetailHeader } from "@/components/machines/machineDetailHeader";
import { LinkButton } from "@/components/ui/linkButton";
import { TopBar } from "@/components/shell/topBar";
import type { Machine } from "@/lib/types/machine";
import type { OperatingStatus } from "@/lib/types/machineFleet";

interface MachineHeaderBarProps {
  machine: Machine | null;
  onStatusChange: (status: OperatingStatus) => Promise<void>;
}

// The header, or its outline while the machine loads.
export const MachineHeaderBar = ({ machine, onStatusChange }: MachineHeaderBarProps) =>
  machine ? (
    <MachineDetailHeader machine={machine} onStatusChange={onStatusChange} />
  ) : (
    <TopBar>
      <LinkButton href="/machines" variant="ghost">Back</LinkButton>
      <span aria-busy="true" aria-label="Loading machine">
        <SkeletonBar className="h-4 w-64 max-sm:w-32" />
      </span>
    </TopBar>
  );
