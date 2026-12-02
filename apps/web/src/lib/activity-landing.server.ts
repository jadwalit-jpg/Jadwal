import 'server-only';
import { cache } from 'react';
import { fetchCategorySlugIds } from './seo-fetch';
import { landingForListing } from './activity-landing';
import type { SeoLanding } from './seo-landings';

/**
 * Landing page for a listing as the detail endpoint returns it. The endpoint
 * gives the sub-category as an id; the slug comes from the public categories
 * list (hourly ISR, shared with the landing pages). If that list is
 * unavailable the listing is matched on its main category alone.
 * Request-memoised: the layout (structured data) and the page (breadcrumb,
 * "More like this") ask for the same listing.
 */
export const landingForActivityDetail = cache(
  async (activity: {
    titleEn?: string | null;
    category?: { slug?: string | null } | null;
    subCategoryId?: string | null;
  }): Promise<SeoLanding | null> => {
    let subCategorySlug: string | null = null;
    if (activity.subCategoryId) {
      for (const [slug, id] of await fetchCategorySlugIds()) {
        if (id === activity.subCategoryId) {
          subCategorySlug = slug;
          break;
        }
      }
    }
    return landingForListing({ titleEn: activity.titleEn, category: activity.category, subCategorySlug });
  },
);
