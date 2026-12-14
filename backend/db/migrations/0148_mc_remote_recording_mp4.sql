-- iOS can't play the viewer's WebM, so the backend makes an MP4 of every
-- recording. Until that is ready the recording stays 'pending', with its
-- WebM in recording_key and no open upload.

ALTER TABLE mc_remote_sessions
  ADD COLUMN IF NOT EXISTS recording_convert_attempts integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS recording_convert_seen_at timestamptz;

-- As 0141, but never for a recording already waiting for its MP4: a late
-- part must not start a second upload over it.
CREATE OR REPLACE FUNCTION mc_remote_recording_start(
  p_session_id uuid, p_key varchar, p_upload_id varchar)
RETURNS mc_remote_sessions
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  s mc_remote_sessions%ROWTYPE;
BEGIN
  UPDATE mc_remote_sessions SET recording_status = 'recording',
    recording_key = p_key, recording_upload_id = p_upload_id, updated_at = now()
  WHERE id = p_session_id AND record AND recording_status = 'pending'
    AND recording_key IS NULL
    AND (status = 'active'
      OR (status = 'ended' AND ended_at > now() - interval '120 seconds'))
  RETURNING * INTO s;
  IF FOUND THEN
    PERFORM mc_remote_announce('remote:recording', s);
    RETURN s;
  END IF;
  SELECT * INTO s FROM mc_remote_sessions WHERE id = p_session_id;
  RETURN s;
END;
$$;

-- The WebM upload is complete: the recording now waits for its MP4.
CREATE OR REPLACE FUNCTION mc_remote_recording_uploaded(p_session_id uuid)
RETURNS SETOF mc_remote_sessions
LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  UPDATE mc_remote_sessions SET
    recording_status = 'pending', recording_upload_id = NULL, updated_at = now()
  WHERE id = p_session_id AND recording_status = 'recording'
  RETURNING *;
$$;
REVOKE ALL ON FUNCTION mc_remote_recording_uploaded(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION mc_remote_recording_uploaded(uuid) TO field_app;

-- Takes one recording to convert: one nobody is converting, or whose
-- converter hasn't been heard from for p_stale_seconds (a restart).
CREATE OR REPLACE FUNCTION mc_remote_convert_claim(p_stale_seconds integer)
RETURNS SETOF mc_remote_sessions
LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  UPDATE mc_remote_sessions SET
    recording_convert_attempts = recording_convert_attempts + 1,
    recording_convert_seen_at = now(), updated_at = now()
  WHERE id = (
    SELECT id FROM mc_remote_sessions
    WHERE recording_status = 'pending' AND recording_key IS NOT NULL
      AND recording_upload_id IS NULL
      AND (recording_convert_seen_at IS NULL
        OR recording_convert_seen_at <= now() - make_interval(secs => p_stale_seconds))
    ORDER BY ended_at
    LIMIT 1
    FOR UPDATE SKIP LOCKED)
  RETURNING *;
$$;
REVOKE ALL ON FUNCTION mc_remote_convert_claim(integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION mc_remote_convert_claim(integer) TO field_app;

-- The converter is still working.
CREATE OR REPLACE FUNCTION mc_remote_convert_seen(p_session_id uuid)
RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  UPDATE mc_remote_sessions SET recording_convert_seen_at = now()
  WHERE id = p_session_id AND recording_status = 'pending';
$$;
REVOKE ALL ON FUNCTION mc_remote_convert_seen(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION mc_remote_convert_seen(uuid) TO field_app;

-- The MP4 is in storage: the recording is completed and plays from it.
-- A recording deleted meanwhile is left as it is.
CREATE OR REPLACE FUNCTION mc_remote_convert_finish(
  p_session_id uuid, p_key varchar, p_transcript_job varchar)
RETURNS mc_remote_sessions
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  s mc_remote_sessions%ROWTYPE;
BEGIN
  UPDATE mc_remote_sessions SET
    recording_status = 'completed', recording_key = p_key,
    transcript_status = CASE WHEN p_transcript_job IS NOT NULL THEN 'processing' ELSE transcript_status END,
    transcript_job = COALESCE(p_transcript_job, transcript_job),
    updated_at = now()
  WHERE id = p_session_id AND recording_status = 'pending'
    AND recording_key IS NOT NULL
  RETURNING * INTO s;
  IF FOUND THEN
    PERFORM mc_remote_announce('remote:recording', s);
    RETURN s;
  END IF;
  SELECT * INTO s FROM mc_remote_sessions WHERE id = p_session_id;
  RETURN s;
END;
$$;
REVOKE ALL ON FUNCTION mc_remote_convert_finish(uuid, varchar, varchar) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION mc_remote_convert_finish(uuid, varchar, varchar) TO field_app;

INSERT INTO schema_migrations (version)
VALUES ('0148_mc_remote_recording_mp4') ON CONFLICT DO NOTHING;
