-- Prevent authenticated users from resetting the server-side Free Tier
-- usage counter by writing a lower value through the profiles update policy.
create or replace function public.prevent_free_minutes_used_decrease()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if new.free_minutes_used < old.free_minutes_used then
    raise exception 'free_minutes_used cannot be decreased'
      using errcode = '23514';
  end if;

  return new;
end;
$$;

create trigger profiles_prevent_free_minutes_used_decrease
  before update of free_minutes_used on public.profiles
  for each row
  execute function public.prevent_free_minutes_used_decrease();

comment on column public.profiles.free_minutes_used is
  'Running total of Free Tier meeting minutes consumed by this user. '
  'Desktop clients may update the total, but the database rejects decreases '
  'so resetting local app data cannot reset the server-side counter.';
