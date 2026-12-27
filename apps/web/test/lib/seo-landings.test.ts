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
    expect(en).toHaveLength(7);
    expect(ar).toHaveLength(7);
    for (const { q, a } of [...en, ...ar]) {
      expect(q).not.toMatch(/\[[^\]]*\]/);
      expect(a).not.toMatch(/\[[^\]]*\]/);
    }
  });

  describe('dhow-cruise-doha (launched Dec 2026)', () => {
    const dhow = SEO_LANDINGS.find((l) => l.slug === 'dhow-cruise-doha')!;
    const ARABIC = /[\u0600-\u06FF]/;

    test('is launched, so the page is indexable and listed', () => {
      expect(dhow.launched).toBe(true);
      expect(launchedLandings().map((l) => l.slug)).toContain('dhow-cruise-doha');
      expect(dhow.filter).toEqual({ search: 'dhow' });
    });

    test('has its own EN + AR copy, not the dormant template', () => {
      const en = landingCopy(dhow, 'en');
      const ar = landingCopy(dhow, 'ar');
      // The H1 is the navbar / footer link label.
      expect(en.h1).toBe('Dhow Cruise in Doha');
      expect(ar.h1).toBe('رحلات السنبوك في الدوحة');
      expect(en.metaTitle).toBe('Dhow Cruise Doha | Private Dhow from QAR 2,000');
      // The dormant template: "Explore <keyword> in Qatar…" / "Book <keyword> in Qatar…".
      expect(en.intro).not.toContain('Explore Dhow Cruise Doha');
      expect(en.metaDescription).not.toContain('Book Dhow Cruise Doha in Qatar');
      expect(ar.intro).not.toContain('استكشف رحلة سنبوك في الدوحة في قطر');
      expect(ar.metaDescription).not.toContain('احجز رحلة سنبوك في الدوحة في قطر');
      for (const c of [en, ar]) {
        expect(c.metaTitle.length).toBeLessThanOrEqual(60);
        expect(c.metaDescription.length).toBeGreaterThanOrEqual(80);
        expect(c.metaDescription.length).toBeLessThanOrEqual(160);
      }
      for (const text of [ar.intro, ar.metaTitle, ar.metaDescription]) expect(text).toMatch(ARABIC);
    });

    test('Arabic calls the boat السنبوك everywhere; English and the address stay as they were', () => {
      const ar = landingCopy(dhow, 'ar');
      const all = [ar.h1, ar.intro, ar.metaTitle, ar.metaDescription, ...(dhow.faq?.ar ?? []).flatMap((f) => [f.q, f.a])];
      expect(all).toHaveLength(14);
      for (const text of all) expect(text).not.toMatch(/داو|محمل|مركب/);
      for (const text of [ar.h1, ar.intro, ar.metaTitle, ar.metaDescription]) expect(text).toContain('سنبوك');
      expect(ar.metaTitle).toBe('رحلة سنبوك في الدوحة — سنبوك خاص من 2,000 ريال');
      expect(dhow.keywordAr).toBe('رحلة سنبوك في الدوحة');
      expect(landingCopy(dhow, 'en').h1).toBe('Dhow Cruise in Doha');
      expect(dhow.slug).toBe('dhow-cruise-doha');
    });

    test('FAQ: five questions in each language, no [ ] placeholders', () => {
      // A bracket placeholder would switch off the FAQPage structured data.
      const en = dhow.faq?.en ?? [];
      const ar = dhow.faq?.ar ?? [];
      expect(en).toHaveLength(5);
      expect(ar).toHaveLength(5);
      for (const { q, a } of [...en, ...ar]) {
        expect(q).not.toMatch(/\[[^\]]*\]/);
        expect(a).not.toMatch(/\[[^\]]*\]/);
      }
      for (const { q, a } of ar) {
        expect(q).toMatch(ARABIC);
        expect(a).toMatch(ARABIC);
      }
    });

    test('no text depends on the seasonal Katara fireworks listing (14 to 17 Dec only)', () => {
      // That listing is turned off after 17 Dec. Its dates and its prices
      // (QAR 70 adults, QAR 40 kids) must not be in the meta tags, and the page
      // text must read the same once only the private dhow is listed.
      const all = (['en', 'ar'] as const).flatMap((lang) => {
        const c = landingCopy(dhow, lang);
        return [c.h1, c.intro, c.metaTitle, c.metaDescription, ...(dhow.faq?.[lang] ?? []).flatMap((f) => [f.q, f.a])];
      });
      expect(all).toHaveLength(28);
      for (const text of all) {
        expect(text).not.toMatch(/firework|katara|december|\bdec\b/i);
        expect(text).not.toMatch(/كتارا|ألعاب|نارية|ديسمبر/);
        expect(text).not.toMatch(/(^|\D)(14|17|70|40)(\D|$)/);
      }
    });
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
