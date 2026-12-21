import { PoolClient } from 'pg';
import { DutyStatus, GnssEventType, GnssSource } from './gnss.dtos';

export interface GnssReadingRow {
  id: string;
  client_reading_id: string;
  machine_id: string;
  session_id: string | null;
  taken_at: Date;
  received_at: Date;
  lat: number | null;
  lng: number | null;
  height_m: number | null;
  fix_quality: number;
  rtk_fixed: boolean;
  satellites: number | null;
  hdop: number | null;
  source: GnssSource;
  scheduled_slot: string | null;
}

export interface GnssEventRow {
  id: string;
  machine_id: string;
  type: GnssEventType;
  occurred_at: Date;
  lat: number | null;
  lng: number | null;
  reading_id: string | null;
  scheduled_slot: string | null;
  slot_at: Date | null;
  details: Record<string, unknown>;
}

export interface NewGnssReading {
  clientReadingId: string;
  tenantId: string;
  machineId: string;
  sessionId: string | null;
  takenAt: Date;
  lat: number | null;
  lng: number | null;
  heightM: number | null;
  fixQuality: number;
  satellites: number | null;
  hdop: number | null;
  source: GnssSource;
  scheduledSlot: string | null;
}

export interface DateRange {
  from: Date | null;
  to: Date | null;
}

export interface Page {
  limit: number;
  offset: number;
}

const READING_COLUMNS = `id, client_reading_id, machine_id, session_id, taken_at,
  received_at, lat, lng, height_m, fix_quality, rtk_fixed, satellites, hdop,
  source, scheduled_slot`;

const EVENT_COLUMNS = `id, machine_id, type, occurred_at, lat, lng, reading_id,
  scheduled_slot, slot_at, details`;

// Null when the client_reading_id already exists (a retry).
export const insertReading = async (
  client: PoolClient,
  reading: NewGnssReading,
): Promise<GnssReadingRow | null> => {
  const result = await client.query<GnssReadingRow>(
    `INSERT INTO machine_gnss_readings
       (client_reading_id, tenant_id, machine_id, session_id, taken_at, lat,
        lng, height_m, fix_quality, satellites, hdop, source, scheduled_slot)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)
     ON CONFLICT (client_reading_id) DO NOTHING
     RETURNING ${READING_COLUMNS}`,
    [
      reading.clientReadingId,
      reading.tenantId,
      reading.machineId,
      reading.sessionId,
      reading.takenAt,
      reading.lat,
      reading.lng,
      reading.heightM,
      reading.fixQuality,
      reading.satellites,
      reading.hdop,
      reading.source,
      reading.scheduledSlot,
    ],
  );
  return result.rows[0] ?? null;
};

export const findReadingByClientId = async (
  client: PoolClient,
  clientReadingId: string,
): Promise<GnssReadingRow | null> => {
  const result = await client.query<GnssReadingRow>(
    `SELECT ${READING_COLUMNS} FROM machine_gnss_readings
     WHERE client_reading_id = $1`,
    [clientReadingId],
  );
  return result.rows[0] ?? null;
};

export const setMachineTimezone = async (
  client: PoolClient,
  machineId: string,
  timezone: string,
): Promise<void> => {
  await client.query(
    `UPDATE machines SET timezone = $2
     WHERE id = $1 AND tenant_id = current_tenant_id()
       AND timezone IS DISTINCT FROM $2`,
    [machineId, timezone],
  );
};

export const setMachineDutyStatus = async (
  client: PoolClient,
  machineId: string,
  dutyStatus: DutyStatus,
): Promise<void> => {
  await client.query(
    `UPDATE machines SET duty_status = $2
     WHERE id = $1 AND tenant_id = current_tenant_id()
       AND duty_status IS DISTINCT FROM $2`,
    [machineId, dutyStatus],
  );
};

export interface MachineGnssSettingsRow {
  id: string;
  timezone: string | null;
  duty_status: DutyStatus;
}

// Only the organisation's own machines: GNSS data stays with the owner.
export const findOwnMachine = async (
  client: PoolClient,
  machineId: string,
): Promise<MachineGnssSettingsRow | null> => {
  const result = await client.query<MachineGnssSettingsRow>(
    `SELECT id, timezone, duty_status FROM machines
     WHERE id = $1 AND tenant_id = current_tenant_id() AND deleted_at IS NULL`,
    [machineId],
  );
  return result.rows[0] ?? null;
};

export const findScheduleTimes = async (
  client: PoolClient,
  tenantId: string,
): Promise<string[]> => {
  const result = await client.query<{ gnss_schedule_times: string[] }>(
    'SELECT gnss_schedule_times FROM tenants WHERE id = $1',
    [tenantId],
  );
  return result.rows[0]?.gnss_schedule_times ?? [];
};

export const updateScheduleTimes = async (
  client: PoolClient,
  tenantId: string,
  scheduleTimes: string[],
): Promise<string[]> => {
  const result = await client.query<{ gnss_schedule_times: string[] }>(
    `UPDATE tenants SET gnss_schedule_times = $2::varchar[]
     WHERE id = $1 RETURNING gnss_schedule_times`,
    [tenantId, scheduleTimes],
  );
  return result.rows[0]?.gnss_schedule_times ?? scheduleTimes;
};

export interface LatestLocationRow extends GnssReadingRow {
  machine_label: string;
  timezone: string | null;
  duty_status: DutyStatus;
}

// Each of the organisation's machines with its newest reading that has a
// position. Machines that never reported one are left out.
export const listLatestLocations = async (
  client: PoolClient,
): Promise<LatestLocationRow[]> => {
  const result = await client.query<LatestLocationRow>(
    `SELECT r.*, COALESCE(NULLIF(m.asset_number, ''), NULLIF(m.fleet_number, ''),
         m.serial_number) AS machine_label, m.timezone, m.duty_status
     FROM machines m
     JOIN LATERAL (
       SELECT ${READING_COLUMNS} FROM machine_gnss_readings
       WHERE machine_id = m.id AND lat IS NOT NULL
       ORDER BY taken_at DESC, received_at DESC LIMIT 1) r ON true
     WHERE m.tenant_id = current_tenant_id() AND m.deleted_at IS NULL
     ORDER BY machine_label, m.id`,
  );
  return result.rows;
};

const rangeClause = (column: string, first: number) =>
  `($${first}::timestamptz IS NULL OR ${column} >= $${first})
   AND ($${first + 1}::timestamptz IS NULL OR ${column} < $${first + 1})`;

export const listReadings = async (
  client: PoolClient,
  machineId: string,
  range: DateRange,
  page: Page,
): Promise<{ rows: GnssReadingRow[]; total: number }> => {
  const params = [machineId, range.from, range.to];
  const where = `machine_id = $1 AND ${rangeClause('taken_at', 2)}`;
  const [rows, count] = await Promise.all([
    client.query<GnssReadingRow>(
      `SELECT ${READING_COLUMNS} FROM machine_gnss_readings WHERE ${where}
       ORDER BY taken_at DESC, id DESC LIMIT $4 OFFSET $5`,
      [...params, page.limit, page.offset],
    ),
    client.query<{ total: string }>(
      `SELECT count(*) AS total FROM machine_gnss_readings WHERE ${where}`,
      params,
    ),
  ]);
  return { rows: rows.rows, total: Number(count.rows[0].total) };
};

export const listEvents = async (
  client: PoolClient,
  machineId: string,
  range: DateRange,
  type: GnssEventType | null,
  page: Page,
): Promise<{ rows: GnssEventRow[]; total: number }> => {
  const params = [machineId, range.from, range.to, type];
  const where = `machine_id = $1 AND ${rangeClause('occurred_at', 2)}
    AND ($4::varchar IS NULL OR type = $4)`;
  const [rows, count] = await Promise.all([
    client.query<GnssEventRow>(
      `SELECT ${EVENT_COLUMNS} FROM machine_gnss_events WHERE ${where}
       ORDER BY occurred_at DESC, id DESC LIMIT $5 OFFSET $6`,
      [...params, page.limit, page.offset],
    ),
    client.query<{ total: string }>(
      `SELECT count(*) AS total FROM machine_gnss_events WHERE ${where}`,
      params,
    ),
  ]);
  return { rows: rows.rows, total: Number(count.rows[0].total) };
};

export interface ErrorReportRow {
  machine_id: string;
  machine_label: string;
  rtk_errors: string;
  lte_errors: string;
  last_error_at: Date;
}

// Errors per machine in the range, busiest machines first.
export const errorReport = async (
  client: PoolClient,
  range: DateRange,
): Promise<ErrorReportRow[]> => {
  const result = await client.query<ErrorReportRow>(
    `SELECT e.machine_id,
       COALESCE(NULLIF(m.asset_number, ''), NULLIF(m.fleet_number, ''),
         m.serial_number) AS machine_label,
       count(*) FILTER (WHERE e.type = 'rtk_error') AS rtk_errors,
       count(*) FILTER (WHERE e.type = 'lte_error') AS lte_errors,
       max(e.occurred_at) AS last_error_at
     FROM machine_gnss_events e
     JOIN machines m ON m.id = e.machine_id
     WHERE ${rangeClause('e.occurred_at', 1)}
     GROUP BY e.machine_id, machine_label
     ORDER BY count(*) DESC, machine_label`,
    [range.from, range.to],
  );
  return result.rows;
};

export const logMissedSlots = async (
  client: Pick<PoolClient, 'query'>,
  graceMinutes: number,
  lookbackHours: number,
): Promise<number> => {
  const result = await client.query<{ logged: number }>(
    'SELECT gnss_log_missed_slots($1, $2) AS logged',
    [graceMinutes, lookbackHours],
  );
  return Number(result.rows[0]?.logged ?? 0);
};
