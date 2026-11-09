-- Server-maintained Razorpay subscriptions. The service role owns this table;
-- client roles receive no policies and cannot change subscription state.
CREATE TABLE public.razorpay_subscriptions (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  provider_subscription_id text NOT NULL UNIQUE,
  tier text NOT NULL CHECK (tier IN ('PLUS', 'PRO')),
  status text NOT NULL,
  checkout_url text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX razorpay_subscriptions_user_status_idx
  ON public.razorpay_subscriptions (user_id, status);

ALTER TABLE public.razorpay_subscriptions ENABLE ROW LEVEL SECURITY;
