-- Custom MCP tools: declarative pipelines of built-in tools, defined by the superadmin.
-- Kept out of activity_logs, whose rows are pruned nightly and which browsers can insert into.
-- Only the service role reads or writes this table (RLS on, no policies, no grants to API roles).

create table if not exists public.mcp_custom_tools (
  name          text primary key
                check (name ~ '^[a-z][a-z0-9_]{2,63}$'),
  description   text not null check (length(description) between 1 and 1000),
  input_schema  jsonb not null default '{"type":"object","properties":{}}'::jsonb
                check (jsonb_typeof(input_schema) = 'object'),
  steps         jsonb not null check (jsonb_typeof(steps) = 'array'),
  output        jsonb,
  min_role      text not null default 'admin'
                check (min_role in ('authenticated', 'developer', 'reviewer', 'admin', 'superadmin')),
  enabled       boolean not null default true,
  version       integer not null default 1,
  created_by    text,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);

alter table public.mcp_custom_tools enable row level security;
revoke all on table public.mcp_custom_tools from anon, authenticated;

comment on table public.mcp_custom_tools is
  'Superadmin-defined MCP tools. Each tool runs a fixed sequence of built-in tools with the caller''s own permissions. Service role only.';
