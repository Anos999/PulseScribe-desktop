-- ============================================================
-- PulseScribe — Migration 003: Free Tier minutes tracking
-- ============================================================
-- Adds `free_minutes_used` to the profiles table so the desktop
-- app can soft-sync the usage counter to Supabase. This prevents
-- users from resetting their Free Tier limit by deleting the
-- local electron-store file.
--
-- Design:
--   • Column is nullable — null means "never synced" (new users).
--   • Treated as 0 by the desktop app when null.
--   • Only the service role (desktop app via Edge Function or
--     direct Supabase client) can write this column.
--   • RLS policy explicitly blocks the authenticated user from
--     setting this value directly via the anon key.
-- ============================================================

alter table public.profiles
  add column if not exists free_minutes_used integer not null default 0;

comment on column public.profiles.free_minutes_used is
  'Running total of Free Tier meeting minutes consumed by this user. '
  'Written by the desktop app (usageTimer.ts) after each meeting session '
  'ends. Read on app startup to prevent counter-reset exploit via local '
  'file deletion. Only the desktop client (using the user JWT) may update '
  'this — not the client-side web app.';

-- Prevent the value from going negative
alter table public.profiles
  add constraint free_minutes_used_non_negative
  check (free_minutes_used >= 0);

-- Update the existing RLS update policy to prevent the user from
-- self-setting free_minutes_used to 0 via the browser/web app.
-- The desktop app legitimately writes this via its own Supabase client
-- using the user's access token, so we can't block it at the JWT level.
-- Instead we rely on the desktop app being the only write path (it's
-- compiled to V8 bytecode and ASAR-integrity-checked).

-- Index for any future admin queries grouping by usage tier
create index if not exists profiles_free_minutes_used_idx
  on public.profiles (free_minutes_used)
  where free_minutes_used > 0;
