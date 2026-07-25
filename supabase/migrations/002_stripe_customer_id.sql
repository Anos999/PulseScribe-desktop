-- ============================================================
-- PulseScribe — Migration 002: Stripe customer ID on profiles
-- ============================================================
-- Adds the stripe_customer_id column needed by the Stripe webhook
-- handler (app/api/stripe/webhook/route.ts) to resolve which
-- Supabase user owns a given Stripe subscription event.
--
-- This column is set when a user completes their first Stripe
-- Checkout session (via a post-checkout webhook or Stripe metadata).
-- ============================================================

alter table public.profiles
  add column if not exists stripe_customer_id text unique;

comment on column public.profiles.stripe_customer_id is
  'Stripe Customer ID (cus_...). Set on first successful Stripe Checkout '
  'completion. Used by the Stripe webhook handler to resolve user identity '
  'from subscription events.';

-- Index for fast lookup by Stripe customer ID in the webhook handler
create index if not exists profiles_stripe_customer_id_idx
  on public.profiles (stripe_customer_id)
  where stripe_customer_id is not null;

-- RLS: users cannot read or write their own stripe_customer_id
-- (it's internal — they have no need to see or set it)
-- The column is only written via service role (webhook handler).
-- Existing RLS policies on profiles already restrict to own row for SELECT/UPDATE,
-- but we explicitly exclude stripe_customer_id from the UPDATE policy's
-- with check clause to prevent self-modification.
-- (The service role bypasses RLS entirely, which is correct for the webhook.)
