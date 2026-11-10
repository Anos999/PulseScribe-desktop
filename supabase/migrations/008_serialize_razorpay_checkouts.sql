CREATE TABLE public.razorpay_checkout_locks (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  tier text NOT NULL CHECK (tier IN ('PLUS', 'PRO')),
  lock_token uuid NOT NULL,
  locked_until timestamptz NOT NULL
);

ALTER TABLE public.razorpay_checkout_locks ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.razorpay_checkout_locks FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.claim_razorpay_checkout_lock(
  p_user_id uuid,
  p_tier text,
  p_lock_token uuid
)
RETURNS boolean
LANGUAGE sql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
  WITH claimed AS (
    INSERT INTO public.razorpay_checkout_locks (
      user_id,
      tier,
      lock_token,
      locked_until
    )
    VALUES (
      p_user_id,
      p_tier,
      p_lock_token,
      clock_timestamp() + interval '5 minutes'
    )
    ON CONFLICT (user_id) DO UPDATE
      SET tier = EXCLUDED.tier,
          lock_token = EXCLUDED.lock_token,
          locked_until = EXCLUDED.locked_until
      WHERE public.razorpay_checkout_locks.locked_until <= clock_timestamp()
    RETURNING 1
  )
  SELECT EXISTS (SELECT 1 FROM claimed);
$$;

CREATE OR REPLACE FUNCTION public.release_razorpay_checkout_lock(
  p_user_id uuid,
  p_lock_token uuid
)
RETURNS void
LANGUAGE sql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
  DELETE FROM public.razorpay_checkout_locks
    WHERE user_id = p_user_id
      AND lock_token = p_lock_token;
$$;

REVOKE EXECUTE ON FUNCTION public.claim_razorpay_checkout_lock(uuid, text, uuid) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.release_razorpay_checkout_lock(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_razorpay_checkout_lock(uuid, text, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.release_razorpay_checkout_lock(uuid, uuid) TO service_role;
