"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirmDialog";
import { keepMachineActiveRequest } from "@/lib/api/machineLifecycleApi";
import { requireAccessToken } from "@/lib/api/requireAccessToken";
import { toApiErrorMessage } from "@/lib/api/apiErrorMessage";

const DAY_MS = 24 * 60 * 60 * 1000;

const formatDay = (day: Date) =>
  day.toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });

interface CarryOverNoticeProps {
  machineId: string;
  machineLabel: string;
  // The first day it is no longer covered (YYYY-MM-DD).
  activeUntil: string;
  onKept: () => void;
}

// A machine received by transfer runs free until the end of the month the
// previous owner pays for. Keeping it bills this organisation from then.
export const CarryOverNotice = ({ machineId, machineLabel, activeUntil, onKept }: CarryOverNoticeProps) => {
  const [isConfirming, setIsConfirming] = useState(false);
  const endsOn = new Date(`${activeUntil}T00:00:00Z`);
  const lastDay = formatDay(new Date(endsOn.getTime() - DAY_MS));
  const firstBilledDay = formatDay(endsOn);

  return (
    <div className="flex flex-wrap items-center gap-3 rounded-lg bg-fillGray p-3 text-sm">
      <p className="min-w-0 flex-1 text-ink">
        Active until {lastDay} at no charge. It goes inactive on {firstBilledDay} unless you keep it active.
      </p>
      <Button size="sm" variant="primary" onClick={() => setIsConfirming(true)}>Keep active</Button>
      {isConfirming && (
        <ConfirmDialog
          title={`Keep ${machineLabel} active`}
          confirmLabel="Keep active"
          confirmVariant="primary"
          onConfirm={async () => {
            await keepMachineActiveRequest(requireAccessToken(), machineId);
            setIsConfirming(false);
            onKept();
          }}
          onClose={() => setIsConfirming(false)}
          toErrorMessage={(error) => toApiErrorMessage(error, "Couldn't keep this machine active. Please try again.")}
        >
          <p>Your organisation is billed for this machine from {firstBilledDay}, at your plan&apos;s machine rate.</p>
        </ConfirmDialog>
      )}
    </div>
  );
};
