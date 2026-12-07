-- Dashboard and User 360 queries filter activity_logs by time, email and type; none was indexed.
create index if not exists idx_activity_logs_created_at on public.activity_logs (created_at desc);
create index if not exists idx_activity_logs_email_created on public.activity_logs (email, created_at desc);
create index if not exists idx_activity_logs_type_created on public.activity_logs (type, created_at desc);
-- oauth_tokens are looked up by client when pruning and listing per client.
create index if not exists idx_oauth_tokens_client_id on public.oauth_tokens (client_id);
analyze public.activity_logs;
analyze public.oauth_tokens;
