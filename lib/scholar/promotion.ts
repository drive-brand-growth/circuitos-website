/*
 * Governed adaptation. Telemetry can suggest a change. It can never make one.
 * A proposal moves only like this:
 *   draft -> DMN grade (GOOD or WATCH goes on, BAD stops) -> adversary gate
 *   (PASS goes on, FAIL stops) -> a named person approves -> promoted.
 * "promoted" here is a recorded status. Nothing in this code edits a card, a
 * policy row or a prompt. A person makes that change in a reviewed code change.
 * This file is identical in both site repos (see SHARED.sha256).
 */
import { posteriorFor, rankByShortfall, type Posterior } from './posterior';
import type { Outcome } from './telemetry';
import type { Intent, SiteId } from './types';

export type ProposalKind = 'knowledge_card' | 'flow' | 'routing';
export type DmnGrade = 'GOOD' | 'WATCH' | 'BAD';
export type AdversaryGrade = 'PASS' | 'FAIL' | 'PENDING';
export type ProposalStatus = 'draft' | 'gated' | 'awaiting_human' | 'approved' | 'rejected' | 'promoted';

export interface Proposal {
  site: SiteId;
  kind: ProposalKind;
  targetKey: string;
  proposalText: string;
  evidence: Record<string, number | string>;
  dmnGrade: DmnGrade | null;
  adversaryGrade: AdversaryGrade;
  status: ProposalStatus;
  createdBy: string;
  humanApprovedBy: string | null;
  humanApprovedAt: string | null;
}

const MACHINE_NAMES = new Set(['', 'telemetry', 'system', 'agent', 'assistant', 'scholar', 'model', 'bot', 'auto', 'automatic', 'visitor', 'anonymous']);

/** The only thing the runtime may create. Always a draft. */
export function createDraft(input: { site: SiteId; kind: ProposalKind; targetKey: string; proposalText: string; evidence?: Record<string, number | string> }): Proposal {
  return Object.freeze({
    site: input.site,
    kind: input.kind,
    targetKey: input.targetKey,
    proposalText: input.proposalText,
    evidence: Object.freeze({ ...(input.evidence ?? {}) }),
    dmnGrade: null,
    adversaryGrade: 'PENDING' as AdversaryGrade,
    status: 'draft' as ProposalStatus,
    createdBy: 'telemetry',
    humanApprovedBy: null,
    humanApprovedAt: null,
  });
}

function fail(message: string): never {
  throw new Error(`promotion blocked: ${message}`);
}

export function gradeDmn(p: Proposal, grade: DmnGrade): Proposal {
  if (p.status !== 'draft') fail('DMN grading needs a draft');
  return Object.freeze({ ...p, dmnGrade: grade, status: grade === 'BAD' ? 'rejected' : 'gated' });
}

export function adversaryGate(p: Proposal, grade: 'PASS' | 'FAIL'): Proposal {
  if (p.status !== 'gated') fail('the adversary gate needs a DMN graded proposal');
  if (p.dmnGrade !== 'GOOD' && p.dmnGrade !== 'WATCH') fail('DMN grade must be GOOD or WATCH');
  return Object.freeze({ ...p, adversaryGrade: grade, status: grade === 'PASS' ? 'awaiting_human' : 'rejected' });
}

export function humanApprove(p: Proposal, approvedBy: string, approvedAt: string): Proposal {
  if (p.status !== 'awaiting_human') fail('human approval needs a proposal that passed both gates');
  const who = (approvedBy ?? '').trim();
  if (MACHINE_NAMES.has(who.toLowerCase())) fail('approval must name a person');
  if (!approvedAt || Number.isNaN(Date.parse(approvedAt))) fail('approval needs a date');
  return Object.freeze({ ...p, humanApprovedBy: who, humanApprovedAt: new Date(approvedAt).toISOString(), status: 'approved' });
}

export function canPromote(p: Proposal): boolean {
  return (
    p.status === 'approved' &&
    (p.dmnGrade === 'GOOD' || p.dmnGrade === 'WATCH') &&
    p.adversaryGrade === 'PASS' &&
    typeof p.humanApprovedBy === 'string' &&
    !MACHINE_NAMES.has(p.humanApprovedBy.trim().toLowerCase()) &&
    typeof p.humanApprovedAt === 'string' &&
    !Number.isNaN(Date.parse(p.humanApprovedAt))
  );
}

/** Records that a person applied the change. It does not apply anything itself. */
export function markPromoted(p: Proposal): Proposal {
  if (!canPromote(p)) fail('needs DMN GOOD or WATCH, adversary PASS and a recorded human approval');
  return Object.freeze({ ...p, status: 'promoted' });
}

/** Turns the weakest flows into draft proposals for a person to look at. Drafts only. */
export function draftsFromPosteriors(list: Posterior[], limit = 3): Proposal[] {
  return rankByShortfall(list)
    .filter((r) => r.posterior.trials > 0)
    .slice(0, limit)
    .map((r) =>
      createDraft({
        site: r.posterior.site === 'circuit' ? 'circuit' : 'dbg',
        kind: 'flow',
        targetKey: `${r.posterior.intent}:${r.posterior.flow}`,
        proposalText: 'Review this flow. It has the largest expected shortfall in the telemetry counts.',
        evidence: { trials: r.posterior.trials, successes: r.posterior.successes, posteriorMean: r.mean, expectedShortfall: r.expectedShortfall },
      }),
    );
}

/** One intent_outcomes row joined with its session's site. */
export interface OutcomeRow {
  site: SiteId;
  intent: Intent;
  outcome: Outcome;
}

const WORKED: ReadonlySet<Outcome> = new Set<Outcome>(['resolved', 'lead_routed']);

/** Counts outcomes per site and intent. Refusals are the policy working as written, so they are neither a success nor a failure. */
export function posteriorsFromOutcomes(outcomes: readonly OutcomeRow[]): Posterior[] {
  const counts = new Map<string, { site: SiteId; intent: Intent; trials: number; successes: number }>();
  for (const o of outcomes) {
    if (o.outcome === 'refused') continue;
    const key = `${o.site}|${o.intent}`;
    const c = counts.get(key) ?? { site: o.site, intent: o.intent, trials: 0, successes: 0 };
    c.trials++;
    if (WORKED.has(o.outcome)) c.successes++;
    counts.set(key, c);
  }
  return Array.from(counts.values()).map((c) => posteriorFor(c.site, c.intent, 'chat', c.successes, c.trials));
}

/**
 * Offline step, run by a person on exported rows. No route calls it. Turns outcome counts
 * into draft proposals for the weakest flows, worst first. A flow needs enough turns to
 * mean something and at least one turn that did not work. The result is always drafts.
 */
export function aggregateTelemetryToProposals(outcomes: readonly OutcomeRow[], options: { minTrials?: number; limit?: number } = {}): Proposal[] {
  const minTrials = options.minTrials ?? 20;
  return draftsFromPosteriors(
    posteriorsFromOutcomes(outcomes).filter((p) => p.trials >= minTrials && p.successes < p.trials),
    options.limit ?? 3,
  );
}
