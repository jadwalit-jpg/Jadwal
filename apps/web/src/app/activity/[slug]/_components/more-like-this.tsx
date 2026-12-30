/**
 * "More like this" — server-rendered at the bottom of the activity page: up to
 * four other listings from the same landing page (the same query the landing
 * page runs) and a "See all" link to it. Rendered nothing when the listing has
 * no landing page or the landing has no other listings. Bilingual inline, like
 * the landing pages.
 */
import Link from 'next/link';
import { ArrowRight } from 'lucide-react';
import { ActivityCard } from '@/components/ui';
import { fetchActivitiesForLanding } from '@/lib/seo-fetch';
import { toCard } from '@/lib/seo-guide-picks';
import { landingCopy, type LandingLang, type SeoLanding } from '@/lib/seo-landings';
import { localePath } from '@/lib/locale-path';

export const MORE_LIKE_THIS_LIMIT = 4;

export default async function MoreLikeThis({
  landing,
  currentId,
  lang,
}: {
  landing: SeoLanding;
  currentId: string;
  lang: LandingLang;
}) {
  // One extra in case the current listing is among them.
  const { data } = await fetchActivitiesForLanding(landing.filter, MORE_LIKE_THIS_LIMIT + 1);
  const others = data.filter((a) => a.id !== currentId).slice(0, MORE_LIKE_THIS_LIMIT);
  if (others.length === 0) return null;

  const isAr = lang === 'ar';
  const seeAll = isAr ? 'عرض الكل' : 'See all';
  const h1 = landingCopy(landing, lang).h1;

  return (
    <section
      aria-labelledby="more-like-this-heading"
      data-testid="more-like-this"
      className="max-w-7xl mx-auto px-4 sm:px-6 pb-16 md:pb-20"
    >
      {/* On a phone "See all" is a 44px target, centred on the heading. */}
      <div className="flex items-end max-sm:items-center justify-between gap-4 mb-5">
        <h2
          id="more-like-this-heading"
          className="min-w-0 font-display text-[20px] md:text-[24px] font-semibold tracking-[-0.4px] text-jadwal-text m-0"
        >
          {isAr ? 'تجارب مشابهة' : 'More like this'}
        </h2>
        <Link
          href={localePath(`/${landing.slug}`, lang)}
          aria-label={`${seeAll} – ${h1}`}
          className="inline-flex max-sm:min-h-11 items-center gap-1.5 text-sm font-semibold text-jadwal-accent hover:underline shrink-0"
        >
          {seeAll}
          <ArrowRight className="h-4 w-4 rtl:-scale-x-100" aria-hidden="true" />
        </Link>
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 md:gap-5">
        {others.map((a) => (
          <ActivityCard key={a.id} activity={toCard(a)} size="fill" />
        ))}
      </div>
    </section>
  );
}
