import type {
  GnssDateRange,
  GnssErrorReport,
  GnssEvent,
  GnssEventType,
  GnssPage,
  GnssReading,
  GnssSchedule,
  MachineGnssSettings,
  MachineLatestLocation,
} from "../types/gnss";
import { apiRequest } from "./httpClient";
import { requireAccessToken } from "./requireAccessToken";

const authorization = () => ({ Authorization: `Bearer ${requireAccessToken()}` });

const toQuery = (params: Record<string, string | number | undefined>) => {
  const search = new URLSearchParams();
  Object.entries(params).forEach(([key, value]) => {
    if (value !== undefined && value !== "") search.set(key, String(value));
  });
  const text = search.toString();
  return text ? `?${text}` : "";
};

// The organisation's schedule times (HH:MM, machine local time).
export const getGnssScheduleRequest = (): Promise<GnssSchedule> =>
  apiRequest<GnssSchedule>("/gnss/schedule", { headers: authorization(), cache: "no-store" });

export const updateGnssScheduleRequest = (scheduleTimes: string[]): Promise<GnssSchedule> =>
  apiRequest<GnssSchedule>("/gnss/schedule", {
    method: "PUT",
    headers: authorization(),
    body: JSON.stringify({ scheduleTimes }),
  });

// Each of the organisation's machines with its newest reading that has a position.
export const getLatestGnssLocationsRequest = (): Promise<{ machines: MachineLatestLocation[] }> =>
  apiRequest<{ machines: MachineLatestLocation[] }>("/gnss/locations/latest", { headers: authorization(), cache: "no-store" });

export const getGnssErrorReportRequest = (range: GnssDateRange): Promise<GnssErrorReport> =>
  apiRequest<GnssErrorReport>(`/gnss/error-report${toQuery({ from: range.from, to: range.to })}`, {
    headers: authorization(),
    cache: "no-store",
  });

const machinePath = (machineId: string) => `/machines/${encodeURIComponent(machineId)}/gnss`;

export const getMachineGnssSettingsRequest = (machineId: string): Promise<MachineGnssSettings> =>
  apiRequest<MachineGnssSettings>(`${machinePath(machineId)}/settings`, { headers: authorization(), cache: "no-store" });

export const updateMachineGnssSettingsRequest = (
  machineId: string,
  changes: Partial<MachineGnssSettings>,
): Promise<MachineGnssSettings> =>
  apiRequest<MachineGnssSettings>(`${machinePath(machineId)}/settings`, {
    method: "PATCH",
    headers: authorization(),
    body: JSON.stringify(changes),
  });

interface PageQuery extends GnssDateRange {
  page: number;
  pageSize: number;
}

export const listMachineGnssReadingsRequest = (machineId: string, query: PageQuery): Promise<GnssPage<GnssReading>> =>
  apiRequest<GnssPage<GnssReading>>(`${machinePath(machineId)}/readings${toQuery({ ...query })}`, {
    headers: authorization(),
    cache: "no-store",
  });

export const listMachineGnssEventsRequest = (
  machineId: string,
  query: PageQuery & { type?: GnssEventType },
): Promise<GnssPage<GnssEvent>> =>
  apiRequest<GnssPage<GnssEvent>>(`${machinePath(machineId)}/events${toQuery({ ...query })}`, {
    headers: authorization(),
    cache: "no-store",
  });
