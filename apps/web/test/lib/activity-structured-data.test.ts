/**
 * Activity page JSON-LD (Product + AggregateRating, BreadcrumbList). The live
 * page /activity/overnight-desert-safari-qatar showed "5.0 (1)" while its
 * Product had no aggregateRating and its breadcrumb no category: the detail
 * endpoint returned neither the rating figures nor the category slug. These pin
 * what the layout emits from the fields the endpoint now returns.
 */
import {
  buildBreadcrumbJsonLd,
  buildProductJsonLd,
  categoryCrumb,
  type PublicActivity,
} from '@/lib/activity-structured-data';

const ORIGIN = 'https://jadwal.qa';
const URL = `${ORIGIN}/activity/overnight-desert-safari-qatar`;

const overnight: PublicActivity = {
  slug: 'overnight-desert-safari-qatar',
  titleEn: 'Overnight Desert Safari',
  titleAr: 'سفاري صحراوي مع مبيت',
  pricePerPerson: '250',
  avgRating: 5,
  reviewCount: 1,
  category: { nameEn: 'Leisure & Fun', nameAr: 'ترفيه ومرح', slug: 'leisure-fun' },
  country: { currencyCode: 'QAR' },
  vendor: { businessNameEn: 'Sealine Camp', businessNameAr: 'مخيم سيلين' },
};

const product = (a: PublicActivity, lang: 'en' | 'ar' = 'en') =>
  buildProductJsonLd(a, { lang, url: URL, title: 'Overnight Desert Safari', description: 'Desc.', image: null });

describe('buildProductJsonLd — aggregateRating', () => {
  it('a listing with one 5★ review outputs AggregateRating 5.0 from 1 review', () => {
    expect(product(overnight).aggregateRating).toEqual({
      '@type': 'AggregateRating',
      ratingValue: '5.0',
      reviewCount: '1',
      bestRating: '5',
      worstRating: '1',
    });
  });

  it('uses the endpoint\'s average and count as they are (4.3 from 12)', () => {
    expect(product({ ...overnight, avgRating: 4.3, reviewCount: 12 }).aggregateRating).toEqual(
      expect.objectContaining({ ratingValue: '4.3', reviewCount: '12' }),
    );
  });

  it('no reviews → no aggregateRating (Google rejects a zero count)', () => {
    expect(product({ ...overnight, avgRating: null, reviewCount: 0 })).not.toHaveProperty('aggregateRating');
    expect(product({ ...overnight, avgRating: undefined, reviewCount: undefined })).not.toHaveProperty('aggregateRating');
  });

  it('keeps the Offer and Brand', () => {
    const p = product(overnight, 'ar');
    expect(p.offers).toEqual(expect.objectContaining({ price: '250.00', priceCurrency: 'QAR', url: URL }));
    expect(p.brand).toEqual({ '@type': 'Brand', name: 'مخيم سيلين' });
  });
});

describe('categoryCrumb + buildBreadcrumbJsonLd', () => {
  it('every listing with a category gets its crumb (English and Arabic names)', () => {
    expect(categoryCrumb(overnight, 'en', ORIGIN)).toEqual({
      name: 'Leisure & Fun',
      item: `${ORIGIN}/explore?category=leisure-fun`,
    });
    expect(categoryCrumb(overnight, 'ar', ORIGIN)).toEqual({
      name: 'ترفيه ومرح',
      item: `${ORIGIN}/ar/explore?category=leisure-fun`,
    });
  });

  it('no category slug → no crumb', () => {
    expect(categoryCrumb({ ...overnight, category: { nameEn: 'X', nameAr: 'س' } }, 'en', ORIGIN)).toBeNull();
    expect(categoryCrumb({ ...overnight, category: null }, 'en', ORIGIN)).toBeNull();
  });

  it('numbers the crumbs in order', () => {
    expect(buildBreadcrumbJsonLd([
      { name: 'Home', item: ORIGIN },
      { name: 'Leisure & Fun', item: `${ORIGIN}/explore?category=leisure-fun` },
      { name: 'Overnight Desert Safari', item: URL },
    ])).toEqual({
      '@context': 'https://schema.org',
      '@type': 'BreadcrumbList',
      itemListElement: [
        { '@type': 'ListItem', position: 1, name: 'Home', item: ORIGIN },
        { '@type': 'ListItem', position: 2, name: 'Leisure & Fun', item: `${ORIGIN}/explore?category=leisure-fun` },
        { '@type': 'ListItem', position: 3, name: 'Overnight Desert Safari', item: URL },
      ],
    });
  });
});
