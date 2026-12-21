"use client";

import { useEffect, useState } from "react";
import { EmptyState } from "@/components/ui/emptyState";
import { FilterChipSelect } from "@/components/ui/filterChipSelect";
import { LoadErrorState } from "@/components/ui/loadErrorState";
import { LoadingSpinner } from "@/components/ui/loadingSpinner";
import { Pagination } from "@/components/ui/pagination";
import { Table, TableCell, TableHeaderCell, TableHeaderRow, TableRow } from "@/components/ui/table";
import { Tag } from "@/components/ui/tag";
import { useApiResource } from "@/lib/hooks/useApiResource";
import { listMachineGnssEventsRequest } from "@/lib/api/gnssApi";
import { EVENT_TYPE_LABELS, describeGnssEvent, formatCoordinates } from "@/lib/gnss/gnssFormat";
import { formatShortDateTime } from "@/lib/format/shortDate";
import type { GnssEventType } from "@/lib/types/gnss";

const PAGE_SIZE = 25;
const TYPE_OPTIONS = [
  { value: "", label: "RTK and LTE" },
  { value: "rtk_error", label: "RTK errors" },
  { value: "lte_error", label: "LTE errors" },
];

interface GnssErrorsTableProps {
  machineId: string;
  from?: string;
  to?: string;
}

export const GnssErrorsTable = ({ machineId, from, to }: GnssErrorsTableProps) => {
  const [page, setPage] = useState(1);
  const [type, setType] = useState<GnssEventType | "">("");
  const events = useApiResource(
    () => listMachineGnssEventsRequest(machineId, { page, pageSize: PAGE_SIZE, from, to, type: type || undefined }),
    [machineId, page, from, to, type],
    "Couldn't load the errors.",
  );

  useEffect(() => setPage(1), [from, to, type]);

  const items = events.data?.items ?? [];

  const renderRows = () => {
    if (!events.data && events.isLoading) {
      return (
        <div className="flex justify-center py-8 text-mutedGray">
          <LoadingSpinner />
        </div>
      );
    }
    if (events.error) return <LoadErrorState message={events.error} onRetry={events.reload} />;
    if (items.length === 0) return <EmptyState icon="check" title="No errors" description="No RTK or LTE errors for these filters." />;
    return items.map((event) => (
      <TableRow key={event.id}>
        <TableCell flex={1.2}>{formatShortDateTime(event.occurredAt)}</TableCell>
        <TableCell flex={0.9}>
          <Tag tone={event.type === "rtk_error" ? "amber" : "danger"}>{EVENT_TYPE_LABELS[event.type]}</Tag>
        </TableCell>
        <TableCell flex={2.2}>{describeGnssEvent(event)}</TableCell>
        <TableCell flex={2} className="font-mono text-sm">{formatCoordinates(event.lat, event.lng)}</TableCell>
      </TableRow>
    ));
  };

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="text-base font-medium text-ink">RTK and LTE errors</h2>
        <FilterChipSelect
          label="Type"
          value={type}
          options={TYPE_OPTIONS}
          isActive={type !== ""}
          onChange={(value) => setType(value as GnssEventType | "")}
          className="ml-auto"
        />
      </div>
      <Table className="flex-none">
        <TableHeaderRow>
          <TableHeaderCell flex={1.2}>Time</TableHeaderCell>
          <TableHeaderCell flex={0.9}>Type</TableHeaderCell>
          <TableHeaderCell flex={2.2}>What happened</TableHeaderCell>
          <TableHeaderCell flex={2}>Position</TableHeaderCell>
        </TableHeaderRow>
        {renderRows()}
      </Table>
      {events.data && <Pagination page={page} pageSize={PAGE_SIZE} total={events.data.total} onPageChange={setPage} />}
    </div>
  );
};
