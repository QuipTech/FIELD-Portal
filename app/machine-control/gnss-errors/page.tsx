"use client";

import Link from "next/link";
import { useState } from "react";
import { DateRangeFields } from "@/components/gnss/dateRangeFields";
import { Icon } from "@/components/icons/icon";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/emptyState";
import { LoadErrorState } from "@/components/ui/loadErrorState";
import { LoadingSpinner } from "@/components/ui/loadingSpinner";
import { StatCard } from "@/components/ui/statCard";
import { Table, TableCell, TableHeaderCell, TableHeaderRow, TableRow } from "@/components/ui/table";
import { useApiResource } from "@/lib/hooks/useApiResource";
import { getGnssErrorReportRequest } from "@/lib/api/gnssApi";
import { saveBlobAsFile } from "@/lib/format/saveBlobAsFile";
import { formatShortDateTime } from "@/lib/format/shortDate";
import { toDayInput, toDayRange } from "@/lib/gnss/gnssFormat";
import { errorReportCsv } from "@/lib/gnss/errorReportCsv";

const DEFAULT_DAYS = 30;

const defaultDays = () => {
  const today = new Date();
  const start = new Date(today);
  start.setDate(start.getDate() - (DEFAULT_DAYS - 1));
  return { fromDay: toDayInput(start), toDay: toDayInput(today) };
};

// RTK and LTE errors per machine over a date range, with a CSV download.
const GnssErrorReportPage = () => {
  const [days, setDays] = useState(defaultDays);
  const range = toDayRange(days.fromDay, days.toDay);
  const report = useApiResource(() => getGnssErrorReportRequest(range), [range.from, range.to], "Couldn't load the error report.");
  const data = report.data;

  const exportCsv = () => {
    if (!data) return;
    const csv = errorReportCsv(data.machines, days);
    const name = `gnss-errors-${days.fromDay || "start"}-to-${days.toDay || "now"}.csv`;
    saveBlobAsFile(new Blob([`\uFEFF${csv}`], { type: "text/csv;charset=utf-8" }), name);
  };

  const renderRows = () => {
    if (!data && report.isLoading) {
      return (
        <div className="flex justify-center py-8 text-mutedGray">
          <LoadingSpinner />
        </div>
      );
    }
    if (report.error || !data) return <LoadErrorState message={report.error ?? "Couldn't load the error report."} onRetry={report.reload} />;
    if (data.machines.length === 0) return <EmptyState icon="check" title="No errors" description="No machine had an RTK or LTE error in these dates." />;
    return data.machines.map((row) => (
      <TableRow key={row.machineId}>
        <TableCell flex={2}>
          <Link href={`/machines/${encodeURIComponent(row.machineId)}/tracking`} className="text-primaryHover hover:underline">
            {row.machineLabel}
          </Link>
        </TableCell>
        <TableCell flex={1}>{row.rtkErrors}</TableCell>
        <TableCell flex={1}>{row.lteErrors}</TableCell>
        <TableCell flex={1}>{row.rtkErrors + row.lteErrors}</TableCell>
        <TableCell flex={1.4}>{formatShortDateTime(row.lastErrorAt)}</TableCell>
      </TableRow>
    ));
  };

  return (
    <section className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-3">
        <DateRangeFields fromDay={days.fromDay} toDay={days.toDay} onChange={setDays} />
        <Button className="ml-auto" onClick={exportCsv} disabled={!data || data.machines.length === 0}>
          <Icon name="download" />
          Export CSV
        </Button>
      </div>
      <div className="flex gap-3 max-md:flex-col">
        <StatCard label="RTK errors" value={data ? String(data.totals.rtkErrors) : "–"} caption="Readings that weren't RTK Fixed" icon="pin" tone="amber" />
        <StatCard label="LTE errors" value={data ? String(data.totals.lteErrors) : "–"} caption="Scheduled readings that never arrived" icon="wifioff" tone="danger" />
        <StatCard label="Machines" value={data ? String(data.machines.length) : "–"} caption="With at least one error" icon="truck" tone="primary" />
      </div>
      <Table className="flex-none">
        <TableHeaderRow>
          <TableHeaderCell flex={2}>Machine</TableHeaderCell>
          <TableHeaderCell flex={1}>RTK errors</TableHeaderCell>
          <TableHeaderCell flex={1}>LTE errors</TableHeaderCell>
          <TableHeaderCell flex={1}>Total</TableHeaderCell>
          <TableHeaderCell flex={1.4}>Last error</TableHeaderCell>
        </TableHeaderRow>
        {renderRows()}
      </Table>
    </section>
  );
};

export default GnssErrorReportPage;
