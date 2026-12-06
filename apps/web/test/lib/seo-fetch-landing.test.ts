/**
 * fetchActivitiesForLanding decides which listings appear on an SEO landing
 * page (and in the blog guide picks drawn from it). Its failure modes are
 * silent: a wrong id renders an empty grid, a missing de-dupe shows the same
 * trip twice, and a fallback to the broad category re-adds the city tours to
 * the desert-safari ad page. These pin the rules.
 */

// The real module starts with `import 'server-only'`, which throws outside a
// React Server Component. Stub it (virtual: the package is resolved by Next).
jest.mock('server-only', () => ({}), { virtual: true });

import { fetchActivitiesForLanding, fetchCategorySlugIds } from '@/lib/seo-fetch';

const CATEGORIES = [
  {
    id: 'cat-leisure',
    slug: 'leisure-fun',
    children: [
      { id: 'sub-desert', slug: 'desert-camp' },
      { id: 'sub-tour', slug: 'tour-trip' },
      { id: 'sub-camping', slug: 'camping' },
    ],
  },
  { id: 'cat-water', slug: 'water-activities', children: [] },
];

function row(id: string) {
  return { id, slug: `slug-${id}`, titleEn: id, titleAr: id, pricePerPerson: '100', coverImage: null, bookingType: 'DAILY' };
}

const BY_CATEGORY_ID: Record<string, ReturnType<typeof row>[]> = {
  'sub-desert': [row('safari-8h'), row('overnight'), row('shared')],
  'sub-camping': [row('al-rehlah'), row('shared')], // 'shared' overlaps on purpose
  'sub-tour': [row('city-tour')],
};

let calls: string[] = [];

beforeEach(() => {
  calls = [];
  process.env.INTERNAL_API_URL = 'http://api.test/api';
  global.fetch = jest.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    calls.push(url);
    if (url.endsWith('/catalog/categories')) {
      return { ok: true, json: async () => CATEGORIES } as Response;
    }
    const u = new URL(url);
    const id = u.searchParams.get('categoryId');
    const data = id ? BY_CATEGORY_ID[id] ?? [] : [row('from-plain-filter')];
    return { ok: true, json: async () => ({ data, total: data.length }) } as Response;
  }) as unknown as typeof fetch;
});

afterAll(() => {
  delete process.env.INTERNAL_API_URL;
});

describe('fetchCategorySlugIds', () => {
  it('maps parent AND child slugs to ids', async () => {
    const ids = await fetchCategorySlugIds();
    expect(ids.get('leisure-fun')).toBe('cat-leisure');
    expect(ids.get('desert-camp')).toBe('sub-desert');
    expect(ids.get('camping')).toBe('sub-camping');
  });

  it('returns an empty map when the API fails', async () => {
    global.fetch = jest.fn(async () => { throw new Error('down'); }) as unknown as typeof fetch;
    expect((await fetchCategorySlugIds()).size).toBe(0);
  });
});

describe('fetchActivitiesForLanding — sub-category landings', () => {
  it('queries each sub-category by id and never the broad parent category', async () => {
    const { data } = await fetchActivitiesForLanding({ subCategories: ['desert-camp', 'camping'] }, 12);

    expect(data.map((a) => a.id)).toEqual(['safari-8h', 'overnight', 'shared', 'al-rehlah']);
    expect(data.map((a) => a.id)).not.toContain('city-tour');
    const listCalls = calls.filter((c) => c.includes('/catalog/activities'));
    expect(listCalls).toHaveLength(2);
    expect(listCalls.some((c) => c.includes('category=leisure-fun'))).toBe(false);
  });

  it('de-dupes a listing returned by two sub-categories', async () => {
    const { data } = await fetchActivitiesForLanding({ subCategories: ['desert-camp', 'camping'] }, 12);
    expect(data.filter((a) => a.id === 'shared')).toHaveLength(1);
  });

  it('caps the merged result at the limit', async () => {
    const { data } = await fetchActivitiesForLanding({ subCategories: ['desert-camp', 'camping'] }, 2);
    expect(data).toHaveLength(2);
  });

  it('renders the empty state (not the broad category) when no slug resolves', async () => {
    const { data, total } = await fetchActivitiesForLanding({ subCategories: ['does-not-exist'] }, 12);
    expect(data).toEqual([]);
    expect(total).toBe(0);
    expect(calls.filter((c) => c.includes('/catalog/activities'))).toHaveLength(0);
  });
});

describe('fetchActivitiesForLanding — plain landings are unchanged', () => {
  it('passes a category / search filter straight through to the list endpoint', async () => {
    const { data } = await fetchActivitiesForLanding({ search: 'yacht' }, 12);
    expect(data.map((a) => a.id)).toEqual(['from-plain-filter']);
    expect(calls).toHaveLength(1);
    expect(calls[0]).toContain('search=yacht');
    expect(calls[0]).toContain('limit=12');
  });
});

describe('fetchActivitiesForLanding — pages through the 20-per-request API', () => {
  // A paged catalog like the real one: `limit` capped at 20, `page` 1-based.
  function pagedApi(totals: Record<string, number>, failPage?: number) {
    global.fetch = jest.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      calls.push(url);
      if (url.endsWith('/catalog/categories')) {
        return { ok: true, json: async () => CATEGORIES } as Response;
      }
      const u = new URL(url);
      const key = u.searchParams.get('categoryId') ?? u.searchParams.get('search') ?? u.searchParams.get('category') ?? '';
      const total = totals[key] ?? 0;
      const take = Math.min(Number(u.searchParams.get('limit')) || 20, 20);
      const page = Number(u.searchParams.get('page')) || 1;
      if (page === failPage) return { ok: false, json: async () => ({}) } as Response;
      const ids = Array.from({ length: total }, (_, i) => `${key}-${i + 1}`);
      const data = ids.slice((page - 1) * take, page * take).map(row);
      return { ok: true, json: async () => ({ data, total }) } as Response;
    }) as unknown as typeof fetch;
  }
  const listCalls = () => calls.filter((c) => c.includes('/catalog/activities'));

  it('returns all 28 listings of a 28-listing page in two requests', async () => {
    pagedApi({ 'water-activities': 28 });
    const { data, total } = await fetchActivitiesForLanding({ category: 'water-activities' }, 60);
    expect(data).toHaveLength(28);
    expect(total).toBe(28);
    expect(data[0].id).toBe('water-activities-1');
    expect(data[27].id).toBe('water-activities-28');
    expect(listCalls()).toHaveLength(2);
    expect(listCalls().every((c) => c.includes('limit=20'))).toBe(true);
    expect(listCalls().some((c) => c.includes('page=2'))).toBe(true);
  });

  it('stops at the limit: 60 of 75 listings, three requests', async () => {
    pagedApi({ boat: 75 });
    const { data } = await fetchActivitiesForLanding({ search: 'boat' }, 60);
    expect(data).toHaveLength(60);
    expect(new Set(data.map((a) => a.id)).size).toBe(60);
    expect(listCalls()).toHaveLength(3);
  });

  it('makes one request when everything fits on the first page', async () => {
    pagedApi({ yacht: 5 });
    const { data } = await fetchActivitiesForLanding({ search: 'yacht' }, 60);
    expect(data).toHaveLength(5);
    expect(listCalls()).toHaveLength(1);
  });

  it('keeps the listings before a failed page', async () => {
    pagedApi({ boat: 45 }, 2);
    const { data } = await fetchActivitiesForLanding({ search: 'boat' }, 60);
    expect(data.map((a) => a.id)).toEqual(Array.from({ length: 20 }, (_, i) => `boat-${i + 1}`));
  });

  it('pages each sub-category too, then de-dupes and caps the merged list', async () => {
    pagedApi({ 'sub-desert': 25, 'sub-camping': 3 });
    const { data } = await fetchActivitiesForLanding({ subCategories: ['desert-camp', 'camping'] }, 60);
    expect(data).toHaveLength(28);
    expect(listCalls()).toHaveLength(3); // desert: 2 pages, camping: 1
  });

  it('a limit of 20 or less stays a single request with that limit (other callers unchanged)', async () => {
    pagedApi({ yacht: 30 });
    const { data } = await fetchActivitiesForLanding({ search: 'yacht' }, 5);
    expect(data).toHaveLength(5);
    expect(listCalls()).toHaveLength(1);
    expect(listCalls()[0]).toContain('limit=5');
    expect(listCalls()[0]).not.toContain('page=');
  });
});
