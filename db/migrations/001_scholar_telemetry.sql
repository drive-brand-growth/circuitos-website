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

-- Governed adaptation. A proposal passes one gate at a time, in this order:
--   draft -> gated (DMN grade) -> awaiting_human (adversary grade) -> approved (a named person) -> promoted
-- A grade of BAD or FAIL, or a person who says no, ends it as rejected. Two things hold this up, for every role and
-- for the owner too. The checks on the table say what a row may look like. The trigger below says how it may get there:
-- one step per write, and a step may fill in its own columns only. Every step leaves a row in promotion_steps.
-- In SQL a check passes when it is true OR unknown, and "null in (...)" is unknown.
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

-- One row for each gate a proposal went through. Only the trigger below writes here. The login is the one the database
-- saw and the time is the clock of the database, so nobody types in either one.
create table if not exists promotion_steps (
  id bigint generated always as identity primary key,
  proposal_id bigint not null references promotion_proposals (id) on delete restrict,
  gate text not null check (gate in ('dmn', 'adversary', 'human', 'promote')),
  from_status text not null,
  to_status text not null,
  result text not null,
  login text not null,
  at timestamptz not null default clock_timestamp(),
  unique (proposal_id, gate)
);

create or replace function promotion_one_gate_at_a_time() returns trigger language plpgsql as $$
declare
  same_grades boolean;
  same_person boolean;
  ok boolean;
begin
  if tg_op = 'INSERT' then
    if new.status <> 'draft' or new.dmn_grade is not null or new.adversary_grade <> 'PENDING' or new.human_approved_by is not null or new.human_approved_at is not null then
      raise exception 'a proposal starts as an ungraded draft';
    end if;
    return new;
  end if;
  -- what was graded is what gets approved
  if (new.id, new.site, new.kind, new.target_key, new.proposal_text, new.evidence, new.created_by, new.created_at)
     is distinct from (old.id, old.site, old.kind, old.target_key, old.proposal_text, old.evidence, old.created_by, old.created_at) then
    raise exception 'a proposal does not change once it is written';
  end if;
  same_grades := new.dmn_grade is not distinct from old.dmn_grade and new.adversary_grade = old.adversary_grade;
  same_person := new.human_approved_by is not distinct from old.human_approved_by;
  ok := case old.status
    when 'draft' then same_person and new.adversary_grade = 'PENDING' and new.dmn_grade is not null
      and new.status = case when new.dmn_grade = 'BAD' then 'rejected' else 'gated' end
    when 'gated' then same_person and new.dmn_grade = old.dmn_grade and new.adversary_grade <> 'PENDING'
      and new.status = case when new.adversary_grade = 'PASS' then 'awaiting_human' else 'rejected' end
    when 'awaiting_human' then same_grades
      and ((new.status = 'approved' and new.human_approved_by is not null) or (new.status = 'rejected' and same_person))
    when 'approved' then same_grades and same_person and new.status = 'promoted'
    else false -- rejected and promoted are final
  end;
  if ok is not true then
    raise exception 'a proposal passes one gate at a time, and this is not the next step from %', old.status;
  end if;
  new.human_approved_at := case when old.status = 'awaiting_human' and new.status = 'approved' then now() else old.human_approved_at end;
  return new;
end
$$;

-- Runs with the rights of its owner, because no role may write the record itself.
create or replace function promotion_record_step() returns trigger language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
begin
  execute format('insert into %I.promotion_steps (proposal_id, gate, from_status, to_status, result, login) values ($1, $2, $3, $4, $5, $6)', tg_table_schema)
  using new.id,
    case old.status when 'draft' then 'dmn' when 'gated' then 'adversary' when 'awaiting_human' then 'human' else 'promote' end,
    old.status, new.status,
    case old.status when 'draft' then new.dmn_grade when 'gated' then new.adversary_grade else new.status end,
    session_user::text;
  return null;
end
$$;

create or replace trigger promotion_gate before insert or update on promotion_proposals for each row execute function promotion_one_gate_at_a_time();
create or replace trigger promotion_record after update on promotion_proposals for each row execute function promotion_record_step();

-- Who may do what. Three group roles with no login. The site connects as a login that is
-- a member of scholar_runtime only. Whoever runs the two grades uses a login in
-- scholar_grader, and the person who approves uses another one in scholar_approver. No login
-- belongs in two of them, and none should own these tables, because an owner skips every
-- grant below.
do $$
declare
  role_name text;
begin
  foreach role_name in array array['scholar_runtime', 'scholar_grader', 'scholar_approver'] loop
    if not exists (select 1 from pg_roles where rolname = role_name) then
      execute format('create role %I nologin', role_name);
    end if;
  end loop;
end
$$;

revoke all on agent_sessions, agent_turns, intent_outcomes, bayesian_posteriors, knowledge_gaps, promotion_proposals, promotion_steps from public, scholar_runtime, scholar_grader, scholar_approver;
revoke all on function promotion_one_gate_at_a_time(), promotion_record_step() from public;

-- The runtime writes telemetry.
grant select, insert on agent_sessions to scholar_runtime;
grant update (last_turn_at, turn_count) on agent_sessions to scholar_runtime;
grant insert on agent_turns, intent_outcomes to scholar_runtime;
grant select, insert on knowledge_gaps to scholar_runtime;
grant update (hits, last_seen) on knowledge_gaps to scholar_runtime;
-- The runtime may add a proposal, but it has no right to name a grade, a status or an
-- approver. Those columns take their defaults, so the row is always an ungraded draft.
grant insert (site, kind, target_key, proposal_text, evidence) on promotion_proposals to scholar_runtime;

-- The grader records the two grades. It cannot name a person, so it cannot approve.
grant select on promotion_proposals, promotion_steps to scholar_grader;
grant update (dmn_grade, adversary_grade, status) on promotion_proposals to scholar_grader;

-- The approver reads everything and is the only role that can approve or promote. It cannot grade.
grant select on agent_sessions, agent_turns, intent_outcomes, bayesian_posteriors, knowledge_gaps, promotion_proposals, promotion_steps to scholar_approver;
grant insert, update on bayesian_posteriors to scholar_approver;
grant update (status) on knowledge_gaps to scholar_approver;
grant insert (site, kind, target_key, proposal_text, evidence) on promotion_proposals to scholar_approver;
grant update (status, human_approved_by) on promotion_proposals to scholar_approver;
