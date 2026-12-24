-- Scholar agent: web to email thread continuity. Written for Neon Postgres.
-- Not applied by any job. A person runs it when the database is ready.
-- The raw email address is never stored here. contact_email_hash is the SHA256
-- of the lowercase, trimmed address. Summaries are short topic lines built from
-- a fixed vocabulary and screened by the output guard. No secrets.

create table if not exists conversation_threads (
  thread_id uuid primary key,
  site text not null check (site in ('dbg', 'circuit')),
  contact_email_hash text not null check (contact_email_hash ~ '^[0-9a-f]{64}$'),
  ghl_contact_id text null,
  topic text not null default '',
  status text not null default 'open' check (status in ('open', 'answered', 'escalated', 'closed')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists conversation_threads_email_idx on conversation_threads (contact_email_hash, updated_at desc);

create table if not exists thread_messages (
  id bigint generated always as identity primary key,
  thread_id uuid not null references conversation_threads (thread_id) on delete cascade,
  channel text not null check (channel in ('web', 'email_in', 'email_draft')),
  direction text not null check (direction in ('in', 'out')),
  intent text not null,
  summary text not null check (length(summary) <= 500),
  created_at timestamptz not null default now()
);
create index if not exists thread_messages_thread_idx on thread_messages (thread_id, created_at);

-- status 'sent' can only be set by a human action outside the site code.
-- The site code only ever inserts rows in status 'draft'.
create table if not exists followup_drafts (
  id bigint generated always as identity primary key,
  thread_id uuid not null references conversation_threads (thread_id) on delete cascade,
  subject text not null,
  body text not null,
  cc text[] not null default '{}',
  route text not null check (route in ('cira', 'standard')),
  status text not null default 'draft' check (status in ('draft', 'awaiting_human', 'approved', 'rejected', 'sent')),
  created_at timestamptz not null default now()
);
