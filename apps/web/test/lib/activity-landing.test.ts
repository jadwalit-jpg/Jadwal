/**
 * Listing → landing page, for the activity page's category crumb, its
 * BreadcrumbList and "More like this". The rules follow the landing filters in
 * lib/seo-landings.ts (sub-categories, category, title word); no match keeps
 * the old behaviour (null).
 */
jest.mock('server-only', () => ({}), { virtual: true });
const fetchCategorySlugIds = jest.fn();
jest.mock('@/lib/seo-fetch', () => ({ fetchCategorySlugIds: () => fetchCategorySlugIds() }));

import { landingForListing } from '@/lib/activity-landing';
import { landingForActivityDetail } from '@/lib/activity-landing.server';
import { getLanding } from '@/lib/seo-landings';

const slugOf = (l: ReturnType<typeof landingForListing>) => l?.slug ?? null;

describe('landingForListing', () => {
  it('Desert Camp and camping sub-categories → desert-safari-qatar', () => {
    expect(slugOf(landingForListing({ titleEn: 'Overnight Desert Safari', category: { slug: 'leisure-fun' }, subCategorySlug: 'desert-camp' })))
      .toBe('desert-safari-qatar');
    expect(slugOf(landingForListing({ titleEn: 'Al Rehlah Camp', category: { slug: 'leisure-fun' }, subCategorySlug: 'camping' })))
      .toBe('desert-safari-qatar');
  });

  it('water-activities → water-activities-qatar; with "yacht" in the title → yacht-rental-qatar', () => {
    expect(slugOf(landingForListing({ titleEn: 'Kayak Ride', category: { slug: 'water-activities' } })))
      .toBe('water-activities-qatar');
    expect(slugOf(landingForListing({ titleEn: 'Speed Boat (up to 4)', category: { slug: 'water-activities' } })))
      .toBe('water-activities-qatar');
    expect(slugOf(landingForListing({ titleEn: 'Q Luxury Yacht', category: { slug: 'water-activities' } })))
      .toBe('yacht-rental-qatar');
    expect(slugOf(landingForListing({ titleEn: 'C-RAY LUXURY YACHT', category: { slug: 'water-activities' } })))
      .toBe('yacht-rental-qatar');
  });

  it('resorts-more- → resorts-chalets-qatar; with "caravan" in the title → caravan-rental-qatar', () => {
    expect(slugOf(landingForListing({ titleEn: 'Ghatha Resort', category: { slug: 'resorts-more-' } })))
      .toBe('resorts-chalets-qatar');
    expect(slugOf(landingForListing({ titleEn: 'Al Reem Caravan', category: { slug: 'resorts-more-' } })))
      .toBe('caravan-rental-qatar');
  });

  it('the title word only narrows within its own category', () => {
    // A "yacht" in another category is not a yacht-rental page listing.
    expect(landingForListing({ titleEn: 'Yacht Party Tour', category: { slug: 'leisure-fun' } })).toBeNull();
    // A caravan in water activities stays on the water page.
    expect(slugOf(landingForListing({ titleEn: 'Caravan by the beach', category: { slug: 'water-activities' } })))
      .toBe('water-activities-qatar');
  });

  it('no match → null (the page keeps its old crumb and shows no "More like this")', () => {
    expect(landingForListing({ titleEn: 'Grand Doha City Tour', category: { slug: 'leisure-fun' }, subCategorySlug: 'tour-trip' })).toBeNull();
    expect(landingForListing({ titleEn: 'Anything', category: { slug: 'playgrounds-sports' } })).toBeNull();
    expect(landingForListing({ titleEn: 'Anything', category: null })).toBeNull();
    expect(landingForListing({})).toBeNull();
  });

  it('only ever returns launched landing pages', () => {
    const samples = [
      { titleEn: 'x', category: { slug: 'water-activities' } },
      { titleEn: 'yacht', category: { slug: 'water-activities' } },
      { titleEn: 'caravan', category: { slug: 'resorts-more-' } },
      { titleEn: 'x', category: { slug: 'leisure-fun' }, subCategorySlug: 'camping' },
    ];
    for (const s of samples) expect(landingForListing(s)?.launched).toBe(true);
  });

  it('uses the landing filters themselves (no second copy of the rules)', () => {
    expect(getLanding('desert-safari-qatar')?.filter.subCategories).toEqual(['desert-camp', 'camping']);
    expect(getLanding('water-activities-qatar')?.filter.category).toBe('water-activities');
    expect(getLanding('resorts-chalets-qatar')?.filter.category).toBe('resorts-more-');
    expect(getLanding('yacht-rental-qatar')?.filter.search).toBe('yacht');
    expect(getLanding('caravan-rental-qatar')?.filter.search).toBe('caravan');
  });
});

describe('landingForActivityDetail (sub-category id → slug)', () => {
  beforeEach(() => fetchCategorySlugIds.mockReset());

  it('resolves the sub-category id through the public categories list', async () => {
    fetchCategorySlugIds.mockResolvedValue(new Map([['leisure-fun', 'cat-1'], ['desert-camp', 'sub-1'], ['camping', 'sub-2']]));
    const landing = await landingForActivityDetail({ titleEn: 'Overnight Desert Safari', category: { slug: 'leisure-fun' }, subCategoryId: 'sub-2' });
    expect(landing?.slug).toBe('desert-safari-qatar');
  });

  it('no sub-category → no categories fetch, category rules only', async () => {
    const landing = await landingForActivityDetail({ titleEn: 'Q Luxury Yacht', category: { slug: 'water-activities' }, subCategoryId: null });
    expect(landing?.slug).toBe('yacht-rental-qatar');
    expect(fetchCategorySlugIds).not.toHaveBeenCalled();
  });

  it('categories list unavailable → falls back to the main category', async () => {
    fetchCategorySlugIds.mockResolvedValue(new Map());
    expect(await landingForActivityDetail({ titleEn: 'Overnight', category: { slug: 'leisure-fun' }, subCategoryId: 'sub-1' })).toBeNull();
    expect((await landingForActivityDetail({ titleEn: 'Kayak', category: { slug: 'water-activities' }, subCategoryId: 'sub-x' }))?.slug)
      .toBe('water-activities-qatar');
  });
});
