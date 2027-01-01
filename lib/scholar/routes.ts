/*
 * The pages of each site that have the agent. The page field in a request comes from the
 * browser, so it is only ever used as a key into this list. Anything else becomes "/other".
 * On dbg that is the one page of the parent company. A test compares the list with the site
 * it runs in.
 * This file is identical in both site repos (see SHARED.sha256).
 */
import type { SiteId } from './types';

export const OTHER_PAGE = '/other';

export const SITE_ROUTES: Readonly<Record<SiteId, readonly string[]>> = Object.freeze({
  dbg: Object.freeze(['/']),
  circuit: Object.freeze([
    '/',
    '/about',
    '/autopsy',
    '/causal',
    '/decisions',
    '/field-notes',
    '/forecasting',
    '/method',
    '/method/breaker',
    '/method/current',
    '/method/glossary',
    '/method/ground',
    '/method/signal',
    '/method/switch',
    '/practice',
    '/privacy',
    '/proof',
    '/scorecard',
    '/terms',
    '/work-with-me',
  ]),
});

/** One of the listed pages of this site, or "/other". Never any other text. */
export function normalizeApprovedPage(raw: unknown, site: SiteId): string {
  if (typeof raw !== 'string' || raw.length > 500) return OTHER_PAGE;
  const path = raw.split(/[?#]/, 1)[0].replace(/(.)\/+$/, '$1');
  const routes = SITE_ROUTES[site] ?? [];
  return routes.find((r) => r === path) ?? OTHER_PAGE;
}
