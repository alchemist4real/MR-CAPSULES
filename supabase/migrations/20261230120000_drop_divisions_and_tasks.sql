-- Divisions and tasks are gone; access is admin-only and points stay.
-- Run this only after the code without /api/divisions and /api/tasks is live.
-- Not reversible: membership, saved WhatsApp numbers, tasks and task history are deleted.

begin;

-- Points survive: contributions rows keep user, points, type and date.
-- Only their link to the deleted task goes away.
alter table public.contributions drop column if exists task_id;

-- No CASCADE on purpose: an unexpected dependency should stop the migration.
drop table if exists public.review_issues;
drop table if exists public.task_logs;
drop table if exists public.content_tasks;
drop table if exists public.division_members;
drop table if exists public.divisions;

-- Leftover onboarding and team flags in user metadata.
update auth.users
set raw_user_meta_data = raw_user_meta_data - 'division_selected' - 'division'
where raw_user_meta_data ?| array['division_selected', 'division'];

commit;
