CREATE TABLE public.razorpay_webhook_locks (
  provider_subscription_id text PRIMARY KEY,
  lock_token uuid NOT NULL,
  locked_until timestamptz NOT NULL
);

ALTER TABLE public.razorpay_webhook_locks ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION public.claim_razorpay_webhook_lock(
  p_provider_subscription_id text,
  p_lock_token uuid
)
RETURNS boolean
LANGUAGE sql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
  WITH claimed AS (
    INSERT INTO public.razorpay_webhook_locks (
      provider_subscription_id,
      lock_token,
      locked_until
    )
    VALUES (
      p_provider_subscription_id,
      p_lock_token,
      clock_timestamp() + interval '2 minutes'
    )
    ON CONFLICT (provider_subscription_id) DO UPDATE
      SET lock_token = EXCLUDED.lock_token,
          locked_until = EXCLUDED.locked_until
      WHERE public.razorpay_webhook_locks.locked_until <= clock_timestamp()
    RETURNING 1
  )
  SELECT EXISTS (SELECT 1 FROM claimed);
$$;

CREATE OR REPLACE FUNCTION public.apply_razorpay_subscription_state(
  p_provider_subscription_id text,
  p_lock_token uuid,
  p_user_id uuid,
  p_tier public.user_tier,
  p_status text,
  p_checkout_url text
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
  current_token uuid;
  current_lock_expiry timestamptz;
  mapped_user_id uuid;
  resulting_tier public.user_tier;
BEGIN
  SELECT lock_token, locked_until
    INTO current_token, current_lock_expiry
    FROM public.razorpay_webhook_locks
    WHERE provider_subscription_id = p_provider_subscription_id
    FOR UPDATE;

  IF NOT FOUND
     OR current_token IS DISTINCT FROM p_lock_token
     OR current_lock_expiry <= clock_timestamp() THEN
    RETURN false;
  END IF;

  SELECT user_id
    INTO mapped_user_id
    FROM public.razorpay_subscriptions
    WHERE provider_subscription_id = p_provider_subscription_id;

  IF FOUND AND mapped_user_id IS DISTINCT FROM p_user_id THEN
    RAISE EXCEPTION 'Subscription account reference conflicts with stored mapping';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended(p_user_id::text, 0));

  INSERT INTO public.razorpay_subscriptions (
    user_id,
    provider_subscription_id,
    tier,
    status,
    checkout_url,
    updated_at
  )
  VALUES (
    p_user_id,
    p_provider_subscription_id,
    p_tier::text,
    p_status,
    p_checkout_url,
    now()
  )
  ON CONFLICT (provider_subscription_id) DO UPDATE
    SET tier = EXCLUDED.tier,
        status = EXCLUDED.status,
        checkout_url = EXCLUDED.checkout_url,
        updated_at = EXCLUDED.updated_at;

  SELECT CASE
    WHEN bool_or(tier = 'PRO') THEN 'PRO'::public.user_tier
    WHEN bool_or(tier = 'PLUS') THEN 'PLUS'::public.user_tier
    ELSE 'FREE'::public.user_tier
  END
    INTO resulting_tier
    FROM public.razorpay_subscriptions
    WHERE user_id = p_user_id
      AND status = 'active';

  UPDATE public.profiles
    SET tier = resulting_tier,
        updated_at = now()
    WHERE id = p_user_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'PulseScribe profile does not exist for subscription user';
  END IF;

  DELETE FROM public.razorpay_webhook_locks
    WHERE provider_subscription_id = p_provider_subscription_id
      AND lock_token = p_lock_token;

  RETURN true;
END;
$$;

CREATE OR REPLACE FUNCTION public.release_razorpay_webhook_lock(
  p_provider_subscription_id text,
  p_lock_token uuid
)
RETURNS void
LANGUAGE sql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
  DELETE FROM public.razorpay_webhook_locks
    WHERE provider_subscription_id = p_provider_subscription_id
      AND lock_token = p_lock_token;
$$;

REVOKE ALL ON TABLE public.razorpay_webhook_locks FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.claim_razorpay_webhook_lock(text, uuid) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.apply_razorpay_subscription_state(text, uuid, uuid, public.user_tier, text, text) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.release_razorpay_webhook_lock(text, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_razorpay_webhook_lock(text, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.apply_razorpay_subscription_state(text, uuid, uuid, public.user_tier, text, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.release_razorpay_webhook_lock(text, uuid) TO service_role;
