import {
  SEO_LANDINGS,
  getLanding,
  allLandingSlugs,
  launchedLandings,
  landingCopy,
} from '@/lib/seo-landings';

// Single-segment top-level routes that already exist under app/. The root
// [landingSlug] catch-all must NEVER define one of these slugs — static routes
// win, but a clash would mean a dead/duplicate config entry. (Includes `blog`,
// reserved for Phase B.)
const RESERVED_ROUTES = new Set([
  'about', 'account', 'activity', 'admin', 'api', 'blog', 'bookings', 'contact',
  'explore', 'forgot-password', 'health', 'likes', 'login', 'maintenance',
  'notifications', 'offers', 'payment', 'privacy', 'profile', 'register',
  'reset-password', 'terms', 'vendor', 'verify-email',
]);

describe('seo-landings config integrity', () => {
  test('every slug is unique', () => {
    const slugs = allLandingSlugs();
    expect(new Set(slugs).size).toBe(slugs.length);
  });

  test('every slug is a valid lowercase-hyphen URL segment', () => {
    for (const s of allLandingSlugs()) {
      expect(s).toMatch(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
    }
  });

  test('no slug collides with an existing top-level route', () => {
    for (const s of allLandingSlugs()) {
      expect(RESERVED_ROUTES.has(s)).toBe(false);
    }
  });

  test('every related slug resolves to a real, launched landing', () => {
    for (const l of SEO_LANDINGS) {
      for (const r of l.related) {
        const target = getLanding(r);
        expect(target).toBeDefined();
        // internal links should point only at launched (indexable) pages
        expect(target!.launched).toBe(true);
      }
    }
  });

  test('launched pages have full EN + AR override copy (not templated)', () => {
    for (const l of launchedLandings()) {
      expect(l.copy?.en?.h1).toBeTruthy();
      expect(l.copy?.en?.metaTitle).toBeTruthy();
      expect(l.copy?.en?.metaDescription).toBeTruthy();
      expect(l.copy?.ar?.h1).toBeTruthy();
      expect(l.copy?.ar?.metaTitle).toBeTruthy();
      expect(l.copy?.ar?.metaDescription).toBeTruthy();
    }
  });

  test('every landing has a usable filter (category, search OR sub-categories)', () => {
    for (const l of SEO_LANDINGS) {
      expect(
        Boolean(l.filter.category) || Boolean(l.filter.search) || Boolean(l.filter.subCategories?.length),
      ).toBe(true);
    }
  });

  test('desert-safari-qatar filters by the desert sub-categories, not the broad leisure category', () => {
    // The broad `category: 'leisure-fun'` filter pulled the city tours onto the
    // safari ad landing page. Guard against a revert.
    const desert = SEO_LANDINGS.find((l) => l.slug === 'desert-safari-qatar')!;
    expect(desert.filter.category).toBeUndefined();
    expect(desert.filter.subCategories).toEqual(['desert-camp', 'camping']);
  });

  test('FAQ entries are complete and only ad landings carry the ad-card extras', () => {
    for (const l of SEO_LANDINGS) {
      for (const items of Object.values(l.faq ?? {})) {
        for (const { q, a } of items ?? []) {
          expect(q.trim().length).toBeGreaterThan(0);
          expect(a.trim().length).toBeGreaterThan(0);
        }
      }
    }
    expect(SEO_LANDINGS.filter((l) => l.adLanding).map((l) => l.slug)).toEqual(['desert-safari-qatar']);
  });

  test('desert-safari-qatar FAQ is complete in English and Arabic, with no [ ] placeholders', () => {
    // A bracket placeholder suppresses the FAQPage structured data on the page,
    // so both languages must stay placeholder-free.
    const desert = SEO_LANDINGS.find((l) => l.slug === 'desert-safari-qatar')!;
    const en = desert.faq?.en ?? [];
    const ar = desert.faq?.ar ?? [];
    // 9 since Dec 2026: cancellation and best-season questions were added.
    expect(en).toHaveLength(9);
    expect(ar).toHaveLength(9);
    for (const { q, a } of [...en, ...ar]) {
      expect(q).not.toMatch(/\[[^\]]*\]/);
      expect(a).not.toMatch(/\[[^\]]*\]/);
    }
  });

  test('landingCopy always returns non-empty strings (override or templated)', () => {
    for (const l of SEO_LANDINGS) {
      for (const lang of ['en', 'ar'] as const) {
        const c = landingCopy(l, lang);
        expect(c.h1).toBeTruthy();
        expect(c.intro).toBeTruthy();
        expect(c.metaTitle).toBeTruthy();
        expect(c.metaDescription).toBeTruthy();
      }
    }
  });

  test('there is at least one launched page and meta descriptions are SEO-length', () => {
    const launched = launchedLandings();
    expect(launched.length).toBeGreaterThanOrEqual(1);
    for (const l of launched) {
      const desc = l.copy!.en!.metaDescription;
      expect(desc.length).toBeGreaterThanOrEqual(80);
      expect(desc.length).toBeLessThanOrEqual(170);
    }
  });
});
