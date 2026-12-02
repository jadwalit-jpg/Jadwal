'use client';

/**
 * The launched SEO landing pages (/desert-safari-qatar, /yacht-rental-qatar, …)
 * for the navbar "Activities" menu and the footer "Explore" column.
 *
 * The list is built on the server from `launchedLandings()` (see
 * lib/landing-nav.ts) and handed down through this context by the root layout,
 * so launching a new landing page adds it to the menu and footer with no other
 * change — and the browser only receives slug + H1, not the full landing copy
 * and FAQs that live in lib/seo-landings.ts.
 */
import { createContext, useContext } from 'react';

export interface LandingNavItem {
  slug: string;
  /** The landing page's H1 in each language — the link label. */
  h1: { en: string; ar: string };
}

const LandingNavContext = createContext<LandingNavItem[]>([]);

export function LandingNavProvider({
  items,
  children,
}: {
  items: LandingNavItem[];
  children: React.ReactNode;
}) {
  return <LandingNavContext.Provider value={items}>{children}</LandingNavContext.Provider>;
}

/** Launched landing pages in catalogue order; empty outside the provider. */
export function useLandingNav(): LandingNavItem[] {
  return useContext(LandingNavContext);
}
