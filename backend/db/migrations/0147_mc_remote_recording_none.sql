-- A session nothing was ever uploaded for has no recording ('none'), not a
-- failed one: 'failed' is kept for uploaded parts that couldn't be saved.

CREATE OR REPLACE FUNCTION mc_remote_recording_finish(
  p_session_id uuid, p_status varchar, p_error text, p_transcript_job varchar)
RETURNS mc_remote_sessions
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  s mc_remote_sessions%ROWTYPE;
BEGIN
  IF p_status NOT IN ('completed', 'failed', 'none') THEN
    RAISE EXCEPTION 'bad recording status %', p_status USING ERRCODE = 'check_violation';
  END IF;
  UPDATE mc_remote_sessions SET
    recording_status = p_status,
    recording_error = CASE WHEN p_status = 'failed' THEN p_error END,
    recording_upload_id = NULL,
    recording_key = CASE WHEN p_status = 'none' THEN NULL ELSE recording_key END,
    transcript_status = CASE WHEN p_transcript_job IS NOT NULL THEN 'processing' ELSE transcript_status END,
    transcript_job = COALESCE(p_transcript_job, transcript_job),
    updated_at = now()
  WHERE id = p_session_id AND recording_status IN ('pending', 'recording')
  RETURNING * INTO s;
  IF FOUND THEN
    PERFORM mc_remote_announce('remote:recording', s);
    RETURN s;
  END IF;
  SELECT * INTO s FROM mc_remote_sessions WHERE id = p_session_id;
  RETURN s;
END;
$$;
REVOKE ALL ON FUNCTION mc_remote_recording_finish(uuid, varchar, text, varchar) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION mc_remote_recording_finish(uuid, varchar, text, varchar) TO field_app;

INSERT INTO schema_migrations (version)
VALUES ('0147_mc_remote_recording_none') ON CONFLICT DO NOTHING;
