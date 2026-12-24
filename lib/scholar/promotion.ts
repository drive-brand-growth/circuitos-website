/*
 * Governed adaptation. Telemetry can suggest a change. It can never make one.
 * A proposal moves only like this:
 *   draft -> DMN grade (GOOD or WATCH goes on, BAD stops) -> adversary gate
 *   (PASS goes on, FAIL stops) -> a named person approves -> promoted.
 * "promoted" here is a recorded status. Nothing in this code edits a card, a
 * policy row or a prompt. A person makes that change in a reviewed code change.
 * This file is identical in both site repos (see SHARED.sha256).
 */
import { rankByShortfall, type Posterior } from './posterior';
import type { SiteId } from './types';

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
