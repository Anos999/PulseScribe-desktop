ALTER TABLE public.profiles
  ADD COLUMN deepgram_free_minutes_used integer NOT NULL DEFAULT 0
    CHECK (deepgram_free_minutes_used >= 0);

UPDATE public.profiles
  SET deepgram_free_minutes_used = free_minutes_used;

CREATE TABLE public.deepgram_transcription_sessions (
  user_id uuid PRIMARY KEY REFERENCES public.profiles(id) ON DELETE CASCADE,
  session_id uuid NOT NULL UNIQUE,
  tier public.user_tier NOT NULL,
  started_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  last_heartbeat_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  billed_minutes integer NOT NULL DEFAULT 0 CHECK (billed_minutes >= 0)
);

ALTER TABLE public.deepgram_transcription_sessions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.deepgram_transcription_sessions FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.start_deepgram_transcription_session(
  p_user_id uuid,
  p_session_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
  profile_tier public.user_tier;
  minutes_used integer;
  active_session public.deepgram_transcription_sessions%ROWTYPE;
  stale_end timestamptz;
  stale_minutes integer;
BEGIN
  SELECT tier, deepgram_free_minutes_used
    INTO profile_tier, minutes_used
    FROM public.profiles
    WHERE id = p_user_id
    FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('allowed', false, 'reason', 'profile_not_found');
  END IF;

  SELECT *
    INTO active_session
    FROM public.deepgram_transcription_sessions
    WHERE user_id = p_user_id
    FOR UPDATE;

  IF FOUND THEN
    IF active_session.last_heartbeat_at > clock_timestamp() - interval '2 minutes' THEN
      RETURN jsonb_build_object('allowed', false, 'reason', 'session_active');
    END IF;

    stale_end := LEAST(
      clock_timestamp(),
      active_session.last_heartbeat_at + interval '2 minutes'
    );
    IF active_session.tier = 'FREE' THEN
      stale_minutes := CEIL(
        GREATEST(0, EXTRACT(EPOCH FROM (stale_end - active_session.started_at))) / 60.0
      )::integer;
      minutes_used := LEAST(120, minutes_used + GREATEST(0, stale_minutes - active_session.billed_minutes));
      UPDATE public.profiles
        SET deepgram_free_minutes_used = minutes_used,
            updated_at = clock_timestamp()
        WHERE id = p_user_id;
    END IF;

    DELETE FROM public.deepgram_transcription_sessions
      WHERE user_id = p_user_id;
  END IF;

  IF profile_tier = 'FREE' AND minutes_used >= 120 THEN
    RETURN jsonb_build_object(
      'allowed', false,
      'reason', 'free_limit_reached',
      'usedMinutes', minutes_used,
      'limitMinutes', 120
    );
  END IF;

  INSERT INTO public.deepgram_transcription_sessions (user_id, session_id, tier)
    VALUES (p_user_id, p_session_id, profile_tier);

  RETURN jsonb_build_object(
    'allowed', true,
    'tier', profile_tier,
    'usedMinutes', minutes_used,
    'startedAt', clock_timestamp()
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.bill_deepgram_transcription_session(
  p_user_id uuid,
  p_session_id uuid,
  p_finalize boolean DEFAULT false,
  p_ended_at timestamptz DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
  active_session public.deepgram_transcription_sessions%ROWTYPE;
  minutes_used integer;
  elapsed_seconds numeric;
  target_minutes integer;
  added_minutes integer := 0;
  should_continue boolean := true;
  effective_end timestamptz;
BEGIN
  SELECT deepgram_free_minutes_used
    INTO minutes_used
    FROM public.profiles
    WHERE id = p_user_id
    FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Profile not found for Deepgram session';
  END IF;

  SELECT *
    INTO active_session
    FROM public.deepgram_transcription_sessions
    WHERE user_id = p_user_id
      AND session_id = p_session_id
    FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('active', false, 'continue', false);
  END IF;

  effective_end := CASE
    WHEN p_finalize THEN LEAST(
      COALESCE(p_ended_at, clock_timestamp()),
      clock_timestamp(),
      active_session.last_heartbeat_at + interval '2 minutes'
    )
    ELSE clock_timestamp()
  END;
  elapsed_seconds := GREATEST(
    0,
    EXTRACT(EPOCH FROM (effective_end - active_session.started_at))
  );

  IF active_session.tier = 'FREE' THEN
    target_minutes := CASE
      WHEN p_finalize THEN CEIL(elapsed_seconds / 60.0)::integer
      ELSE FLOOR(elapsed_seconds / 60.0)::integer
    END;
    target_minutes := LEAST(
      target_minutes,
      GREATEST(0, 120 - minutes_used + active_session.billed_minutes)
    );
    added_minutes := GREATEST(0, target_minutes - active_session.billed_minutes);

    IF added_minutes > 0 THEN
      UPDATE public.profiles
        SET deepgram_free_minutes_used = deepgram_free_minutes_used + added_minutes,
            updated_at = clock_timestamp()
        WHERE id = p_user_id
        RETURNING deepgram_free_minutes_used INTO minutes_used;
    END IF;

    IF minutes_used >= 120 THEN
      should_continue := false;
    END IF;
  END IF;

  IF p_finalize OR NOT should_continue THEN
    DELETE FROM public.deepgram_transcription_sessions
      WHERE user_id = p_user_id
        AND session_id = p_session_id;
  ELSE
    UPDATE public.deepgram_transcription_sessions
      SET billed_minutes = active_session.billed_minutes + added_minutes,
          last_heartbeat_at = clock_timestamp()
      WHERE user_id = p_user_id
        AND session_id = p_session_id;
  END IF;

  RETURN jsonb_build_object(
    'active', true,
    'continue', should_continue AND NOT p_finalize,
    'usedMinutes', minutes_used,
    'billedMinutes', active_session.billed_minutes + added_minutes
  );
END;
$$;

REVOKE EXECUTE ON FUNCTION public.start_deepgram_transcription_session(uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.bill_deepgram_transcription_session(uuid, uuid, boolean, timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.start_deepgram_transcription_session(uuid, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.bill_deepgram_transcription_session(uuid, uuid, boolean, timestamptz) TO service_role;
