/**
 * Which SEO landing page a listing belongs to — for the activity page's
 * category crumb (visible + BreadcrumbList) and its "More like this" block.
 *
 * Uses the same filters the landing pages use (lib/seo-landings.ts):
 *   - a landing that lists SUB-categories (desert-safari-qatar: desert-camp,
 *     camping) claims listings tagged with one of them;
 *   - otherwise the landing whose `category` is the listing's category
 *     (water-activities → water-activities-qatar, resorts-more- →
 *     resorts-chalets-qatar), narrowed to the more specific page when the
 *     English title contains that page's search word ("yacht" →
 *     yacht-rental-qatar, "caravan" → caravan-rental-qatar).
 * Only LAUNCHED landings are considered. No match → null, and the activity
 * page keeps its previous behaviour (plain category name, /explore crumb).
 */
import { getLanding, launchedLandings, type SeoLanding } from './seo-landings';

export interface ListingForLanding {
  titleEn?: string | null;
  category?: { slug?: string | null } | null;
  /** The listing's sub-category slug, if it has one. */
  subCategorySlug?: string | null;
}

/** Category landing → narrower landings picked by a word in the listing title. */
const TITLE_NARROWING: Record<string, string[]> = {
  'water-activities-qatar': ['yacht-rental-qatar'],
  'resorts-chalets-qatar': ['caravan-rental-qatar'],
};

export function landingForListing(listing: ListingForLanding): SeoLanding | null {
  const launched = launchedLandings();

  const sub = listing.subCategorySlug;
  if (sub) {
    const bySub = launched.find((l) => l.filter.subCategories?.includes(sub));
    if (bySub) return bySub;
  }

  const category = listing.category?.slug;
  if (!category) return null;
  const byCategory = launched.find((l) => l.filter.category === category);
  if (!byCategory) return null;

  const title = (listing.titleEn ?? '').toLowerCase();
  for (const slug of TITLE_NARROWING[byCategory.slug] ?? []) {
    const narrower = getLanding(slug);
    const word = narrower?.filter.search?.toLowerCase();
    if (narrower?.launched && word && title.includes(word)) return narrower;
  }
  return byCategory;
}
