create table public.desktop_auth_handoffs (
  code_hash text primary key,
  code_challenge text not null
    check (code_challenge ~ '^[A-Za-z0-9_-]{43}$'),
  user_id uuid not null references auth.users (id) on delete cascade,
  access_token text not null,
  refresh_token text not null,
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);

create index desktop_auth_handoffs_expires_at_idx
  on public.desktop_auth_handoffs (expires_at);

alter table public.desktop_auth_handoffs enable row level security;

revoke all on table public.desktop_auth_handoffs from public, anon, authenticated;
grant all on table public.desktop_auth_handoffs to service_role;
