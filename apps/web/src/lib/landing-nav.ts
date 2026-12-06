/**
 * Server-side source for the navbar / footer landing links: every LAUNCHED
 * landing page, labelled with its H1 in both languages. Consumed by the root
 * layout and passed to client components via LandingNavProvider.
 */
import { launchedLandings, landingCopy } from './seo-landings';
import type { LandingNavItem } from '@/context/landing-nav-context';

export function landingNavItems(): LandingNavItem[] {
  return launchedLandings().map((l) => ({
    slug: l.slug,
    h1: { en: landingCopy(l, 'en').h1, ar: landingCopy(l, 'ar').h1 },
  }));
}
