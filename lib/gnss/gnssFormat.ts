import type { DutyStatus, GnssEvent, GnssEventType, GnssReading, GnssSource } from "../types/gnss";

// A reading older than this shows the machine's marker in grey.
export const RECENT_READING_HOURS = 24;

export type MarkerStatus = "rtk_fixed" | "not_fixed" | "stale";

export const MARKER_COLOURS: Record<MarkerStatus, string> = {
  rtk_fixed: "#16a34a",
  not_fixed: "#d97706",
  stale: "#9ca3af",
};

export const MARKER_LABELS: Record<MarkerStatus, string> = {
  rtk_fixed: "RTK Fixed",
  not_fixed: "Not fixed",
  stale: `No reading in ${RECENT_READING_HOURS} h`,
};

export const toMarkerStatus = (reading: Pick<GnssReading, "takenAt" | "rtkFixed">, now: Date = new Date()): MarkerStatus => {
  const ageMs = now.getTime() - new Date(reading.takenAt).getTime();
  if (!(ageMs <= RECENT_READING_HOURS * 3_600_000)) return "stale";
  return reading.rtkFixed ? "rtk_fixed" : "not_fixed";
};

const FIX_QUALITY_LABELS: Record<number, string> = {
  0: "No fix",
  1: "GPS",
  2: "DGPS",
  3: "PPS",
  4: "RTK Fixed",
  5: "RTK Float",
  6: "Estimated",
  7: "Manual",
  8: "Simulation",
};

export const describeFixQuality = (fixQuality: number): string => FIX_QUALITY_LABELS[fixQuality] ?? `Fix ${fixQuality}`;

export const SOURCE_LABELS: Record<GnssSource, string> = { session: "Session", schedule: "Schedule" };

export const EVENT_TYPE_LABELS: Record<GnssEventType, string> = { rtk_error: "RTK error", lte_error: "LTE error" };

export const DUTY_STATUS_LABELS: Record<DutyStatus, string> = { on_duty: "On duty", off_duty: "Off duty", offline: "Offline" };

export const formatCoordinates = (lat: number | null, lng: number | null): string =>
  lat === null || lng === null ? "No position" : `${lat.toFixed(7)}, ${lng.toFixed(7)}`;

export const formatHeight = (heightM: number | null): string => (heightM === null ? "—" : `${heightM.toFixed(3)} m`);

// "07:00:00" (a Postgres time) or "07:00" → "07:00".
export const formatSlot = (slot: string | null): string => (slot ? slot.slice(0, 5) : "");

// Date inputs give "YYYY-MM-DD" in the viewer's day. The range covers whole
// days: from the start of `fromDay` to the end of `toDay`, local time.
export const toDayRange = (fromDay: string, toDay: string) => {
  const startOf = (day: string) => {
    const [year, month, date] = day.split("-").map(Number);
    return new Date(year, month - 1, date);
  };
  const range: { from?: string; to?: string } = {};
  if (fromDay) range.from = startOf(fromDay).toISOString();
  if (toDay) {
    const end = startOf(toDay);
    end.setDate(end.getDate() + 1);
    range.to = end.toISOString();
  }
  return range;
};

// "YYYY-MM-DD" for a date input, in local time.
export const toDayInput = (date: Date): string => {
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
};

const toCsvCell = (value: string | number) => {
  if (typeof value === "number") return String(value);
  const text = value;
  // A leading = + - @ would run as a formula in a spreadsheet.
  const safe = /^[=+\-@]/.test(text) ? `'${text}` : text;
  return /[",\n\r]/.test(safe) || safe !== text ? `"${safe.replace(/"/g, '""')}"` : safe;
};

export const toCsv = (rows: (string | number)[][]): string => rows.map((row) => row.map(toCsvCell).join(",")).join("\r\n");

// The schedule as saved: unique HH:MM times, sorted.
export const SLOT_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;
export const normaliseScheduleTimes = (times: string[]): string[] =>
  Array.from(new Set(times.map((time) => time.trim()).filter(Boolean))).sort();

// What went wrong, from the event's details.
export const describeGnssEvent = (event: Pick<GnssEvent, "type" | "details" | "scheduledSlot">): string => {
  if (event.type === "rtk_error") {
    const fixQuality = event.details.fixQuality;
    return typeof fixQuality === "number" ? `Reading was ${describeFixQuality(fixQuality)}, not RTK Fixed` : "Reading wasn't RTK Fixed";
  }
  const slot = formatSlot(event.scheduledSlot);
  return slot ? `No reading for the ${slot} schedule` : "Missed a scheduled reading";
};
