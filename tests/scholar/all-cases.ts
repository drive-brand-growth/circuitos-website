import { ENGINE_CASES } from './cases-engine';
import { EVAL_CASES } from './cases-eval';
import { FIX2_CASES } from './cases-fix2';
import { PLATFORM_CASES } from './cases-platform';
import type { Case } from './harness';

export const ALL_CASES: Case[] = [...ENGINE_CASES, ...PLATFORM_CASES, ...FIX2_CASES, ...EVAL_CASES];
