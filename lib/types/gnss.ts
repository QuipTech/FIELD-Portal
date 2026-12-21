// GNSS readings and errors from the machines' tablets (backend
// machineControl/gnss, migration 0149). Visible to the owning organisation only.

export type GnssSource = "session" | "schedule";
export type GnssEventType = "rtk_error" | "lte_error";
export type DutyStatus = "on_duty" | "off_duty" | "offline";

export interface GnssReading {
  id: string;
  clientReadingId: string;
  machineId: string;
  sessionId: string | null;
  takenAt: string;
  receivedAt: string;
  lat: number | null;
  lng: number | null;
  heightM: number | null;
  // NMEA GGA fix quality: 0 no fix … 4 RTK fixed, 5 RTK float.
  fixQuality: number;
  rtkFixed: boolean;
  satellites: number | null;
  hdop: number | null;
  source: GnssSource;
  scheduledSlot: string | null;
}

export interface GnssEvent {
  id: string;
  machineId: string;
  type: GnssEventType;
  occurredAt: string;
  lat: number | null;
  lng: number | null;
  readingId: string | null;
  scheduledSlot: string | null;
  slotAt: string | null;
  details: Record<string, unknown>;
}

export interface GnssPage<T> {
  items: T[];
  page: number;
  pageSize: number;
  total: number;
}

export interface GnssSchedule {
  scheduleTimes: string[];
}

export interface MachineGnssSettings {
  timezone: string | null;
  dutyStatus: DutyStatus;
}

export interface MachineLatestLocation {
  machineId: string;
  machineLabel: string;
  timezone: string | null;
  dutyStatus: DutyStatus;
  reading: GnssReading;
}

export interface GnssErrorReportRow {
  machineId: string;
  machineLabel: string;
  rtkErrors: number;
  lteErrors: number;
  lastErrorAt: string;
}

export interface GnssErrorReport {
  from: string | null;
  to: string | null;
  totals: { rtkErrors: number; lteErrors: number };
  machines: GnssErrorReportRow[];
}

// `from` inclusive and `to` exclusive, both ISO timestamps.
export interface GnssDateRange {
  from?: string;
  to?: string;
}
