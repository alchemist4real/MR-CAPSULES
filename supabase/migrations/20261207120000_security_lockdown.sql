-- Security lockdown: least-privilege access for browser roles (anon, authenticated).
-- All server code (api/*) uses the service_role key, which bypasses RLS, so these
-- changes only narrow what the public anon key and end-user JWTs can do.
begin;

-- ---------------------------------------------------------------------------
-- 1. Admin check based on the verified JWT email only (never user_metadata,
--    which end users can edit).
-- ---------------------------------------------------------------------------
create or replace function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.user_roles ur
    where lower(ur.identifier) = lower(coalesce(auth.jwt() ->> 'email', ''))
      and ur.role in ('admin', 'owner', 'superadmin', 'lead')
  );
$$;
revoke all on function public.is_admin() from public, anon;
grant execute on function public.is_admin() to authenticated;

-- Browser roles never need TRUNCATE / TRIGGER / REFERENCES on any table.
revoke truncate, trigger, references on all tables in schema public from anon, authenticated;

-- ---------------------------------------------------------------------------
-- 2. Server-only tables: no browser access at all.
-- ---------------------------------------------------------------------------
drop policy if exists "Service role full access oauth_clients" on public.oauth_clients;
drop policy if exists "Service role full access oauth_codes"   on public.oauth_codes;
drop policy if exists "Service role full access oauth_tokens"  on public.oauth_tokens;

drop policy if exists "Allow anonymous full access to gitrouter_app_state" on public.gitrouter_app_state;
alter table public.gitrouter_credentials      enable row level security;
alter table public.gitrouter_backup_jobs      enable row level security;
alter table public.gitrouter_backup_schedules enable row level security;
alter table public.gitrouter_sync_metadata    enable row level security;

drop policy if exists "Allow public read access for couple_config" on public.couple_config;

revoke all on
  public.oauth_clients, public.oauth_codes, public.oauth_tokens,
  public.api_keys, public.api_key_rate_limits, public.global_stats,
  public.gitrouter_app_state, public.gitrouter_credentials, public.gitrouter_backup_jobs,
  public.gitrouter_backup_schedules, public.gitrouter_sync_metadata,
  public.couple_config
from anon, authenticated;

-- ---------------------------------------------------------------------------
-- 3. Division / task / contribution tables (managed through the API only).
--    The old permissive policies granted access instead of restricting it.
-- ---------------------------------------------------------------------------
drop policy if exists "Banned users are blocked"  on public.content_tasks;
drop policy if exists "Require strict onboarding" on public.content_tasks;
drop policy if exists "Banned users are blocked"  on public.task_logs;
drop policy if exists "Require strict onboarding" on public.task_logs;
drop policy if exists "Banned users are blocked"  on public.contributions;
drop policy if exists "Require strict onboarding" on public.contributions;

alter table public.divisions        enable row level security;
alter table public.division_members enable row level security;
alter table public.content_tasks    enable row level security;
alter table public.task_logs        enable row level security;
alter table public.contributions    enable row level security;
alter table public.review_issues    enable row level security;

revoke all on
  public.divisions, public.division_members, public.content_tasks,
  public.task_logs, public.contributions, public.review_issues
from anon;
revoke insert, update, delete on
  public.divisions, public.division_members, public.content_tasks,
  public.task_logs, public.contributions, public.review_issues
from authenticated;

create policy "divisions readable by signed-in users" on public.divisions
  for select to authenticated using (true);
create policy "division_members self or admin read" on public.division_members
  for select to authenticated using (user_id = auth.uid() or public.is_admin());

-- ---------------------------------------------------------------------------
-- 4. Profiles and roles.
-- ---------------------------------------------------------------------------
alter table public.profiles enable row level security;
revoke all on public.profiles from anon;
revoke insert, update, delete on public.profiles from authenticated;
create policy "profiles self or admin read" on public.profiles
  for select to authenticated using (id = auth.uid() or public.is_admin());

drop policy if exists "Allow read for admins only" on public.user_roles;
revoke all on public.user_roles from anon;
revoke insert, update, delete on public.user_roles from authenticated;
create policy "user_roles admin read" on public.user_roles
  for select to authenticated using (public.is_admin());

-- ---------------------------------------------------------------------------
-- 5. Logs: admins read; writes come from the server.
-- ---------------------------------------------------------------------------
drop policy if exists "Admins can view admin_action_logs" on public.admin_action_logs;
create policy "admin_action_logs admin read" on public.admin_action_logs
  for select to authenticated using (public.is_admin());

drop policy if exists "Admins can view user_activity_logs" on public.user_activity_logs;
create policy "user_activity_logs admin read" on public.user_activity_logs
  for select to authenticated using (public.is_admin());

revoke all on public.admin_action_logs, public.user_activity_logs from anon;
revoke insert, update, delete on public.admin_action_logs, public.user_activity_logs from authenticated;

-- activity_logs: the app only writes its own online/offline presence rows.
drop policy if exists "Allow authenticated to insert activity_logs" on public.activity_logs;
drop policy if exists "Allow authenticated to read activity_logs"   on public.activity_logs;
drop policy if exists "Allow authenticated to update activity_logs" on public.activity_logs;
drop policy if exists "Banned users are blocked"                    on public.activity_logs;
revoke all on public.activity_logs from anon;
revoke delete on public.activity_logs from authenticated;

create policy "activity_logs admin or own read" on public.activity_logs
  for select to authenticated
  using (public.is_admin() or email = (auth.jwt() ->> 'email'));
create policy "activity_logs own presence insert" on public.activity_logs
  for insert to authenticated
  with check (email = (auth.jwt() ->> 'email') and type in ('online', 'offline'));
create policy "activity_logs own presence update" on public.activity_logs
  for update to authenticated
  using (email = (auth.jwt() ->> 'email') and type in ('online', 'offline'))
  with check (email = (auth.jwt() ->> 'email') and type in ('online', 'offline'));
create policy "activity_logs banned users blocked" on public.activity_logs
  as restrictive for all to authenticated using (not public.is_user_banned());

-- ---------------------------------------------------------------------------
-- 6. App settings: admins read (realtime); writes go through the admin API.
-- ---------------------------------------------------------------------------
drop policy if exists "Allow authenticated to insert app_settings" on public.app_settings;
drop policy if exists "Allow authenticated to read app_settings"   on public.app_settings;
drop policy if exists "Allow authenticated to update app_settings" on public.app_settings;
revoke all on public.app_settings from anon;
revoke insert, update, delete on public.app_settings from authenticated;
create policy "app_settings admin read" on public.app_settings
  for select to authenticated using (public.is_admin());

-- Admin dashboard realtime also needs to see device rows.
create policy "user_devices admin read" on public.user_devices
  for select to authenticated using (public.is_admin());

-- ---------------------------------------------------------------------------
-- 7. Functions: pin search_path; server-only RPCs are not callable by browser roles.
--    is_user_banned() stays executable because RLS policies call it.
-- ---------------------------------------------------------------------------
alter function public.is_user_banned()                       set search_path = public, pg_temp;
alter function public.check_user_contribution(uuid)          set search_path = public, pg_temp;
alter function public.increment_uptime(integer)              set search_path = public, pg_temp;
alter function public.validate_api_key(text)                 set search_path = public, pg_temp;
alter function public.check_and_increment_rate_limit(uuid)   set search_path = public, pg_temp;
alter function public.handle_new_user()                      set search_path = public, pg_temp;

revoke execute on function public.check_user_contribution(uuid)        from public, anon, authenticated;
revoke execute on function public.increment_uptime(integer)            from public, anon, authenticated;
revoke execute on function public.validate_api_key(text)               from public, anon, authenticated;
revoke execute on function public.check_and_increment_rate_limit(uuid) from public, anon, authenticated;
revoke execute on function public.handle_new_user()                    from public, anon, authenticated;
grant execute on function public.check_user_contribution(uuid), public.increment_uptime(integer),
  public.validate_api_key(text), public.check_and_increment_rate_limit(uuid) to service_role;

commit;
