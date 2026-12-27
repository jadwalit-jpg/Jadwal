/**
 * schema.org JSON-LD for the activity page (Product + Offer + AggregateRating,
 * BreadcrumbList). Pure functions over the public /catalog/activities/:slug
 * payload so the output can be unit-tested; layout.tsx renders the objects via
 * the audited <JsonLd> component.
 */

export interface PublicActivity {
  slug?: string;
  titleEn?: string;
  titleAr?: string;
  descriptionEn?: string | null;
  descriptionAr?: string | null;
  coverImage?: string | null;
  pricePerPerson?: number | string | null;
  /** Over ALL reviews, rounded to one decimal; null with no reviews. */
  avgRating?: number | string | null;
  reviewCount?: number | null;
  category?: { nameEn?: string | null; nameAr?: string | null; slug?: string | null } | null;
  subCategoryId?: string | null;
  country?: { nameEn?: string | null; currencyCode?: string | null } | null;
  vendor?: { businessNameEn?: string | null; businessNameAr?: string | null } | null;
}

export type Lang = 'en' | 'ar';

export interface Crumb {
  name: string;
  item: string;
}

export function buildProductJsonLd(
  activity: PublicActivity,
  opts: { lang: Lang; url: string; title: string; description: string; image: string | null },
): Record<string, unknown> {
  const price = activity.pricePerPerson != null ? Number(activity.pricePerPerson) : null;
  const currency = activity.country?.currencyCode || 'QAR';
  const brand = opts.lang === 'ar'
    ? activity.vendor?.businessNameAr || activity.vendor?.businessNameEn
    : activity.vendor?.businessNameEn;
  const reviewCount = Number(activity.reviewCount ?? 0);
  const avgRating = Number(activity.avgRating ?? 0);

  const product: Record<string, unknown> = {
    '@context': 'https://schema.org',
    '@type': 'Product',
    name: opts.title,
    url: opts.url,
  };
  if (opts.description) product.description = opts.description;
  if (opts.image) product.image = [opts.image];
  if (brand) product.brand = { '@type': 'Brand', name: brand };
  if (price != null && Number.isFinite(price) && price >= 0) {
    product.offers = {
      '@type': 'Offer',
      price: price.toFixed(2),
      priceCurrency: currency,
      availability: 'https://schema.org/InStock',
      url: opts.url,
    };
  }
  // Every listing with at least one review gets AggregateRating — the same
  // figures the page shows ("5.0 (1)").
  if (Number.isFinite(reviewCount) && reviewCount > 0 && Number.isFinite(avgRating) && avgRating > 0) {
    product.aggregateRating = {
      '@type': 'AggregateRating',
      ratingValue: avgRating.toFixed(1),
      reviewCount: String(reviewCount),
      bestRating: '5',
      worstRating: '1',
    };
  }
  return product;
}

/** The category crumb: the listing's category on /explore (used when no landing page matches). */
export function categoryCrumb(activity: PublicActivity, lang: Lang, origin: string): Crumb | null {
  const name = lang === 'ar' ? activity.category?.nameAr : activity.category?.nameEn;
  const slug = activity.category?.slug;
  if (!name || !slug) return null;
  const explore = lang === 'ar' ? '/ar/explore' : '/explore';
  return { name, item: `${origin}${explore}?category=${encodeURIComponent(slug)}` };
}

export function buildBreadcrumbJsonLd(crumbs: Crumb[]): Record<string, unknown> {
  return {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: crumbs.map((c, i) => ({ '@type': 'ListItem', position: i + 1, name: c.name, item: c.item })),
  };
}
