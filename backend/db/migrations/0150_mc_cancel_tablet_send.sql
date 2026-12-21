-- Machine Control, "Send to tablet": cancel a send, and remove a finished one
-- from the list.
--   * A tablet gets one delivery at a time, oldest first, so one it never
--     finishes holds back every later send. Cancelling ends a waiting or
--     downloading delivery as 'failed' (a status tablets and apps already
--     know) with cancelled_at set, and the tablet's next poll gets the next.
--   * Removing hides a finished send from the Portal's list only. Its history
--     entry, and the file on the tablet, stay.
-- Both are for the sending and the machine's owning organisation; the backend
-- checks the person's permission and access to the machine first.

ALTER TABLE mc_design_deliveries ADD COLUMN IF NOT EXISTS cancelled_at timestamptz;
ALTER TABLE technical_history_entries ADD COLUMN IF NOT EXISTS send_hidden_at timestamptz;

-- As 0144, plus "cancelled".
CREATE OR REPLACE FUNCTION mc_file_send(p_delivery_id uuid)
RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT jsonb_build_object(
    'id', d.id,
    'sendId', d.batch_id,
    'status', CASE WHEN d.status IN ('waiting', 'downloading') AND md.id IS NULL
      THEN 'failed' ELSE d.status END,
    'error', CASE WHEN d.status IN ('waiting', 'downloading') AND md.id IS NULL
      THEN 'The tablet was disconnected. Send again after adding a tablet.' ELSE d.error END,
    'cancelled', d.cancelled_at IS NOT NULL,
    'createdAt', d.created_at,
    'updatedAt', d.updated_at,
    'files', (SELECT jsonb_agg(jsonb_build_object(
        'name', f.file->>'path', 'sizeBytes', (f.file->>'sizeBytes')::bigint) ORDER BY f.position)
      FROM jsonb_array_elements(v.files) WITH ORDINALITY AS f(file, position)))
  FROM mc_design_deliveries d
  JOIN mc_design_versions v ON v.id = d.version_id
  LEFT JOIN mc_devices md ON md.id = d.device_id
    AND md.disabled_at IS NULL AND md.deleted_at IS NULL
  WHERE d.id = p_delivery_id
    AND d.machine_id IN (SELECT machine_id FROM accessible_machines());
$$;

-- 'cancelled' (also when it already was), 'finished' when it had arrived or
-- failed, or NULL when there is no such send. Takes the lock the tablet's own
-- status updates take, so a send can't be both cancelled and arrived.
CREATE OR REPLACE FUNCTION mc_file_send_cancel(p_machine_id uuid, p_delivery_id uuid)
RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_device_id uuid;
  v_cancelled_at timestamptz;
BEGIN
  SELECT d.device_id INTO v_device_id FROM mc_design_deliveries d
  WHERE d.id = p_delivery_id AND d.machine_id = p_machine_id
    AND current_tenant_id() IN (d.sender_tenant_id, d.device_tenant_id)
    AND EXISTS (SELECT 1 FROM technical_history_entries e WHERE e.design_delivery_id = d.id);
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(v_device_id::text, 1));
  UPDATE mc_design_deliveries
  SET status = 'failed', error = 'Cancelled in the Portal.', cancelled_at = now(), updated_at = now()
  WHERE id = p_delivery_id AND status IN ('waiting', 'downloading');
  SELECT d.cancelled_at INTO v_cancelled_at FROM mc_design_deliveries d WHERE d.id = p_delivery_id;
  RETURN CASE WHEN v_cancelled_at IS NULL THEN 'finished' ELSE 'cancelled' END;
END;
$$;
REVOKE ALL ON FUNCTION mc_file_send_cancel(uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION mc_file_send_cancel(uuid, uuid) TO field_app;

-- 'hidden', 'pending' while the tablet can still receive it, or NULL when
-- there is no such send.
CREATE OR REPLACE FUNCTION mc_file_send_hide(p_machine_id uuid, p_delivery_id uuid)
RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_status text;
BEGIN
  SELECT mc_file_send(d.id)->>'status' INTO v_status FROM mc_design_deliveries d
  WHERE d.id = p_delivery_id AND d.machine_id = p_machine_id
    AND current_tenant_id() IN (d.sender_tenant_id, d.device_tenant_id)
    AND EXISTS (SELECT 1 FROM technical_history_entries e WHERE e.design_delivery_id = d.id);
  IF v_status IS NULL THEN
    RETURN NULL;
  END IF;
  IF v_status IN ('waiting', 'downloading') THEN
    RETURN 'pending';
  END IF;
  UPDATE technical_history_entries SET send_hidden_at = now()
  WHERE design_delivery_id = p_delivery_id AND send_hidden_at IS NULL;
  RETURN 'hidden';
END;
$$;
REVOKE ALL ON FUNCTION mc_file_send_hide(uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION mc_file_send_hide(uuid, uuid) TO field_app;

INSERT INTO schema_migrations (version)
VALUES ('0150_mc_cancel_tablet_send')
ON CONFLICT (version) DO NOTHING;
