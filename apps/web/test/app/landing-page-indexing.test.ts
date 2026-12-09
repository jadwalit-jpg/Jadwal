/**
 * Landing pages (/[landingSlug]): a LAUNCHED page is indexable, a dormant one
 * is "noindex, follow", and each language has its own canonical plus the
 * en / ar / x-default alternates.
 *
 * /dhow-cruise-doha was dormant until Dec 2026: Search Console reported
 * "Excluded by 'noindex' tag" for it and for /ar/dhow-cruise-doha.
 */
jest.mock('server-only', () => ({}), { virtual: true });
const fetchActivitiesForLanding = jest.fn();
jest.mock('@/lib/seo-fetch', () => ({
  fetchActivitiesForLanding: (...args: unknown[]) => fetchActivitiesForLanding(...args),
}));
let mockLang: 'en' | 'ar' = 'en';
jest.mock('@/lib/lang-cookie.server', () => ({ readLangServer: async () => mockLang }));
jest.mock('@/components/navbar', () => ({ __esModule: true, default: () => null }));
jest.mock('@/components/footer', () => ({ __esModule: true, default: () => null }));
jest.mock('@/components/ui', () => ({ ActivityCard: () => null }));

import { generateMetadata } from '../../src/app/[landingSlug]/page';
import { SEO_LANDINGS, getLanding, landingCopy } from '@/lib/seo-landings';

const meta = (landingSlug: string, lang: 'en' | 'ar') => {
  mockLang = lang;
  return generateMetadata({ params: Promise.resolve({ landingSlug }) });
};

beforeEach(() => {
  mockLang = 'en';
  fetchActivitiesForLanding.mockReset().mockResolvedValue({ data: [], total: 0 });
});

describe('/dhow-cruise-doha is indexable in both languages', () => {
  const PAIR = { en: '/dhow-cruise-doha', ar: '/ar/dhow-cruise-doha', 'x-default': '/dhow-cruise-doha' };

  it('English: index, follow; canonical /dhow-cruise-doha; en, ar and x-default alternates', async () => {
    const m = await meta('dhow-cruise-doha', 'en');
    expect(m.robots).toEqual({ index: true, follow: true });
    expect(m.alternates).toEqual({ canonical: '/dhow-cruise-doha', languages: PAIR });
    expect(m.title).toBe('Dhow Cruise Doha | Private Dhow from QAR 2,000');
    expect(m.description).toBe(landingCopy(getLanding('dhow-cruise-doha')!, 'en').metaDescription);
  });

  it('Arabic: index, follow; canonical /ar/dhow-cruise-doha; the same alternates; Arabic title and description', async () => {
    const m = await meta('dhow-cruise-doha', 'ar');
    expect(m.robots).toEqual({ index: true, follow: true });
    expect(m.alternates).toEqual({ canonical: '/ar/dhow-cruise-doha', languages: PAIR });
    expect(String(m.title)).toMatch(/[\u0600-\u06FF]/);
    expect(String(m.description)).toMatch(/[\u0600-\u06FF]/);
    expect(m.openGraph).toMatchObject({ url: '/ar/dhow-cruise-doha', locale: 'ar_QA' });
  });

  it('is treated like /doha-boat-tour: same robots, same alternates with the slug swapped', async () => {
    for (const lang of ['en', 'ar'] as const) {
      const dhow = await meta('dhow-cruise-doha', lang);
      const boat = await meta('doha-boat-tour', lang);
      expect(dhow.robots).toEqual(boat.robots);
      expect(dhow.alternates).toEqual(
        JSON.parse(JSON.stringify(boat.alternates).replace(/doha-boat-tour/g, 'dhow-cruise-doha')),
      );
    }
  });
});

describe('robots follows the registry for every landing page', () => {
  it('launched pages are index, follow; dormant pages are noindex, follow', async () => {
    for (const l of SEO_LANDINGS) {
      for (const lang of ['en', 'ar'] as const) {
        expect((await meta(l.slug, lang)).robots).toEqual({ index: l.launched, follow: true });
      }
    }
  });
});
