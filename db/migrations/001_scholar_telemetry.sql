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
  -- why a model reply was dropped, from a fixed vocabulary in code. Never reply text.
  fallback_reason text null check (fallback_reason ~ '^[a-z_]{1,40}$'),
  -- model_id, tier and ttft_ms are null when no model was called for the turn
  model_id text null check (length(model_id) <= 100),
  tier text null check (tier in ('scholar', 'fast', 'strong', 'fallback')),
  ttft_ms integer null check (ttft_ms >= 0),
  total_latency_ms integer not null default 0 check (total_latency_ms >= 0),
  created_at timestamptz not null default now()
);
create index if not exists agent_turns_session_idx on agent_turns (session_id, turn_index);
create index if not exists agent_turns_latency_idx on agent_turns (model_id, created_at) where model_id is not null;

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
-- In SQL a check passes when it is false OR unknown, and "null in (...)" is unknown.
-- So every gate column is tested with "is not null" first. The passing grades are the
-- same two that lib/scholar/promotion.ts accepts.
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
    case when status in ('approved', 'promoted') then (
      dmn_grade is not null and dmn_grade in ('GOOD', 'WATCH')
      and adversary_grade is not null and adversary_grade = 'PASS'
      and human_approved_by is not null
      and length(btrim(human_approved_by)) > 0
      and lower(btrim(human_approved_by)) not in ('telemetry', 'system', 'agent', 'assistant', 'scholar', 'model', 'bot', 'auto', 'automatic', 'visitor', 'anonymous')
      and human_approved_at is not null
    ) else true end
  ),
  constraint adversary_needs_dmn check (adversary_grade = 'PENDING' or (dmn_grade is not null and dmn_grade in ('GOOD', 'WATCH'))),
  constraint bad_or_fail_stops check (
    (coalesce(dmn_grade, 'GOOD') <> 'BAD' and adversary_grade <> 'FAIL') or status = 'rejected'
  )
);

-- Who may do what. Two group roles with no login. The site connects as a login that is
-- a member of scholar_runtime only. The person who approves changes uses a separate
-- login that is a member of scholar_approver. Neither login should own these tables,
-- because an owner skips every grant below.
do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'scholar_runtime') then
    create role scholar_runtime nologin;
  end if;
  if not exists (select 1 from pg_roles where rolname = 'scholar_approver') then
    create role scholar_approver nologin;
  end if;
end
$$;

revoke all on agent_sessions, agent_turns, intent_outcomes, bayesian_posteriors, knowledge_gaps, promotion_proposals from public, scholar_runtime, scholar_approver;

-- The runtime writes telemetry.
grant select, insert on agent_sessions to scholar_runtime;
grant update (last_turn_at, turn_count) on agent_sessions to scholar_runtime;
grant insert on agent_turns, intent_outcomes to scholar_runtime;
grant select, insert on knowledge_gaps to scholar_runtime;
grant update (hits, last_seen) on knowledge_gaps to scholar_runtime;
-- The runtime may add a proposal, but it has no right to name a grade, a status or an
-- approver. Those columns take their defaults, so the row is always an ungraded draft.
grant insert (site, kind, target_key, proposal_text, evidence) on promotion_proposals to scholar_runtime;

-- The approver reads everything and is the only role that can grade, approve or promote.
grant select on agent_sessions, agent_turns, intent_outcomes, bayesian_posteriors, knowledge_gaps, promotion_proposals to scholar_approver;
grant insert, update on bayesian_posteriors to scholar_approver;
grant update (status) on knowledge_gaps to scholar_approver;
grant insert (site, kind, target_key, proposal_text, evidence) on promotion_proposals to scholar_approver;
grant update (dmn_grade, adversary_grade, status, human_approved_by, human_approved_at) on promotion_proposals to scholar_approver;
