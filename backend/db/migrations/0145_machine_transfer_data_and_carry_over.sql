-- Machine transfers, three changes:
--   * move_all_data: for a machine set up in the wrong organisation. Its
--     numbers, site, history, photos, documents, resolutions and support
--     cases move with it. AI conversations stay with the people who had them.
--     Left off (a sale), they stay with the seller as before.
--   * The month the seller pays for isn't lost: the machine arrives active,
--     with machines.active_until and no activation interval, so the receiving
--     organisation isn't billed. It leaves active on that day unless they
--     keep it, which starts their billing from that day.
--   * The machine's tablet is disconnected and released, so the receiving
--     organisation can add it.

ALTER TABLE billing.machine_transfers
  ADD COLUMN IF NOT EXISTS move_all_data boolean NOT NULL DEFAULT false;

-- The first day it is no longer covered; NULL for every other machine.
ALTER TABLE machines ADD COLUMN IF NOT EXISTS active_until date;

CREATE INDEX IF NOT EXISTS idx_machines_active_until
  ON machines (active_until) WHERE active_until IS NOT NULL;

CREATE OR REPLACE FUNCTION clear_active_until_when_not_active()
RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.lifecycle_state <> 'active' THEN
    NEW.active_until := NULL;
  END IF;
  RETURN NEW;
END
$$;

DROP TRIGGER IF EXISTS trg_machines_clear_active_until ON machines;
CREATE TRIGGER trg_machines_clear_active_until
  BEFORE UPDATE OF lifecycle_state ON machines
  FOR EACH ROW EXECUTE FUNCTION clear_active_until_when_not_active();

-- Ends a machine's billing on p_billing_end. A kept machine's interval can
-- start on that very day: it never counted, so it is removed instead.
CREATE OR REPLACE FUNCTION billing.end_machine_intervals(p_machine_id uuid, p_billing_end date)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  UPDATE billing.machine_activations
  SET deleted_at = now(), deactivation_requested_at = now(), updated_at = now()
  WHERE machine_id = p_machine_id AND billing_end IS NULL AND deleted_at IS NULL
    AND activated_on >= p_billing_end;
  UPDATE billing.machine_activations
  SET billing_end = p_billing_end, deactivation_requested_at = now(), updated_at = now()
  WHERE machine_id = p_machine_id AND billing_end IS NULL AND deleted_at IS NULL;
END;
$$;

-- As in 0097, with end_machine_intervals.
CREATE OR REPLACE FUNCTION billing.apply_machine_transition(
  p_machine_id          uuid,
  p_tenant_id           uuid,
  p_billing_account_id  uuid,
  p_from_state          varchar,
  p_to_state            varchar,
  p_activated_on        date,
  p_billing_end         date,
  p_actor_user_id       uuid,
  p_reason              text,
  p_transfer_id         uuid
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_event_id uuid;
BEGIN
  UPDATE machines SET lifecycle_state = p_to_state
  WHERE id = p_machine_id AND tenant_id = p_tenant_id
    AND lifecycle_state = p_from_state AND deleted_at IS NULL;
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  IF p_from_state = 'active' THEN
    PERFORM billing.end_machine_intervals(p_machine_id, p_billing_end);
  END IF;

  IF p_to_state = 'active' THEN
    INSERT INTO billing.machine_activations
      (machine_id, billing_account_id, activated_on, actor_user_id, reason)
    VALUES (p_machine_id, p_billing_account_id, p_activated_on, p_actor_user_id, p_reason);
  END IF;

  INSERT INTO billing.machine_lifecycle_events
    (machine_id, tenant_id, from_state, to_state, actor_user_id, reason, transfer_id)
  VALUES
    (p_machine_id, p_tenant_id, p_from_state, p_to_state, p_actor_user_id, p_reason, p_transfer_id)
  RETURNING id INTO v_event_id;
  RETURN v_event_id;
END;
$$;

-- The machine's records beyond the machine itself, for move_all_data.
CREATE OR REPLACE FUNCTION billing.move_machine_records(
  p_machine_id uuid, p_from_tenant_id uuid, p_to_tenant_id uuid)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  UPDATE technical_attachments SET tenant_id = p_to_tenant_id
  WHERE tenant_id = p_from_tenant_id AND history_entry_id IN (
    SELECT id FROM technical_history_entries WHERE machine_id = p_machine_id);
  UPDATE technical_history_entries SET tenant_id = p_to_tenant_id
  WHERE tenant_id = p_from_tenant_id AND machine_id = p_machine_id;
  UPDATE component_replacement_records SET tenant_id = p_to_tenant_id
  WHERE tenant_id = p_from_tenant_id AND installed_component_id IN (
    SELECT c.id FROM installed_components c
    JOIN installed_systems s ON s.id = c.installed_system_id
    WHERE s.machine_id = p_machine_id);
  UPDATE resolution_records SET tenant_id = p_to_tenant_id
  WHERE tenant_id = p_from_tenant_id AND machine_id = p_machine_id;
  UPDATE machine_status_events SET tenant_id = p_to_tenant_id
  WHERE tenant_id = p_from_tenant_id AND machine_id = p_machine_id;
  UPDATE machine_photos SET tenant_id = p_to_tenant_id
  WHERE tenant_id = p_from_tenant_id AND machine_id = p_machine_id;
  UPDATE machine_documents SET tenant_id = p_to_tenant_id
  WHERE tenant_id = p_from_tenant_id AND machine_id = p_machine_id;

  UPDATE support_updates SET tenant_id = p_to_tenant_id
  WHERE tenant_id = p_from_tenant_id AND support_case_id IN (
    SELECT id FROM support_cases WHERE machine_id = p_machine_id);
  UPDATE support_attachments SET tenant_id = p_to_tenant_id
  WHERE tenant_id = p_from_tenant_id AND support_case_id IN (
    SELECT id FROM support_cases WHERE machine_id = p_machine_id);
  UPDATE support_escalations SET tenant_id = p_to_tenant_id
  WHERE tenant_id = p_from_tenant_id AND support_case_id IN (
    SELECT id FROM support_cases WHERE machine_id = p_machine_id);
  UPDATE case_events SET tenant_id = p_to_tenant_id
  WHERE tenant_id = p_from_tenant_id AND support_case_id IN (
    SELECT id FROM support_cases WHERE machine_id = p_machine_id);
  UPDATE support_cases SET tenant_id = p_to_tenant_id
  WHERE tenant_id = p_from_tenant_id AND machine_id = p_machine_id;
END;
$$;

-- Disconnects the machine's tablet and unbinds every tablet last added to
-- it, so another organisation can add it with its FIELD ID and password.
CREATE OR REPLACE FUNCTION billing.release_machine_tablets(
  p_machine_id uuid, p_from_tenant_id uuid)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  PERFORM mc_end_device(d.id, 'portal_disconnected') FROM mc_devices d
  WHERE d.machine_id = p_machine_id AND d.disabled_at IS NULL;
  UPDATE mc_tablets SET tenant_id = NULL, device_id = NULL,
    failed_attempts = 0, locked_until = NULL, updated_at = now()
  WHERE tenant_id = p_from_tenant_id AND device_id IN (
    SELECT id FROM mc_devices WHERE machine_id = p_machine_id);
  UPDATE mc_pairing_codes SET revoked_at = now()
  WHERE machine_id = p_machine_id AND used_at IS NULL AND revoked_at IS NULL;
END;
$$;

-- Replaces 0100's.
CREATE OR REPLACE FUNCTION billing.complete_machine_transfer(
  p_transfer_id    uuid,
  p_billing_end    date,
  p_actor_user_id  uuid,
  p_reason         text
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_transfer billing.machine_transfers%ROWTYPE;
BEGIN
  SELECT * INTO v_transfer FROM billing.machine_transfers
  WHERE id = p_transfer_id AND status = 'requested' AND deleted_at IS NULL
  FOR UPDATE;
  IF NOT FOUND THEN
    RETURN false;
  END IF;

  -- The seller's people never move with it (created_by).
  UPDATE machines
  SET tenant_id = v_transfer.to_tenant_id, active_until = p_billing_end,
      fleet_number = CASE WHEN v_transfer.move_all_data THEN fleet_number END,
      asset_number = CASE WHEN v_transfer.move_all_data THEN asset_number END,
      site = CASE WHEN v_transfer.move_all_data THEN site END,
      created_by = NULL, updated_at = now()
  WHERE id = v_transfer.machine_id AND tenant_id = v_transfer.from_tenant_id
    AND lifecycle_state = 'active' AND deleted_at IS NULL;
  IF NOT FOUND THEN
    RETURN false;
  END IF;

  PERFORM billing.end_machine_intervals(v_transfer.machine_id, p_billing_end);
  PERFORM billing.release_machine_tablets(v_transfer.machine_id, v_transfer.from_tenant_id);
  DELETE FROM machine_assignments
  WHERE machine_id = v_transfer.machine_id AND tenant_id = v_transfer.from_tenant_id;

  UPDATE installed_components SET tenant_id = v_transfer.to_tenant_id
  WHERE tenant_id = v_transfer.from_tenant_id
    AND installed_system_id IN (
      SELECT id FROM installed_systems WHERE machine_id = v_transfer.machine_id);
  UPDATE installed_systems SET tenant_id = v_transfer.to_tenant_id
  WHERE machine_id = v_transfer.machine_id AND tenant_id = v_transfer.from_tenant_id;

  UPDATE configuration_snapshot_items SET tenant_id = v_transfer.to_tenant_id
  WHERE tenant_id = v_transfer.from_tenant_id
    AND snapshot_id IN (
      SELECT id FROM configuration_snapshots WHERE machine_id = v_transfer.machine_id);
  UPDATE configuration_snapshots
  SET tenant_id = v_transfer.to_tenant_id, taken_by = NULL
  WHERE machine_id = v_transfer.machine_id AND tenant_id = v_transfer.from_tenant_id;

  IF v_transfer.move_all_data THEN
    PERFORM billing.move_machine_records(
      v_transfer.machine_id, v_transfer.from_tenant_id, v_transfer.to_tenant_id);
  END IF;

  INSERT INTO billing.machine_lifecycle_events
    (machine_id, tenant_id, from_state, to_state, actor_user_id, reason, transfer_id)
  VALUES
    (v_transfer.machine_id, v_transfer.from_tenant_id, 'active', 'sold',
     p_actor_user_id, p_reason, p_transfer_id),
    (v_transfer.machine_id, v_transfer.to_tenant_id, 'sold', 'active',
     p_actor_user_id, 'Received by transfer', p_transfer_id);
  RETURN true;
END;
$$;

-- The receiving organisation keeps a carried-over machine: its billing
-- starts on the day the cover ends. NULL when it isn't carried over.
CREATE OR REPLACE FUNCTION billing.keep_machine_active(
  p_machine_id uuid, p_tenant_id uuid, p_billing_account_id uuid, p_actor_user_id uuid)
RETURNS date
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_from date;
BEGIN
  SELECT active_until INTO v_from FROM machines
  WHERE id = p_machine_id AND tenant_id = p_tenant_id
    AND lifecycle_state = 'active' AND deleted_at IS NULL
  FOR UPDATE;
  IF v_from IS NULL THEN
    RETURN NULL;
  END IF;
  INSERT INTO billing.machine_activations
    (machine_id, billing_account_id, activated_on, actor_user_id, reason)
  VALUES (p_machine_id, p_billing_account_id, v_from, p_actor_user_id, 'Kept active after transfer');
  UPDATE machines SET active_until = NULL, updated_at = now() WHERE id = p_machine_id;
  INSERT INTO billing.machine_lifecycle_events
    (machine_id, tenant_id, from_state, to_state, actor_user_id, reason)
  VALUES (p_machine_id, p_tenant_id, 'active', 'active', p_actor_user_id, 'Kept active after transfer');
  RETURN v_from;
END;
$$;

-- Takes carried-over machines out of active once their cover has ended.
CREATE OR REPLACE FUNCTION billing.end_carried_over_machines(p_today date)
RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_count integer;
BEGIN
  WITH ended AS (
    UPDATE machines SET lifecycle_state = 'registered', updated_at = now()
    WHERE active_until <= p_today AND lifecycle_state = 'active' AND deleted_at IS NULL
    RETURNING id, tenant_id
  )
  INSERT INTO billing.machine_lifecycle_events
    (machine_id, tenant_id, from_state, to_state, reason)
  SELECT id, tenant_id, 'active', 'registered', 'The previous owner''s paid month ended'
  FROM ended;
  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count;
END;
$$;

REVOKE ALL ON FUNCTION billing.end_machine_intervals(uuid, date) FROM PUBLIC;
REVOKE ALL ON FUNCTION billing.move_machine_records(uuid, uuid, uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION billing.release_machine_tablets(uuid, uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION billing.keep_machine_active(uuid, uuid, uuid, uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION billing.end_carried_over_machines(date) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION billing.keep_machine_active(uuid, uuid, uuid, uuid) TO field_service;
GRANT EXECUTE ON FUNCTION billing.end_carried_over_machines(date) TO field_service;

INSERT INTO schema_migrations (version)
VALUES ('0145_machine_transfer_data_and_carry_over')
ON CONFLICT (version) DO NOTHING;
