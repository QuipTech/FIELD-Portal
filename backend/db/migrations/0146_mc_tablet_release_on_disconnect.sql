-- A tablet belongs to an organisation only while it is connected to one of
-- its machines (0143 kept it for good after the first add).
--   * Ending a tablet's connection, from the Portal or from the tablet, also
--     releases it: any organisation can add it with its FIELD ID and password.
--   * Adding a tablet that is connected to another organisation says so, but
--     only once the password is right, so a wrong guess still can't tell an
--     unknown ID from a connected one.

-- Replaces 0128's: also releases the tablet the connection belonged to.
CREATE OR REPLACE FUNCTION mc_end_device(p_device_id uuid, p_reason varchar)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_device mc_devices%ROWTYPE;
BEGIN
  SELECT * INTO v_device FROM mc_devices WHERE id = p_device_id AND disabled_at IS NULL;
  IF NOT FOUND THEN
    RETURN;
  END IF;
  PERFORM set_config('app.mc_end_reason', p_reason, true);
  UPDATE mc_device_credentials SET revoked_at = now()
  WHERE device_id = p_device_id AND (revoked_at IS NULL OR revoked_at > now());
  UPDATE mc_devices SET disabled_at = now(), online_socket_id = NULL, online_since = NULL
  WHERE id = p_device_id;
  UPDATE mc_tablets SET tenant_id = NULL, device_id = NULL,
    failed_attempts = 0, locked_until = NULL, updated_at = now()
  WHERE device_id = p_device_id;
  INSERT INTO audit_logs (tenant_id, user_id, action, entity_type, entity_id, metadata)
  VALUES (v_device.tenant_id, NULL, 'delete', 'mc_device', p_device_id,
    jsonb_build_object('machineId', v_device.machine_id, 'reason', p_reason));
  PERFORM set_config('app.mc_end_reason', '', true);
END;
$$;

-- Tablets disconnected before this migration still hold their organisation.
UPDATE mc_tablets t SET tenant_id = NULL, device_id = NULL,
  failed_attempts = 0, locked_until = NULL, updated_at = now()
WHERE t.device_id IS NOT NULL AND NOT EXISTS (
  SELECT 1 FROM mc_devices d
  WHERE d.id = t.device_id AND d.disabled_at IS NULL AND d.deleted_at IS NULL);

-- Replaces 0143's. Another organisation's tablet now returns its row too,
-- flagged, so the caller can check the password before saying it is taken.
-- The attempt is still counted, so guessing its password stays limited.
DROP FUNCTION IF EXISTS mc_tablet_password_attempt(varchar, uuid);
CREATE FUNCTION mc_tablet_password_attempt(p_field_id varchar, p_machine_id uuid)
RETURNS TABLE (tablet_id uuid, password_hash varchar, machine_id uuid,
               connected_to_other_organisation boolean)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  t mc_tablets%ROWTYPE;
  v_machine_id uuid;
  v_attempts integer;
  v_other boolean;
BEGIN
  IF current_app_user_id() IS NULL OR current_tenant_id() IS NULL THEN
    RAISE EXCEPTION 'no person in this request' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT * INTO t FROM mc_tablets mt WHERE mt.field_id = p_field_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN;
  END IF;
  SELECT d.machine_id INTO v_machine_id FROM mc_devices d
  WHERE d.id = t.device_id AND d.disabled_at IS NULL AND d.deleted_at IS NULL;
  v_other := t.tenant_id IS NOT NULL
    AND t.tenant_id IS DISTINCT FROM current_tenant_id()
    AND t.tenant_id IS DISTINCT FROM mc_connectable_machine_tenant(p_machine_id)
    AND mc_connectable_machine_tenant(v_machine_id) IS NULL;
  IF t.locked_until > now() THEN
    RAISE EXCEPTION 'tablet_locked';
  END IF;
  v_attempts := CASE WHEN t.locked_until IS NULL THEN t.failed_attempts ELSE 0 END + 1;
  UPDATE mc_tablets mt SET failed_attempts = v_attempts,
    locked_until = CASE WHEN v_attempts >= 5 THEN now() + interval '15 minutes' END
  WHERE mt.id = t.id;
  RETURN QUERY SELECT t.id, t.password_hash,
    CASE WHEN v_other THEN NULL ELSE v_machine_id END, v_other;
END;
$$;

REVOKE ALL ON FUNCTION mc_tablet_password_attempt(varchar, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION mc_tablet_password_attempt(varchar, uuid) TO field_app;

INSERT INTO schema_migrations (version)
VALUES ('0146_mc_tablet_release_on_disconnect')
ON CONFLICT (version) DO NOTHING;
