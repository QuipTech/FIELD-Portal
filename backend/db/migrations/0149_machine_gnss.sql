-- Machine GNSS: position readings from the machine's tablet, and the errors
-- they reveal.
--   * The tablet posts a reading during a live session ('session') or at
--     each of its organisation's schedule times ('schedule', with the slot
--     it answers, e.g. '07:00'). client_reading_id makes a retry harmless.
--   * The device token decides the machine and organisation; session_id is
--     the live connection (mc_devices) the reading came in on.
--   * rtk_fixed is derived: only GGA fix quality 4 (RTK fixed) counts.
--     Fix quality 0 carries no position.
--   * rtk_error: written by a trigger for every reading that isn't RTK fixed.
--   * lte_error: gnss_log_missed_slots() (run every few minutes) logs one per
--     machine per slot when no reading for that slot was received within the
--     grace period, judged by the server's received_at. Slot times are in
--     the machine's local time (machines.timezone, an IANA name the tablet
--     sends). Machines without a live session, marked off duty or offline,
--     or down, are skipped so a switched-off machine isn't an LTE failure.
-- Both tables are append-only for field_app and scoped to the organisation.

ALTER TABLE machines
  ADD COLUMN IF NOT EXISTS timezone varchar,
  ADD COLUMN IF NOT EXISTS duty_status varchar NOT NULL DEFAULT 'on_duty';

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'machines_duty_status_check') THEN
    ALTER TABLE machines ADD CONSTRAINT machines_duty_status_check
      CHECK (duty_status IN ('on_duty', 'off_duty', 'offline'));
  END IF;
END $$;

-- 'HH:MM' on the 24-hour clock.
CREATE OR REPLACE FUNCTION gnss_is_slot(p_slot varchar)
RETURNS boolean
LANGUAGE sql IMMUTABLE AS $$
  SELECT p_slot ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$';
$$;

CREATE OR REPLACE FUNCTION gnss_are_slots(p_slots varchar[])
RETURNS boolean
LANGUAGE sql IMMUTABLE AS $$
  SELECT cardinality(p_slots) <= 24
    AND NOT EXISTS (SELECT 1 FROM unnest(p_slots) s WHERE s IS NULL OR NOT gnss_is_slot(s));
$$;

ALTER TABLE tenants
  ADD COLUMN IF NOT EXISTS gnss_schedule_times varchar[] NOT NULL
    DEFAULT ARRAY['07:00', '15:00']::varchar[];

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'tenants_gnss_schedule_times_check') THEN
    ALTER TABLE tenants ADD CONSTRAINT tenants_gnss_schedule_times_check
      CHECK (gnss_are_slots(gnss_schedule_times));
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS machine_gnss_readings (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_reading_id uuid NOT NULL UNIQUE,
  tenant_id         uuid NOT NULL REFERENCES tenants(id),
  machine_id        uuid NOT NULL REFERENCES machines(id),
  session_id        uuid REFERENCES mc_devices(id) ON DELETE SET NULL,
  taken_at          timestamptz NOT NULL,
  received_at       timestamptz NOT NULL DEFAULT now(),
  lat               double precision CHECK (lat BETWEEN -90 AND 90),
  lng               double precision CHECK (lng BETWEEN -180 AND 180),
  height_m          double precision,
  fix_quality       smallint NOT NULL CHECK (fix_quality BETWEEN 0 AND 9),
  rtk_fixed         boolean GENERATED ALWAYS AS (fix_quality = 4) STORED,
  satellites        smallint CHECK (satellites >= 0),
  hdop              real CHECK (hdop >= 0),
  source            varchar NOT NULL CHECK (source IN ('session', 'schedule')),
  scheduled_slot    varchar CHECK (gnss_is_slot(scheduled_slot)),
  created_at        timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT machine_gnss_readings_slot_check
    CHECK ((source = 'schedule') = (scheduled_slot IS NOT NULL)),
  CONSTRAINT machine_gnss_readings_position_check
    CHECK ((lat IS NULL) = (lng IS NULL)
      AND (fix_quality <> 0 OR (lat IS NULL AND height_m IS NULL)))
);

CREATE INDEX IF NOT EXISTS idx_machine_gnss_readings_machine_taken
  ON machine_gnss_readings (machine_id, taken_at);
CREATE INDEX IF NOT EXISTS idx_machine_gnss_readings_tenant_taken
  ON machine_gnss_readings (tenant_id, taken_at);
CREATE INDEX IF NOT EXISTS idx_machine_gnss_readings_slot
  ON machine_gnss_readings (machine_id, scheduled_slot, received_at)
  WHERE source = 'schedule';

ALTER TABLE machine_gnss_readings ENABLE ROW LEVEL SECURITY;
ALTER TABLE machine_gnss_readings FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS machine_gnss_readings_select ON machine_gnss_readings;
CREATE POLICY machine_gnss_readings_select ON machine_gnss_readings
  FOR SELECT USING (tenant_id = current_tenant_id());
DROP POLICY IF EXISTS machine_gnss_readings_insert ON machine_gnss_readings;
CREATE POLICY machine_gnss_readings_insert ON machine_gnss_readings
  FOR INSERT WITH CHECK (tenant_id = current_tenant_id()
    AND machine_id IN (SELECT id FROM machines WHERE tenant_id = current_tenant_id()));
REVOKE UPDATE, DELETE ON machine_gnss_readings FROM field_app;

CREATE TABLE IF NOT EXISTS machine_gnss_events (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id       uuid NOT NULL REFERENCES tenants(id),
  machine_id      uuid NOT NULL REFERENCES machines(id),
  type            varchar NOT NULL CHECK (type IN ('rtk_error', 'lte_error')),
  occurred_at     timestamptz NOT NULL,
  lat             double precision,
  lng             double precision,
  reading_id      uuid REFERENCES machine_gnss_readings(id),
  scheduled_slot  varchar CHECK (gnss_is_slot(scheduled_slot)),
  -- The instant of the missed slot (lte_error only): one error per slot.
  slot_at         timestamptz,
  details         jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at      timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT machine_gnss_events_shape_check CHECK (
    (type = 'rtk_error' AND reading_id IS NOT NULL AND slot_at IS NULL)
    OR (type = 'lte_error' AND slot_at IS NOT NULL AND scheduled_slot IS NOT NULL))
);

CREATE INDEX IF NOT EXISTS idx_machine_gnss_events_machine_occurred
  ON machine_gnss_events (machine_id, occurred_at);
CREATE INDEX IF NOT EXISTS idx_machine_gnss_events_tenant_occurred
  ON machine_gnss_events (tenant_id, occurred_at);
CREATE UNIQUE INDEX IF NOT EXISTS uq_machine_gnss_events_rtk_reading
  ON machine_gnss_events (reading_id) WHERE type = 'rtk_error';
CREATE UNIQUE INDEX IF NOT EXISTS uq_machine_gnss_events_lte_slot
  ON machine_gnss_events (machine_id, slot_at) WHERE type = 'lte_error';

ALTER TABLE machine_gnss_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE machine_gnss_events FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS machine_gnss_events_select ON machine_gnss_events;
CREATE POLICY machine_gnss_events_select ON machine_gnss_events
  FOR SELECT USING (tenant_id = current_tenant_id());
-- Only the rtk_error trigger inserts as field_app; lte_error comes from the
-- SECURITY DEFINER job below.
DROP POLICY IF EXISTS machine_gnss_events_insert ON machine_gnss_events;
CREATE POLICY machine_gnss_events_insert ON machine_gnss_events
  FOR INSERT WITH CHECK (tenant_id = current_tenant_id() AND type = 'rtk_error');
REVOKE UPDATE, DELETE ON machine_gnss_events FROM field_app;

CREATE OR REPLACE FUNCTION gnss_record_rtk_error()
RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO machine_gnss_events
    (tenant_id, machine_id, type, occurred_at, lat, lng, reading_id, scheduled_slot, details)
  VALUES (NEW.tenant_id, NEW.machine_id, 'rtk_error', NEW.taken_at, NEW.lat, NEW.lng,
    NEW.id, NEW.scheduled_slot,
    jsonb_build_object('fixQuality', NEW.fix_quality, 'satellites', NEW.satellites,
      'hdop', NEW.hdop, 'heightM', NEW.height_m, 'source', NEW.source,
      'sessionId', NEW.session_id, 'receivedAt', NEW.received_at));
  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS trg_machine_gnss_readings_rtk_error ON machine_gnss_readings;
CREATE TRIGGER trg_machine_gnss_readings_rtk_error
  AFTER INSERT ON machine_gnss_readings
  FOR EACH ROW WHEN (NOT NEW.rtk_fixed)
  EXECUTE FUNCTION gnss_record_rtk_error();

-- Logs an lte_error for each schedule slot that ended its grace period in the
-- last p_lookback_hours with no reading for it received within the grace
-- period either side of the slot. Uses the machine's last known position.
-- One container at a time; returns how many errors it logged.
CREATE OR REPLACE FUNCTION gnss_log_missed_slots(p_grace_minutes integer, p_lookback_hours integer)
RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_logged integer;
  v_grace interval := make_interval(mins => p_grace_minutes);
BEGIN
  IF NOT pg_try_advisory_xact_lock(hashtext('gnss_log_missed_slots')) THEN
    RETURN 0;
  END IF;
  WITH watched AS (
    SELECT m.id AS machine_id, m.tenant_id, m.timezone, t.gnss_schedule_times,
      d.id AS session_id, d.paired_at
    FROM machines m
    JOIN tenants t ON t.id = m.tenant_id AND t.deleted_at IS NULL
    JOIN LATERAL (
      SELECT id, paired_at FROM mc_devices
      WHERE machine_id = m.id AND disabled_at IS NULL AND deleted_at IS NULL
      ORDER BY paired_at DESC LIMIT 1) d ON true
    WHERE m.deleted_at IS NULL AND m.timezone IS NOT NULL
      AND m.duty_status = 'on_duty' AND m.status <> 'down'
  ), slots AS (
    SELECT w.*, s.slot,
      (((now() AT TIME ZONE w.timezone)::date - day_back) + s.slot::time)
        AT TIME ZONE w.timezone AS slot_at
    FROM watched w
    CROSS JOIN unnest(w.gnss_schedule_times) AS s(slot)
    CROSS JOIN generate_series(0, 1 + p_lookback_hours / 24) AS day_back
  ), missed AS (
    SELECT s.* FROM slots s
    WHERE s.slot_at + v_grace <= now()
      AND s.slot_at > now() - make_interval(hours => p_lookback_hours)
      AND s.slot_at >= s.paired_at
      AND NOT EXISTS (
        SELECT 1 FROM machine_gnss_readings r
        WHERE r.machine_id = s.machine_id AND r.source = 'schedule'
          AND r.scheduled_slot = s.slot
          AND r.received_at BETWEEN s.slot_at - v_grace AND s.slot_at + v_grace)
  )
  INSERT INTO machine_gnss_events
    (tenant_id, machine_id, type, occurred_at, lat, lng, scheduled_slot, slot_at, details)
  SELECT ms.tenant_id, ms.machine_id, 'lte_error', ms.slot_at + v_grace, loc.lat, loc.lng,
    ms.slot, ms.slot_at,
    jsonb_build_object('timezone', ms.timezone, 'sessionId', ms.session_id,
      'graceMinutes', p_grace_minutes, 'lastReadingId', loc.id,
      'lastPositionAt', loc.taken_at)
  FROM missed ms
  LEFT JOIN LATERAL (
    SELECT r.id, r.lat, r.lng, r.taken_at FROM machine_gnss_readings r
    WHERE r.machine_id = ms.machine_id AND r.lat IS NOT NULL
    ORDER BY r.taken_at DESC LIMIT 1) loc ON true
  ON CONFLICT (machine_id, slot_at) WHERE type = 'lte_error' DO NOTHING;
  GET DIAGNOSTICS v_logged = ROW_COUNT;
  RETURN v_logged;
END;
$$;

REVOKE ALL ON FUNCTION gnss_log_missed_slots(integer, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION gnss_log_missed_slots(integer, integer) TO field_app;

INSERT INTO schema_migrations (version)
VALUES ('0149_machine_gnss')
ON CONFLICT (version) DO NOTHING;
