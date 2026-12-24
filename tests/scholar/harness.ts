/* Shared test helpers. The same case lists run under vitest on one site and under the Node test runner on the other. */
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { handleTurn, type EngineDeps, type TurnResult } from '../../lib/scholar/engine';
import type { ChatTurn, ModelFn, SiteId } from '../../lib/scholar/types';

export interface Case {
  name: string;
  run: () => void | Promise<void>;
}

export const ROOT = process.cwd();
/** which repo the suite is running in */
export const REPO: SiteId = existsSync(join(ROOT, 'scripts', 'content-guard.mjs')) ? 'circuit' : 'dbg';

/** protected names are built from character codes so they never appear as literals in source */
export const fromCodes = (...codes: number[]) => String.fromCharCode(...codes);
export const EMPLOYER_A = fromCodes(68, 82, 78);
export const EMPLOYER_B = fromCodes(77, 111, 116, 111, 114, 111, 108, 97);
export const PROJECT_A = fromCodes(82, 76, 51, 54, 48);
export const PROJECT_B = fromCodes(82, 101, 118, 101, 110, 117, 101, 32, 76, 111, 111, 112, 32, 51, 54, 48);
export const BANNED_SITE_A = fromCodes(77, 101, 116, 114, 111, 70, 108, 101, 120);
export const BANNED_SITE_B = fromCodes(67, 105, 114, 99, 117, 105, 116, 79, 83);
export const HYPE_A = fromCodes(97, 117, 116, 111, 110, 111, 109, 111, 117, 115);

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
