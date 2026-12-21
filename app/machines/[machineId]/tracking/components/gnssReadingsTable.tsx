"use client";

import { useEffect, useState } from "react";
import { EmptyState } from "@/components/ui/emptyState";
import { LoadErrorState } from "@/components/ui/loadErrorState";
import { LoadingSpinner } from "@/components/ui/loadingSpinner";
import { Pagination } from "@/components/ui/pagination";
import { Table, TableCell, TableHeaderCell, TableHeaderRow, TableRow } from "@/components/ui/table";
import { Tag } from "@/components/ui/tag";
import { useApiResource } from "@/lib/hooks/useApiResource";
import { listMachineGnssReadingsRequest } from "@/lib/api/gnssApi";
import { SOURCE_LABELS, describeFixQuality, formatCoordinates, formatHeight, formatSlot } from "@/lib/gnss/gnssFormat";
import { formatShortDateTime } from "@/lib/format/shortDate";

const PAGE_SIZES = [25, 50, 100];

interface GnssReadingsTableProps {
  machineId: string;
  from?: string;
  to?: string;
}

// Newest first: time, coordinates, height, RTK status and source.
export const GnssReadingsTable = ({ machineId, from, to }: GnssReadingsTableProps) => {
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const readings = useApiResource(
    () => listMachineGnssReadingsRequest(machineId, { page, pageSize, from, to }),
    [machineId, page, pageSize, from, to],
    "Couldn't load the readings.",
  );

  useEffect(() => setPage(1), [from, to]);

  const items = readings.data?.items ?? [];

  const renderRows = () => {
    if (!readings.data && readings.isLoading) {
      return (
        <div className="flex justify-center py-8 text-mutedGray">
          <LoadingSpinner />
        </div>
      );
    }
    if (readings.error) return <LoadErrorState message={readings.error} onRetry={readings.reload} />;
    if (items.length === 0) {
      return <EmptyState icon="pin" title="No readings" description={from || to ? "Nothing in these dates." : "The tablet hasn't sent a GNSS reading yet."} />;
    }
    return items.map((reading) => (
      <TableRow key={reading.id}>
        <TableCell flex={1.2}>{formatShortDateTime(reading.takenAt)}</TableCell>
        <TableCell flex={2} className="font-mono text-sm">{formatCoordinates(reading.lat, reading.lng)}</TableCell>
        <TableCell flex={0.9}>{formatHeight(reading.heightM)}</TableCell>
        <TableCell flex={1.1}>
          <Tag tone={reading.rtkFixed ? "ok" : "amber"}>{describeFixQuality(reading.fixQuality)}</Tag>
        </TableCell>
        <TableCell flex={1}>
          {SOURCE_LABELS[reading.source]}
          {reading.scheduledSlot && <span className="text-mutedGray"> · {formatSlot(reading.scheduledSlot)}</span>}
        </TableCell>
      </TableRow>
    ));
  };

  return (
    <div className="flex flex-col gap-2">
      <h2 className="text-base font-medium text-ink">Readings</h2>
      <Table className="flex-none">
        <TableHeaderRow>
          <TableHeaderCell flex={1.2}>Time</TableHeaderCell>
          <TableHeaderCell flex={2}>Coordinates</TableHeaderCell>
          <TableHeaderCell flex={0.9}>Height</TableHeaderCell>
          <TableHeaderCell flex={1.1}>RTK status</TableHeaderCell>
          <TableHeaderCell flex={1}>Source</TableHeaderCell>
        </TableHeaderRow>
        {renderRows()}
      </Table>
      {readings.data && (
        <Pagination
          page={page}
          pageSize={pageSize}
          total={readings.data.total}
          onPageChange={setPage}
          pageSizeOptions={PAGE_SIZES}
          onPageSizeChange={(size) => {
            setPageSize(size);
            setPage(1);
          }}
        />
      )}
    </div>
  );
};
