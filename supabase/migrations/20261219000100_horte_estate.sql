-- Estate records belong to the Next.js server. Keep this schema outside the Data API.
create schema horte;
revoke all on schema horte from public, anon, authenticated;

create table horte.estate_state (
  id text primary key check (id = 'horte'),
  owner_id text not null,
  revision integer not null default 0 check (revision >= 0),
  last_write_id text not null,
  updated_at timestamptz not null default now()
);

create table horte.estate_policy (
  id text primary key references horte.estate_state (id),
  weekly_casual_start date not null,
  weekly_plucker_start date not null,
  check (extract(isodow from weekly_casual_start) = 1),
  check (extract(isodow from weekly_plucker_start) = 1)
);

-- The existing application reads serialized JSON, including nested weekly payroll snapshots.
create table horte.estate_records (
  collection text not null,
  record_id text not null,
  data_json text not null check (jsonb_typeof(data_json::jsonb) = 'object'),
  primary key (collection, record_id)
);

create table horte.audit_log (
  id text primary key,
  actor_id text not null,
  actor_name text not null,
  action_type text not null,
  payload_json text not null,
  before_json text not null,
  after_json text not null,
  created_at timestamptz not null default now()
);
create index audit_log_created on horte.audit_log (created_at);

-- Only metadata lives here. The receipt or transfer evidence belongs in private storage.
create table horte.attachments (
  id text primary key,
  object_key text not null unique,
  filename text not null,
  content_type text not null,
  size_bytes integer not null check (size_bytes between 1 and 10485760),
  uploaded_by text not null,
  created_at timestamptz not null default now()
);

revoke all on all tables in schema horte from public, anon, authenticated;
alter table horte.estate_state enable row level security;
alter table horte.estate_policy enable row level security;
alter table horte.estate_records enable row level security;
alter table horte.audit_log enable row level security;
alter table horte.attachments enable row level security;

-- In the Supabase SQL Editor, expect five rows with both checks set to true.
select tablename as table_name,
       rowsecurity as rls_enabled,
       not (has_schema_privilege('anon', schemaname, 'usage')
         or has_schema_privilege('authenticated', schemaname, 'usage')) as private_schema
from pg_catalog.pg_tables
where schemaname = 'horte'
order by tablename;
