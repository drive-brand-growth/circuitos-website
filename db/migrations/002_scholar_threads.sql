-- Scholar agent: email threads. Written for Neon Postgres.
-- Not applied by any job. A person runs it when the database is ready.
-- The site does not offer email and cannot open a thread. A person opens one.
-- The raw email address is never stored here. contact_email_hash is the SHA256
-- of the lowercase, trimmed address. Summaries are short topic lines built from
-- a fixed vocabulary and screened by the output guard. No secrets.

create table if not exists conversation_threads (
  thread_id uuid primary key,
  site text not null check (site in ('dbg', 'circuit')),
  contact_email_hash text not null check (contact_email_hash ~ '^[0-9a-f]{64}$'),
  -- who the thread belongs to. Only a person sets it, and without it there is no draft.
  ghl_contact_id text null check (length(btrim(ghl_contact_id)) > 0),
  topic text not null default '',
  status text not null default 'open' check (status in ('open', 'answered', 'escalated', 'closed')),
  -- set by a person. What a mail says about its own sender never sets it
  contact_verified boolean not null default false,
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
-- recipient_ref is the contact of the thread at that moment. A draft nobody can address is not stored.
create table if not exists followup_drafts (
  id bigint generated always as identity primary key,
  thread_id uuid not null references conversation_threads (thread_id) on delete cascade,
  recipient_ref text not null check (length(btrim(recipient_ref)) > 0),
  subject text not null,
  body text not null,
  cc text[] not null default '{}',
  -- for the reviewer: the address and token that bring a reply back to this thread
  reply_to text null,
  thread_token uuid not null,
  route text not null check (route in ('cira', 'standard')),
  status text not null default 'draft' check (status in ('draft', 'awaiting_human', 'approved', 'rejected', 'sent')),
  created_at timestamptz not null default now()
);

-- One row per inbound email event already filed, so a repeated delivery does nothing. The row is written by the same
-- statement as the message, the draft and the thread (COMMIT_INBOUND_SQL in lib/scholar/threads.ts), so an event is here
-- exactly when its records are. event_hash is the SHA256 of the provider's event id. The id itself is not stored.
create table if not exists inbound_events (
  event_hash text primary key check (event_hash ~ '^[0-9a-f]{64}$'),
  received_at timestamptz not null default now()
);

-- Same roles as file 001. The runtime can file a reply and a draft on a thread that is there.
-- It cannot open a thread, say who it belongs to, or approve a draft.
revoke all on conversation_threads, thread_messages, followup_drafts, inbound_events from public, scholar_runtime, scholar_grader, scholar_approver;
grant select on conversation_threads to scholar_runtime;
grant update (topic, status, updated_at) on conversation_threads to scholar_runtime;
grant insert on thread_messages to scholar_runtime;
grant insert (thread_id, recipient_ref, subject, body, cc, reply_to, thread_token, route) on followup_drafts to scholar_runtime;
grant select, insert on inbound_events to scholar_runtime;
grant select on conversation_threads, thread_messages, followup_drafts to scholar_approver;
grant insert on conversation_threads to scholar_approver;
grant update (ghl_contact_id, contact_verified, status, updated_at) on conversation_threads to scholar_approver;
grant update (status) on followup_drafts to scholar_approver;
