"use client";

import { useState } from "react";
import { DateRangeFields } from "@/components/gnss/dateRangeFields";
import { MachineControlOffNotice } from "@/components/machineControl/machineControlOffNotice";
import { EmptyState } from "@/components/ui/emptyState";
import { LoadErrorState } from "@/components/ui/loadErrorState";
import { LoadingSpinner } from "@/components/ui/loadingSpinner";
import { usePermissions } from "@/lib/auth/usePermissions";
import { PERMISSIONS } from "@/lib/auth/permissionCodes";
import { isOwnMachine } from "@/lib/machineDetail/machineAccessRules";
import { toDayRange } from "@/lib/gnss/gnssFormat";
import { useMachineDetail } from "../machineDetailContext";
import { GnssSettingsCard } from "./components/gnssSettingsCard";
import { GnssReadingsTable } from "./components/gnssReadingsTable";
import { GnssErrorsTable } from "./components/gnssErrorsTable";

// Tracking tab: the machine's GNSS readings and its RTK and LTE errors.
const MachineTrackingPage = () => {
  const { machineId, machine } = useMachineDetail();
  const { isLoaded, can, machineControlEnabled } = usePermissions();
  const [days, setDays] = useState({ fromDay: "", toDay: "" });
  const range = toDayRange(days.fromDay, days.toDay);

  if (!isLoaded || !machine) {
    return (
      <div className="flex justify-center py-10 text-mutedGray">
        <LoadingSpinner size="md" />
      </div>
    );
  }
  if (!machineControlEnabled) return <MachineControlOffNotice />;
  if (!can(PERMISSIONS.viewMachineControl)) {
    return <EmptyState icon="lock" title="You can't see tracking" description="Tracking needs the See Machine Control permission." />;
  }
  if (!isOwnMachine(machine)) {
    return (
      <EmptyState icon="pin" title="Tracking is private to the machine's owner" description="GNSS readings are only shown to the organisation that owns this machine." />
    );
  }

  return (
    <section className="flex flex-col gap-4">
      <GnssSettingsCard machineId={machineId} />
      <DateRangeFields fromDay={days.fromDay} toDay={days.toDay} onChange={setDays} />
      <GnssReadingsTable machineId={machineId} from={range.from} to={range.to} />
      <GnssErrorsTable machineId={machineId} from={range.from} to={range.to} />
    </section>
  );
};

export default MachineTrackingPage;
