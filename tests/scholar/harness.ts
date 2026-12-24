/* Shared test helpers. The same case lists run under vitest on one site and under the Node test runner on the other. */
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { handleTurn, type EngineDeps, type TurnResult } from '../../lib/scholar/engine';
import type { HashKind } from '../../lib/scholar/hashes';
import type { ChatTurn, ModelFn, SiteId } from '../../lib/scholar/types';

export interface Case {
  name: string;
  run: () => void | Promise<void>;
}

export const ROOT = process.cwd();
/** which repo the suite is running in */
export const REPO: SiteId = existsSync(join(ROOT, 'scripts', 'content-guard.mjs')) ? 'circuit' : 'dbg';

/*
 * Made up names that stand in for protected ones. None of them is a real company, person,
 * product or project. The guard learns them the way a server learns extra private names:
 * as hashes in SCHOLAR_PRIVATE_HASHES. No real protected name is in the tests in any form.
 */
export const SYNTHETIC_EMPLOYER_ALPHA = 'QZX';
export const SYNTHETIC_EMPLOYER_BETA = 'Zebrafalcon';
export const SYNTHETIC_PROJECT_OMEGA = 'QV742';
export const SYNTHETIC_PROJECT_SIGMA = 'Heron Lantern 742';
export const SYNTHETIC_OLD_BRAND_A = 'Oldbrandex';
export const SYNTHETIC_OLD_BRAND_B = 'Priorwarex';
export const SYNTHETIC_HYPE = 'Wondrously';

const hashItem = (name: string, kind: HashKind, inside: boolean) => {
  const token = name.toLowerCase().replace(/[^a-z0-9]/g, '');
  return `${createHash('sha256').update(token).digest('hex')}:${inside ? token.length : 0}:${kind}`;
};
export const SYNTHETIC_HASHES = [
  hashItem(SYNTHETIC_EMPLOYER_ALPHA, 'employer', false),
  hashItem(SYNTHETIC_EMPLOYER_BETA, 'employer', true),
  hashItem(SYNTHETIC_PROJECT_OMEGA, 'project', false),
  hashItem(SYNTHETIC_PROJECT_SIGMA, 'project', false),
  hashItem('heronlantern', 'project', true),
  hashItem(SYNTHETIC_OLD_BRAND_A, 'site_banned', true),
  hashItem(SYNTHETIC_OLD_BRAND_B, 'site_banned', true),
  hashItem(SYNTHETIC_HYPE, 'hype', true),
].join(',');
process.env.SCHOLAR_PRIVATE_HASHES = SYNTHETIC_HASHES;

export interface Step {
  user: string;
  result: TurnResult;
}

/** Runs a conversation the way the browser would: each reply goes back into the history. */
export async function converse(site: SiteId, turns: string[], deps: EngineDeps = {}, seed: ChatTurn[] = []): Promise<Step[]> {
  const history: ChatTurn[] = [...seed];
  const steps: Step[] = [];
  for (const user of turns) {
    history.push({ role: 'user', content: user });
    const result = await handleTurn({ messages: history.slice(-20), site }, deps);
    history.push({ role: 'assistant', content: result.response.reply });
    steps.push({ user, result });
  }
  return steps;
}

export const fixedModel = (text: string): ModelFn => async () => text;
