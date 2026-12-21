"use client";

import { useEffect, useState } from "react";
import { PermissionButton } from "@/components/auth/permissionButton";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/icons/icon";
import { Input } from "@/components/ui/input";
import { SavedToast } from "@/components/ui/savedToast";
import { useApiResource } from "@/lib/hooks/useApiResource";
import { usePermissions } from "@/lib/auth/usePermissions";
import { PERMISSIONS } from "@/lib/auth/permissionCodes";
import { toApiErrorMessage } from "@/lib/api/apiErrorMessage";
import { getGnssScheduleRequest, updateGnssScheduleRequest } from "@/lib/api/gnssApi";
import { SLOT_PATTERN, normaliseScheduleTimes } from "@/lib/gnss/gnssFormat";

const MAX_TIMES = 24;

const sameTimes = (a: string[], b: string[]) => a.length === b.length && a.every((time, index) => time === b[index]);

// Organisation setting: when every machine's tablet takes a scheduled GNSS
// reading, in the machine's own time zone. Shown with Machine Control on.
const ScheduleEditor = () => {
  const { can } = usePermissions();
  const schedule = useApiResource(getGnssScheduleRequest, [], "Couldn't load the GNSS schedule.");
  const [times, setTimes] = useState<string[]>([]);
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const canManage = can(PERMISSIONS.manageMachineControlDevices);
  const savedTimes = schedule.data?.scheduleTimes;

  useEffect(() => {
    if (savedTimes) setTimes(savedTimes);
  }, [savedTimes]);

  const cleaned = normaliseScheduleTimes(times);
  const invalid = cleaned.find((time) => !SLOT_PATTERN.test(time));
  const hasChanges = savedTimes !== undefined && !sameTimes(cleaned, savedTimes);

  const save = async () => {
    setIsSaving(true);
    setError(null);
    try {
      schedule.setData(await updateGnssScheduleRequest(cleaned));
      setSaved(true);
    } catch (saveError) {
      setError(toApiErrorMessage(saveError, "Couldn't save the schedule. Please try again."));
    } finally {
      setIsSaving(false);
    }
  };

  if (!schedule.data) {
    return <p className={`p-4 text-sm ${schedule.error ? "text-danger" : "text-mutedGray"}`}>{schedule.error ?? "Loading…"}</p>;
  }

  return (
    <div className="flex flex-col gap-3 p-4">
      <div className="flex flex-col gap-0.5">
        <span className="text-[15px] font-medium text-ink">GNSS schedule times</span>
        <span className="text-xs text-mutedGray">
          Every machine&apos;s tablet takes a GNSS reading at these times, in the machine&apos;s own time zone. A missed reading is logged as an LTE error.
        </span>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {times.map((time, index) => (
          <div key={index} className="flex items-center gap-1">
            <Input
              type="time"
              aria-label={`Schedule time ${index + 1}`}
              className="!h-9 w-32"
              value={time}
              disabled={!canManage || isSaving}
              onChange={(event) => setTimes(times.map((current, at) => (at === index ? event.target.value : current)))}
            />
            {canManage && (
              <Button
                size="sm"
                variant="ghost"
                aria-label={`Remove ${time || "time"}`}
                disabled={isSaving}
                onClick={() => setTimes(times.filter((_, at) => at !== index))}
              >
                <Icon name="x" className="h-3.5 w-3.5" />
              </Button>
            )}
          </div>
        ))}
        {canManage && times.length < MAX_TIMES && (
          <Button size="sm" variant="ghost" disabled={isSaving} onClick={() => setTimes([...times, ""])}>
            <Icon name="plus" className="h-3.5 w-3.5" />
            Add time
          </Button>
        )}
      </div>
      {times.length === 0 && <p className="text-xs text-amber">No times: tablets won&apos;t take scheduled readings.</p>}
      {invalid && <p className="text-xs text-danger">Use HH:MM on the 24-hour clock.</p>}
      {error && <p role="alert" className="text-xs text-danger">{error}</p>}
      <div className="flex gap-2">
        <PermissionButton permission={PERMISSIONS.manageMachineControlDevices} variant="primary" size="sm" disabled={!hasChanges || Boolean(invalid) || isSaving} onClick={save}>
          {isSaving ? "Saving…" : "Save schedule"}
        </PermissionButton>
        {hasChanges && (
          <Button size="sm" variant="ghost" disabled={isSaving} onClick={() => setTimes(savedTimes ?? [])}>
            Cancel
          </Button>
        )}
      </div>
      {saved && <SavedToast message="GNSS schedule saved" onDismiss={() => setSaved(false)} />}
    </div>
  );
};

export const GnssScheduleSection = () => {
  const { isLoaded, can, machineControlEnabled } = usePermissions();
  if (!isLoaded || !machineControlEnabled || !can(PERMISSIONS.viewMachineControl)) return null;
  return (
    <>
      <h2 className="text-base font-medium text-ink">Organisation</h2>
      <div className="flex flex-col rounded-xl border border-borderGray bg-surface">
        <ScheduleEditor />
      </div>
    </>
  );
};
