ALTER TABLE public.razorpay_subscriptions
  ADD COLUMN cancel_at_period_end boolean NOT NULL DEFAULT false;
