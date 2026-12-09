/**
 * sitemap.xml: every LAUNCHED landing page is listed with its hreflang
 * alternates (en, ar, x-default); dormant (noindex) ones are not.
 * /dhow-cruise-doha was dormant until Dec 2026, so neither it nor its Arabic
 * twin was in the sitemap.
 */
import sitemap from '@/app/sitemap';
import { SEO_LANDINGS, launchedLandings } from '@/lib/seo-landings';

const BASE = 'https://jadwal.qa';
const API_ENV = ['INTERNAL_API_URL', 'API_PROXY_TARGET', 'NEXT_PUBLIC_API_URL'] as const;
const savedEnv: Record<string, string | undefined> = {};

// No API in unit tests: the sitemap then holds the static routes, the landing
// pages and the guides (the per-activity URLs come from the API).
beforeAll(() => {
  for (const k of API_ENV) {
    savedEnv[k] = process.env[k];
    delete process.env[k];
  }
});
afterAll(() => {
  for (const k of API_ENV) {
    if (savedEnv[k] === undefined) delete process.env[k];
    else process.env[k] = savedEnv[k];
  }
});

const entryFor = async (path: string) => (await sitemap()).find((e) => e.url === `${BASE}${path}`);

describe('sitemap: landing pages', () => {
  it('lists /dhow-cruise-doha with its en, ar and x-default alternates', async () => {
    expect(await entryFor('/dhow-cruise-doha')).toEqual({
      url: `${BASE}/dhow-cruise-doha`,
      lastModified: expect.any(Date),
      changeFrequency: 'weekly',
      priority: 0.6,
      alternates: {
        languages: {
          en: `${BASE}/dhow-cruise-doha`,
          ar: `${BASE}/ar/dhow-cruise-doha`,
          'x-default': `${BASE}/dhow-cruise-doha`,
        },
      },
    });
  });

  it('lists it in the same form as /doha-boat-tour, right after it', async () => {
    const entries = await sitemap();
    const boat = entries.findIndex((e) => e.url === `${BASE}/doha-boat-tour`);
    expect(boat).toBeGreaterThanOrEqual(0);
    const dhow = entries[boat + 1];
    expect(dhow.url).toBe(`${BASE}/dhow-cruise-doha`);
    expect(Object.keys(dhow).sort()).toEqual(Object.keys(entries[boat]).sort());
    expect(dhow.changeFrequency).toBe(entries[boat].changeFrequency);
    // Same alternates, with only the slug swapped.
    expect(JSON.parse(JSON.stringify(entries[boat].alternates).replace(/doha-boat-tour/g, 'dhow-cruise-doha')))
      .toEqual(dhow.alternates);
  });

  it('lists every launched landing page once, each with both languages', async () => {
    const entries = await sitemap();
    for (const l of launchedLandings()) {
      const matches = entries.filter((e) => e.url === `${BASE}/${l.slug}`);
      expect(matches).toHaveLength(1);
      expect(matches[0].alternates?.languages).toEqual({
        en: `${BASE}/${l.slug}`,
        ar: `${BASE}/ar/${l.slug}`,
        'x-default': `${BASE}/${l.slug}`,
      });
    }
  });

  it('lists no dormant (noindex) landing page, in either language', async () => {
    const dormant = SEO_LANDINGS.filter((l) => !l.launched).map((l) => l.slug);
    expect(dormant.length).toBeGreaterThan(0);
    expect(dormant).not.toContain('dhow-cruise-doha');
    const urls = (await sitemap()).flatMap((e) => [e.url, ...Object.values(e.alternates?.languages ?? {})]);
    for (const slug of dormant) {
      expect(urls).not.toContain(`${BASE}/${slug}`);
      expect(urls).not.toContain(`${BASE}/ar/${slug}`);
    }
  });
});
