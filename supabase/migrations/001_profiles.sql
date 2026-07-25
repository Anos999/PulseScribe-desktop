-- ============================================================
-- PulseScribe — Migration 001: profiles table
-- ============================================================
-- Run via:  supabase db push
-- Or apply manually in the Supabase SQL editor.
--
-- Creates:
--   • user_tier enum type
--   • public.profiles table (linked 1-to-1 with auth.users)
--   • Row Level Security policies
--   • handle_new_user() trigger function (auto-creates FREE profile on signup)
-- ============================================================

-- ── 1. Enum ─────────────────────────────────────────────────────────────────
create type public.user_tier as enum ('FREE', 'PLUS', 'PRO');

-- ── 2. Profiles table ───────────────────────────────────────────────────────
create table public.profiles (
  id                uuid        primary key
                                references auth.users (id) on delete cascade,
  email             text        not null,
  tier              public.user_tier not null default 'FREE',
  slack_webhook_url text        null,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now()
);

comment on table public.profiles is
  'One row per authenticated user. Stores the subscription tier and optional '
  'Slack webhook URL for Pro users.';

comment on column public.profiles.tier is
  'FREE: BYOK, raw transcript only. '
  'PLUS: Hosted AI, executive summary. '
  'PRO: Plus + diarization, screen snapshots, Slack sync.';

comment on column public.profiles.slack_webhook_url is
  'Slack Incoming Webhook URL for Pro users. '
  'Read server-side by sync-slack Edge Function — never sent to the client.';

-- ── 3. updated_at trigger ───────────────────────────────────────────────────
create or replace function public.set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

create trigger profiles_set_updated_at
  before update on public.profiles
  for each row
  execute function public.set_updated_at();

-- ── 4. Row Level Security ───────────────────────────────────────────────────
alter table public.profiles enable row level security;

-- Users can read their own profile only.
create policy "profiles: select own"
  on public.profiles
  for select
  using (auth.uid() = id);

-- Users can update their own profile (e.g. slack_webhook_url).
-- They cannot change their own tier — that must be done server-side
-- (by a Stripe webhook handler or admin function using the service role).
create policy "profiles: update own non-tier fields"
  on public.profiles
  for update
  using (auth.uid() = id)
  with check (
    auth.uid() = id
    -- Prevent the user from self-upgrading their tier via the client.
    and tier = (select tier from public.profiles where id = auth.uid())
  );

-- ── 5. Auto-create profile on new sign-up ───────────────────────────────────
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.profiles (id, email, tier)
  values (
    new.id,
    coalesce(new.email, ''),
    'FREE'
  );
  return new;
end;
$$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row
  execute function public.handle_new_user();

-- ── 6. Admin helper: upgrade a user's tier (service role only) ──────────────
-- Call this from your Stripe webhook handler (a separate Edge Function or
-- backend service) using the service role key.
create or replace function public.admin_set_user_tier(
  target_user_id uuid,
  new_tier        public.user_tier
)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  update public.profiles
  set    tier = new_tier,
         updated_at = now()
  where  id = target_user_id;

  if not found then
    raise exception 'User % not found in profiles', target_user_id;
  end if;
end;
$$;

-- Revoke public execute on the admin function — only service role can call it.
revoke execute on function public.admin_set_user_tier(uuid, public.user_tier) from public;
revoke execute on function public.admin_set_user_tier(uuid, public.user_tier) from anon;
revoke execute on function public.admin_set_user_tier(uuid, public.user_tier) from authenticated;
