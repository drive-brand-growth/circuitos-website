-- Scholar agent: governed telemetry and adaptive memory. Written for Neon Postgres.
-- Not applied by any job. A person runs it when the database is ready.
-- Privacy: anonymous counts only. No message text, no reply text, no IP,
-- no user agent, no name, no email, no phone in any table in this file.

create table if not exists agent_sessions (
  id uuid primary key,
  site text not null check (site in ('dbg', 'circuit')),
  started_at timestamptz not null default now(),
  last_turn_at timestamptz not null default now(),
  turn_count int not null default 0 check (turn_count >= 0),
  entry_page text
);

create table if not exists agent_turns (
  id bigint generated always as identity primary key,
  session_id uuid not null references agent_sessions (id) on delete cascade,
  turn_index int not null check (turn_index >= 0),
  intent text not null,
  action text not null,
  rule_id text not null,
  mode text not null check (mode in ('deterministic', 'model')),
  follow_up_resolved boolean not null default false,
  guard_blocked boolean not null default false,
  latency_ms int not null default 0 check (latency_ms >= 0),
  created_at timestamptz not null default now()
);
create index if not exists agent_turns_session_idx on agent_turns (session_id, turn_index);

create table if not exists intent_outcomes (
  id bigint generated always as identity primary key,
  session_id uuid not null references agent_sessions (id) on delete cascade,
  intent text not null,
  outcome text not null check (outcome in ('resolved', 'unresolved', 'escalated', 'lead_routed', 'refused')),
  created_at timestamptz not null default now()
);

create table if not exists bayesian_posteriors (
  site text not null check (site in ('dbg', 'circuit')),
  intent text not null,
  flow text not null,
  alpha double precision not null default 1 check (alpha > 0),
  beta double precision not null default 1 check (beta > 0),
  trials int not null default 0 check (trials >= 0),
  successes int not null default 0 check (successes >= 0 and successes <= trials),
  updated_at timestamptz not null default now(),
  primary key (site, intent, flow)
);

-- gap_key is a normalized topic key from a fixed vocabulary in code. Never raw visitor text.
create table if not exists knowledge_gaps (
  id bigint generated always as identity primary key,
  site text not null check (site in ('dbg', 'circuit')),
  intent text not null,
  gap_key text not null check (gap_key ~ '^[a-z_]{1,40}$'),
  hits int not null default 1 check (hits >= 0),
  first_seen timestamptz not null default now(),
  last_seen timestamptz not null default now(),
  status text not null default 'open' check (status in ('open', 'proposed', 'closed')),
  unique (site, intent, gap_key)
);

-- Governed adaptation. The runtime may only insert rows in status draft.
-- A row reaches approved or promoted only with a DMN grade of GOOD or WATCH,
-- an adversary grade of PASS, and a named person recorded as approver.
create table if not exists promotion_proposals (
  id bigint generated always as identity primary key,
  site text not null check (site in ('dbg', 'circuit')),
  kind text not null check (kind in ('knowledge_card', 'flow', 'routing')),
  target_key text not null,
  proposal_text text not null,
  evidence jsonb not null default '{}'::jsonb,
  dmn_grade text check (dmn_grade in ('GOOD', 'WATCH', 'BAD')),
  adversary_grade text not null default 'PENDING' check (adversary_grade in ('PASS', 'FAIL', 'PENDING')),
  status text not null default 'draft' check (status in ('draft', 'gated', 'awaiting_human', 'approved', 'rejected', 'promoted')),
  created_by text not null default 'telemetry',
  human_approved_by text null,
  human_approved_at timestamptz null,
  created_at timestamptz not null default now(),
  constraint promotion_needs_all_gates check (
    status not in ('approved', 'promoted')
    or (
      dmn_grade in ('GOOD', 'WATCH')
      and adversary_grade = 'PASS'
      and human_approved_by is not null
      and length(btrim(human_approved_by)) > 0
      and lower(btrim(human_approved_by)) not in ('telemetry', 'system', 'agent', 'assistant', 'model', 'bot')
      and human_approved_at is not null
    )
  ),
  constraint adversary_needs_dmn check (adversary_grade = 'PENDING' or dmn_grade in ('GOOD', 'WATCH')),
  constraint bad_or_fail_stops check (
    (coalesce(dmn_grade, 'GOOD') <> 'BAD' and adversary_grade <> 'FAIL') or status = 'rejected'
  )
);
