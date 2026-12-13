-- Enforce the admin Access switches (sign up, guest mode, maintenance) on the server.
--
-- Before this, app_settings only hid buttons in the browser. Anyone could still
-- call supabase.auth.signUp() with the public anon key and get an account while
-- sign up, guest mode or maintenance said otherwise.
--
-- How it works:
--   * A deferred constraint trigger on auth.users runs at the end of the
--     transaction that creates the user. Supabase Auth writes app_metadata and
--     user_metadata inside that same transaction, so the check reads the
--     finished row, not the first INSERT.
--   * Accounts made by an admin (dashboard Create User, batch create, MCP
--     users_create / account_manager) carry app_metadata.created_by = 'admin'.
--     Browsers cannot set app_metadata, so this mark cannot be faked by a sign-up.
--     Those accounts are always allowed.
--   * Guest accounts (user_metadata.is_guest or a guest_...@mrcapsules.com email)
--     need allow_guest; every other self sign-up needs allow_signup.
--   * During maintenance no one can make an account themselves.
-- Raising here rolls the whole sign-up back, so no half-made user is left.

create or replace function public.enforce_access_settings()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  u          auth.users%rowtype;
  s          public.app_settings%rowtype;
  is_guest   boolean;
begin
  select * into u from auth.users where id = new.id;
  if not found then
    return null;
  end if;

  if coalesce(u.raw_app_meta_data ->> 'created_by', '') = 'admin' then
    return null;
  end if;

  select * into s from public.app_settings limit 1;
  if not found then
    return null;
  end if;

  is_guest := coalesce(u.raw_user_meta_data ->> 'is_guest', '') = 'true'
              or coalesce(u.email, '') ilike 'guest\_%@mrcapsules.com';

  if coalesce(s.maintenance_mode, false) then
    raise exception 'mrc_maintenance: sign up is closed during maintenance'
      using errcode = 'P0001';
  end if;

  if is_guest and not coalesce(s.allow_guest, true) then
    raise exception 'mrc_guest_closed: guest mode is off'
      using errcode = 'P0001';
  end if;

  if not is_guest and not coalesce(s.allow_signup, true) then
    raise exception 'mrc_signup_closed: sign up is closed'
      using errcode = 'P0001';
  end if;

  return null;
end;
$$;

revoke all on function public.enforce_access_settings() from public, anon, authenticated;

drop trigger if exists enforce_access_settings on auth.users;
create constraint trigger enforce_access_settings
  after insert on auth.users
  deferrable initially deferred
  for each row execute function public.enforce_access_settings();

-- updated_at never moved when a switch changed; keep it current.
create or replace function public.touch_app_settings()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists touch_app_settings on public.app_settings;
create trigger touch_app_settings
  before update on public.app_settings
  for each row execute function public.touch_app_settings();
