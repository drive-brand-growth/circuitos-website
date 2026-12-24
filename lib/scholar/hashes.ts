/*
 * Hashed block list. Each entry is the SHA256 of a normalized token (lowercase,
 * letters and digits only). The names themselves are never written in this repo.
 * kind employer and project: confidential names. kind site_banned and hype: words
 * the public site content guard bans. window true means the entry is also matched
 * as a run of letters inside longer text (only for entries of six letters or more).
 * Built by the job script checks/gen-hashes.mjs. This file is identical in both
 * site repos (see SHARED.sha256).
 */
export type HashKind = 'employer' | 'project' | 'site_banned' | 'hype';
export interface HashEntry {
  h: string;
  n: number;
  kind: HashKind;
  window: boolean;
}
export const HASH_LIST: readonly HashEntry[] = Object.freeze([
  { h: '0b0f409cd36ec892ddd8db5dcd95453d0c1c7f7667894d3e4adcd138549a222c', n: 3, kind: 'employer', window: false },
  { h: '0c44be9f7948957db073a1f24c266b07508b127ec030b328269ad052d7213aa7', n: 8, kind: 'employer', window: true },
  { h: 'e784e268961b78be899dca14537f4d8d1b5a5a53e9505d6aeab437d6a7cec5be', n: 17, kind: 'employer', window: false },
  { h: 'c09000420d4e6578eac1412056dd66acbcbd7e2a32d2cd6e9587f460a5be51d6', n: 25, kind: 'employer', window: true },
  { h: '10ef5cb41921e2f3420f6f34169ae0f2b16becbee3daf8a1fc33bd89a1abae42', n: 5, kind: 'project', window: false },
  { h: '8fd194c664af3a4014d7cf7b22f9c61e41ec32a8700d5c269409fe27b40f0185', n: 11, kind: 'project', window: true },
  { h: '85186ebece03cba53bfeafc9a48fba171076683b1575fffbf2dd6c75a0e33b42', n: 14, kind: 'project', window: false },
  { h: '0e399c5cbcd3afb216f44b403066a1cafbd798c3b2bbec0dbe61b2ce92e85832', n: 9, kind: 'site_banned', window: true },
  { h: 'bf588706e64c97f5bab90532d3cb01fbb949e69508020df02c94b61b6fefca83', n: 12, kind: 'site_banned', window: false },
  { h: '39f1539a25fb462cadedf799a2b5bfdd0a293e927b51dbededd5a572a7f67636', n: 9, kind: 'site_banned', window: true },
  { h: '0a8b23877a34bfeb350af602abf8a5c5b662e6fafd8b26b34acd52ada8699b30', n: 8, kind: 'site_banned', window: true },
  { h: 'd7016cb51e25f11fbf8aba3d16519afa6d4f8a95d4e492ebab5b894c6b8ca59d', n: 8, kind: 'site_banned', window: true },
  { h: '412f0bdbca4000c32af43b5fb9a1aca85e826c70995f169031070e4911a85922', n: 13, kind: 'hype', window: true },
  { h: '6c5e11d2e93c7349d232b9c85b68bc21745ac192c218489b08b651231c7255ae', n: 10, kind: 'hype', window: true },
  { h: 'c247e9808f5e81b86fef7da1aeb81d92b8e7adc18c46ee83b946efa3cb8df673', n: 7, kind: 'hype', window: true },
  { h: '3be7a505483c0050243c5cbad4700da13925aa4137a55e9e33efd8bc4d05850f', n: 5, kind: 'hype', window: false },
  { h: '8d315ae31b3253daf059b23bbfcc4a74816c3061f49182737aac2261669f1923', n: 12, kind: 'hype', window: true },
  { h: '687f5e475cbdfc4d637cc19369c8e0ba4731aadb1b01002c1f1342f1f8c93131', n: 3, kind: 'hype', window: false },
]);
