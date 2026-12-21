import type { GnssErrorReportRow } from "../types/gnss";
import { toCsv } from "./gnssFormat";

// One row per machine, as shown on the error report, plus the date range.
export const errorReportCsv = (machines: GnssErrorReportRow[], days: { fromDay: string; toDay: string }): string =>
  toCsv([
    ["Machine", "Machine ID", "RTK errors", "LTE errors", "Total errors", "Last error (UTC)", "From", "To"],
    ...machines.map((row) => [
      row.machineLabel,
      row.machineId,
      row.rtkErrors,
      row.lteErrors,
      row.rtkErrors + row.lteErrors,
      new Date(row.lastErrorAt).toISOString(),
      days.fromDay,
      days.toDay,
    ]),
  ]);
