"use client";

import { useEffect, useState } from "react";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { SelectInput } from "@/components/ui/selectInput";
import { PermissionButton } from "@/components/auth/permissionButton";
import { useApiResource } from "@/lib/hooks/useApiResource";
import { usePermissions } from "@/lib/auth/usePermissions";
import { PERMISSIONS } from "@/lib/auth/permissionCodes";
import { toApiErrorMessage } from "@/lib/api/apiErrorMessage";
import { getMachineGnssSettingsRequest, updateMachineGnssSettingsRequest } from "@/lib/api/gnssApi";
import { DUTY_STATUS_LABELS } from "@/lib/gnss/gnssFormat";
import type { DutyStatus, MachineGnssSettings } from "@/lib/types/gnss";
import { useMachineDetail } from "../../machineDetailContext";

const DUTY_STATUSES = Object.keys(DUTY_STATUS_LABELS) as DutyStatus[];

// IANA names the browser knows, for the time zone suggestions.
const timeZoneNames = (): string[] => {
  const intl = Intl as typeof Intl & { supportedValuesOf?: (key: "timeZone") => string[] };
  return intl.supportedValuesOf?.("timeZone") ?? [];
};

// The machine's time zone (the schedule times are in it) and duty status
// (off duty or offline machines get no LTE errors).
export const GnssSettingsCard = ({ machineId }: { machineId: string }) => {
  const { notify, notifyError } = useMachineDetail();
  const { can } = usePermissions();
  const settings = useApiResource(() => getMachineGnssSettingsRequest(machineId), [machineId], "Couldn't load the tracking settings.");
  const [timezone, setTimezone] = useState("");
  const [isSaving, setIsSaving] = useState(false);
  const canManage = can(PERMISSIONS.manageMachineControlDevices);
  const saved = settings.data;

  useEffect(() => setTimezone(saved?.timezone ?? ""), [saved?.timezone]);

  const save = async (changes: Partial<MachineGnssSettings>, message: string) => {
    setIsSaving(true);
    try {
      settings.setData(await updateMachineGnssSettingsRequest(machineId, changes));
      notify(message);
    } catch (error) {
      notifyError(toApiErrorMessage(error, "Couldn't save the tracking settings. Please try again."));
    } finally {
      setIsSaving(false);
    }
  };

  if (!saved) {
    return settings.error ? <p className="text-sm text-danger">{settings.error}</p> : null;
  }

  return (
    <Card direction="row" className="flex-wrap items-end gap-4">
      <label className="flex flex-col gap-1.5">
        <span className="text-xs font-medium uppercase tracking-wide text-mutedGray">Time zone</span>
        <div className="flex gap-2">
          <Input
            list="gnss-time-zones"
            className="w-64"
            placeholder="Not set, e.g. Australia/Perth"
            value={timezone}
            disabled={!canManage || isSaving}
            onChange={(event) => setTimezone(event.target.value)}
          />
          <datalist id="gnss-time-zones">
            {timeZoneNames().map((name) => (
              <option key={name} value={name} />
            ))}
          </datalist>
          <PermissionButton
            permission={PERMISSIONS.manageMachineControlDevices}
            disabled={isSaving || !timezone.trim() || timezone.trim() === saved.timezone}
            onClick={() => save({ timezone: timezone.trim() }, "Time zone saved")}
          >
            Save
          </PermissionButton>
        </div>
      </label>
      <label className="flex flex-col gap-1.5">
        <span className="text-xs font-medium uppercase tracking-wide text-mutedGray">Duty status</span>
        <SelectInput
          className="w-44"
          value={saved.dutyStatus}
          disabled={!canManage || isSaving}
          onChange={(event) => {
            const dutyStatus = event.target.value as DutyStatus;
            save({ dutyStatus }, `Marked ${DUTY_STATUS_LABELS[dutyStatus].toLowerCase()}`);
          }}
        >
          {DUTY_STATUSES.map((status) => (
            <option key={status} value={status}>
              {DUTY_STATUS_LABELS[status]}
            </option>
          ))}
        </SelectInput>
      </label>
      <p className="max-w-md text-xs text-mutedGray">
        The tablet usually sets both. Scheduled readings follow this time zone; off-duty and offline machines aren&apos;t flagged for missed readings.
      </p>
    </Card>
  );
};
