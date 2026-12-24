import { ENGINE_CASES } from './cases-engine';
import { EVAL_CASES } from './cases-eval';
import { PLATFORM_CASES } from './cases-platform';
import type { Case } from './harness';

export const ALL_CASES: Case[] = [...ENGINE_CASES, ...PLATFORM_CASES, ...EVAL_CASES];
