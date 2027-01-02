// Runs the shared Scholar case lists in the Node test runner. No test library is installed on this site.
// Run with: npm test
import test from 'node:test';
import { ALL_CASES } from './all-cases.ts';

for (const c of ALL_CASES) test(c.name, { timeout: 180000 }, c.run);
