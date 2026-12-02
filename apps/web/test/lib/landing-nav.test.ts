/**
 * Navbar "Activities" menu + footer "Explore" column source: every LAUNCHED
 * landing page, labelled with its H1 in both languages, in catalogue order.
 */
import { landingNavItems } from '@/lib/landing-nav';
import { launchedLandings, landingCopy, SEO_LANDINGS } from '@/lib/seo-landings';

describe('landingNavItems', () => {
  it('lists exactly the launched landing pages, in order, with their EN and AR H1s', () => {
    expect(landingNavItems()).toEqual(
      launchedLandings().map((l) => ({
        slug: l.slug,
        h1: { en: landingCopy(l, 'en').h1, ar: landingCopy(l, 'ar').h1 },
      })),
    );
  });

  it('covers the six category pages the audit found unlinked, Desert Safari included', () => {
    expect(landingNavItems().map((i) => i.slug)).toEqual(
      expect.arrayContaining([
        'desert-safari-qatar', 'water-activities-qatar', 'resorts-chalets-qatar',
        'yacht-rental-qatar', 'caravan-rental-qatar', 'doha-boat-tour',
      ]),
    );
  });

  it('never links a dormant (noindex) landing page', () => {
    const dormant = SEO_LANDINGS.filter((l) => !l.launched).map((l) => l.slug);
    expect(dormant.length).toBeGreaterThan(0);
    for (const item of landingNavItems()) expect(dormant).not.toContain(item.slug);
  });

  it('every label is a real H1 (non-empty, both languages)', () => {
    for (const item of landingNavItems()) {
      expect(item.h1.en.trim()).not.toBe('');
      expect(item.h1.ar.trim()).not.toBe('');
      expect(item.h1.ar).toMatch(/[؀-ۿ]/);
    }
  });
});
