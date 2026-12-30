/**
 * Keyword SEO landing pages (data-driven — one server-rendered route renders the
 * whole `lib/seo-landings.ts` registry). Examples: /desert-safari-qatar,
 * /yacht-rental-qatar, /caravan-rental-qatar.
 *
 * Server Component → the H1, intro copy and the matching-activity grid are all in
 * the SSR HTML (crawlers read real content immediately). `generateStaticParams` +
 * `dynamicParams = false` mean ONLY configured slugs render (SSG) and every other
 * unknown single-segment path 404s; static routes (/about, /explore, …) still take
 * priority, so there is no shadowing. Dormant (unlaunched) pages render but are
 * `noindex` and excluded from the sitemap.
 */

import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import Link from 'next/link';
import { readLangServer } from '@/lib/lang-cookie.server';
import { localePath, localeAlternates } from '@/lib/locale-path';
import { ArrowRight } from 'lucide-react';
import Navbar from '@/components/navbar';
import Footer from '@/components/footer';
import { ActivityCard, type ActivityCardActivity } from '@/components/ui';
import { JsonLd } from '@/components/json-ld';
import { fetchActivitiesForLanding, type PublicActivityCard } from '@/lib/seo-fetch';
import { whatsappHref } from '@/lib/whatsapp';
import { getLanding, landingCopy, type LandingLang } from '@/lib/seo-landings';
import { defaultSocialImage, listingSocialImage, socialImageMetadata } from '@/lib/social-image';
import { LandingDetailsBlock } from './_components/landing-details';

// Fully dynamic: the page reads the `jadwal_lang` cookie to render EN/AR
// server-side, so it MUST render per request. We deliberately do NOT use
// generateStaticParams + dynamicParams=false — that prerenders each slug ONCE at
// build (empty cookie → English) and serves that frozen EN HTML to every visitor
// incl. Arabic users (and lets Cloudflare edge-cache one language). The slug
// allow-list is enforced at runtime via notFound() instead. The activity fetch
// keeps its own `next: { revalidate: 3600 }`, so the data is still cached hourly.
export const dynamic = 'force-dynamic';

// Every matching listing, not just the newest 12 (the water and boat pages had
// more than 12). The catalog API returns 20 per request, so
// fetchActivitiesForLanding pages through it.
const GRID_LIMIT = 60;

/**
 * How many leading cards get their image preloaded as the LCP candidate.
 *
 * ONE — and the count is deliberately viewport-blind, because a preload is an
 * SSR decision: the `<link rel=preload>` is emitted before any viewport is
 * known, so it fires on every device. `imagesizes` lets the browser pick the
 * right SRC, but not whether to fetch at all. The grid is responsive
 * (1 col → 2 at sm → 3 at lg), so "cards above the fold" is 1, 2 or 3 depending
 * on the device — one static number has to serve all three.
 *
 * Mobile wins that tie (locked mobile-first rule, and it is where bandwidth is
 * scarcest and the Lighthouse score is worst). Measured at 412x823, one column,
 * 200px-tall card images:
 *
 *   /yacht-rental-qatar   card 0 → top 364, 100% visible | card 1 → top 779,  22% (45px)
 *   /desert-safari-qatar  card 0 → top 400, 100% visible | card 1 → top 815,   4% (8px)
 *
 * Card 1 is a sliver on both, and card 2 (1,193px / 1,229px) is off screen
 * entirely. Preloading card 1 would spend bandwidth racing the image that IS
 * the LCP element — card 0 — for a strip most visitors scroll past before it
 * paints. On desktop cards 1-2 stay lazy, which is the cheap side of the
 * trade: they are one row down at a viewport that is not bandwidth-bound.
 *
 * Copy length shifts card 0 by ~36px between slugs; it stays fully visible in
 * both, so the count is stable across the launched registry.
 */
const LCP_CANDIDATE_CARDS = 1;

/**
 * Ad landing pages only (`adLanding` in the registry): cards after the LCP
 * candidate up to this index load EAGERLY (no preload hint). Paid visitors
 * scroll fast; at ~640px wide the 2-column grid puts cards 3-4 just below the
 * fold, and as lazy images they were met by the placeholder for several
 * seconds — which read as a broken "black box" with the old placeholder.
 */
const EAGER_CARDS_AD_LANDING = 4;

function siteOrigin(): string {
  try {
    return new URL(process.env.NEXT_PUBLIC_SITE_URL ?? 'https://jadwal.qa').origin;
  } catch {
    return 'https://jadwal.qa';
  }
}

async function readLang(): Promise<LandingLang> {
  // URL-driven on /ar (x-lang header), cookie fallback otherwise — same source
  // of truth as every other public page so /ar/<slug> renders Arabic copy.
  return readLangServer();
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ landingSlug: string }>;
}): Promise<Metadata> {
  const { landingSlug } = await params;
  const landing = getLanding(landingSlug);
  // Unknown slug → hard 404. Called in generateMetadata (runs BEFORE the page
  // streams) so the 404 status sticks; calling notFound() only in the streamed
  // page body yields a soft-404 (200 + not-found UI).
  if (!landing) notFound();
  const lang = await readLang();
  const copy = landingCopy(landing, lang);
  // Preview image: the first listing in the page's grid (same query as the page
  // body, so Next serves it from the same fetch). No listing → the default photo.
  const { data } = await fetchActivitiesForLanding(landing.filter, GRID_LIMIT);
  const first = data[0];
  const image =
    (first && listingSocialImage(first.coverImage, (lang === 'ar' ? first.titleAr : first.titleEn) || first.titleEn)) ||
    defaultSocialImage(lang);
  const images = socialImageMetadata(image);
  return {
    title: copy.metaTitle,
    description: copy.metaDescription,
    // Index + sitemap only the launched (real-inventory) pages; dormant ones are noindex.
    robots: { index: landing.launched, follow: true },
    alternates: localeAlternates(`/${landing.slug}`, lang),
    openGraph: {
      title: copy.metaTitle,
      description: copy.metaDescription,
      url: localePath(`/${landing.slug}`, lang),
      type: 'website',
      siteName: 'AL Jadwal',
      locale: lang === 'ar' ? 'ar_QA' : 'en_US',
      alternateLocale: lang === 'ar' ? ['en_US'] : ['ar_QA'],
      images: images.openGraph,
    },
    twitter: { card: 'summary_large_image', title: copy.metaTitle, description: copy.metaDescription, images: images.twitter },
  };
}

/** Map a fetched catalog activity to the ActivityCard shape (coerce price to number). */
function toCard(a: PublicActivityCard): ActivityCardActivity {
  return {
    id: a.id,
    slug: a.slug,
    titleEn: a.titleEn,
    titleAr: a.titleAr,
    pricePerPerson: Number.isFinite(Number(a.pricePerPerson)) ? Number(a.pricePerPerson) : 0,
    country: a.country?.currencyCode ? { currencyCode: a.country.currencyCode } : null,
    city: a.city ?? null,
    vendor: a.vendor ?? null,
    coverImage: a.coverImage,
    avgRating: a.avgRating ?? null,
    reviewCount: a.reviewCount ?? 0,
    bookingType: a.bookingType,
    // Already in the list response; passed through so ad-landing cards can
    // show the duration and per-person / per-group pricing.
    durationValue: a.durationValue ?? null,
    pricingModel: a.pricingModel ?? undefined,
    checkInTime: a.checkInTime ?? null,
    checkOutTime: a.checkOutTime ?? null,
  };
}

/** WhatsApp enquiry for one listing, in the page language (same wa.me format as the floating button). */
function listingWhatsappHref(a: PublicActivityCard, isAr: boolean, origin: string): string {
  const url = `${origin}${localePath(`/activity/${a.slug}`, isAr ? 'ar' : 'en')}`;
  return whatsappHref(
    isAr
      ? `مرحباً الجدول، أرغب بالاستفسار عن: ${a.titleAr || a.titleEn}. أرجو إرسال التفاصيل. ${url}`
      : `Hi AL Jadwal, I'm interested in: ${a.titleEn}. Please send me details. ${url}`,
  );
}

export default async function LandingPage({
  params,
}: {
  params: Promise<{ landingSlug: string }>;
}) {
  const { landingSlug } = await params;
  const landing = getLanding(landingSlug);
  if (!landing) notFound(); // unknown slug → 404 (replaces the old dynamicParams=false gate)
  const lang = await readLang();
  const isAr = lang === 'ar';
  const copy = landingCopy(landing, lang);

  const { data } = await fetchActivitiesForLanding(landing.filter, GRID_LIMIT);
  const cards = data.map(toCard);
  const ad = landing.adLanding === true;
  const faq = landing.faq?.[lang] ?? [];
  // Optional extra page text for this language (paragraph, table, lines, links).
  const details = landing.details?.[lang];
  // Structured data only once every […] placeholder has been replaced, so a
  // pending fact can never surface in Google's FAQ rich result.
  const faqReady = faq.length > 0 && faq.every((f) => !/\[[^\]]*\]/.test(f.a));

  const related = landing.related
    .map(getLanding)
    .filter((l): l is NonNullable<typeof l> => !!l && l.launched && l.slug !== landing.slug);

  const origin = siteOrigin();
  const breadcrumb = {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: [
      { '@type': 'ListItem', position: 1, name: 'Home', item: `${origin}/` },
      { '@type': 'ListItem', position: 2, name: copy.h1, item: `${origin}/${landing.slug}` },
    ],
  };

  const faqJsonLd = {
    '@context': 'https://schema.org',
    '@type': 'FAQPage',
    mainEntity: faq.map((f) => ({
      '@type': 'Question',
      name: f.q,
      acceptedAnswer: { '@type': 'Answer', text: f.a },
    })),
  };

  return (
    <>
      {landing.launched && <JsonLd data={breadcrumb} />}
      {landing.launched && faqReady && <JsonLd data={faqJsonLd} />}
      <Navbar variant="solid" />
      <main className="min-h-[60vh] bg-jadwal-bg">
        {/* Hero */}
        <section className="bg-jadwal-surface border-b border-jadwal-border-subtle">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 pt-24 pb-12 md:pt-28 md:pb-16">
            <h1 className="text-3xl md:text-4xl font-bold text-jadwal-text tracking-tight text-start">
              {copy.h1}
            </h1>
            <p className="mt-3 max-w-3xl text-jadwal-text-muted leading-relaxed text-start">
              {copy.intro}
            </p>
          </div>
        </section>

        {/* Activity grid */}
        <section className="max-w-7xl mx-auto px-4 sm:px-6 py-10 md:py-14">
          {cards.length > 0 ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 md:gap-5">
              {cards.map((c, i) => (
                <ActivityCard
                  key={c.id}
                  activity={c}
                  size="fill"
                  // Card 0's image is the LCP element here (75,600 px², bigger
                  // than the h1) and it shipped lazy with no preload, so every
                  // one of Lighthouse's LCP-discovery checks failed. See
                  // LCP_CANDIDATE_CARDS above for why the count is exactly 1.
                  preload={i < LCP_CANDIDATE_CARDS}
                  {...(ad
                    ? {
                        eager: i < EAGER_CARDS_AD_LANDING,
                        stayWindow: true,
                        // PER_UNIT is one flat price for the whole booking (the
                        // site showed it as "/ unit"); PER_PERSON is × guests.
                        priceUnit: c.pricingModel === 'PER_UNIT' ? ('group' as const) : ('person' as const),
                        whatsappHref: listingWhatsappHref(data[i], isAr, origin),
                      }
                    : {})}
                />
              ))}
            </div>
          ) : (
            <div className="rounded-2xl border border-jadwal-border-subtle bg-jadwal-surface p-8 text-center">
              <p className="text-jadwal-text-muted">
                {isAr
                  ? 'لا توجد نتائج متاحة حالياً. تصفّح جميع الأنشطة المتاحة في قطر.'
                  : 'No listings available right now. Browse all activities available in Qatar.'}
              </p>
              <Link
                href={localePath('/explore', lang)}
                className="mt-4 inline-flex items-center gap-2 rounded-xl bg-jadwal-accent px-5 py-2.5 text-sm font-semibold text-white"
              >
                {isAr ? 'تصفّح الكل' : 'Browse all activities'}
                <ArrowRight className="h-4 w-4 rtl:-scale-x-100" aria-hidden="true" />
              </Link>
            </div>
          )}
        </section>

        {/* Extra page text, under the cards and above the FAQ. Only pages that
            define `details` for this language render it. */}
        {details && <LandingDetailsBlock details={details} lang={lang} />}

        {/* FAQ (ad landing pages). Native <details> — no JS, readable by
            crawlers, keyboard accessible. Omitted for a language without copy. */}
        {faq.length > 0 && (
          <section className="max-w-7xl mx-auto px-4 sm:px-6 pb-14">
            <div className="max-w-3xl">
            <h2 className="text-lg font-bold text-jadwal-text mb-4 text-start">
              {isAr ? 'الأسئلة الشائعة' : 'Frequently asked questions'}
            </h2>
            <div className="divide-y divide-jadwal-border-subtle rounded-2xl border border-jadwal-border-subtle bg-jadwal-surface">
              {faq.map((f) => (
                <details key={f.q} className="group px-5 py-4">
                  <summary className="flex cursor-pointer list-none items-center justify-between gap-4 font-semibold text-jadwal-text text-start [&::-webkit-details-marker]:hidden">
                    {f.q}
                    <span aria-hidden="true" className="text-jadwal-text-muted transition-transform group-open:rotate-45 text-xl leading-none">+</span>
                  </summary>
                  <p className="mt-3 text-jadwal-text-muted leading-relaxed text-start">{f.a}</p>
                </details>
              ))}
            </div>
            </div>
          </section>
        )}

        {/* Internal links to related landing pages (launched only) */}
        {related.length > 0 && (
          <section className="max-w-7xl mx-auto px-4 sm:px-6 pb-14">
            <h2 className="text-lg font-bold text-jadwal-text mb-4 text-start">
              {isAr ? 'استكشف المزيد' : 'Explore more'}
            </h2>
            <div className="flex flex-wrap gap-3">
              {related.map((r) => (
                <Link
                  key={r.slug}
                  href={localePath(`/${r.slug}`, lang)}
                  className="inline-flex items-center gap-2 rounded-full border border-jadwal-border-subtle bg-jadwal-surface px-4 py-2 text-sm font-medium text-jadwal-text hover:border-jadwal-accent transition-colors"
                >
                  {landingCopy(r, lang).h1}
                  <ArrowRight className="h-3.5 w-3.5 rtl:-scale-x-100 opacity-60" aria-hidden="true" />
                </Link>
              ))}
            </div>
          </section>
        )}
      </main>
      <Footer />
    </>
  );
}
