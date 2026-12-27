/**
 * Per-activity SEO layout. Two server-side jobs:
 *   1. generateMetadata → Open Graph + Twitter Card tags so WhatsApp /
 *      Telegram / iMessage / Slack / Twitter render a rich preview when an
 *      activity link is shared.
 *   2. The layout body → schema.org JSON-LD (Product + Offer +
 *      AggregateRating + BreadcrumbList) so Google can show price, star
 *      rating and breadcrumb rich results. Classic rich-result SEO.
 *
 * Both read the same public /catalog/activities/:slug endpoint (which 404s
 * non-ACTIVE listings / vendors, so neither previews nor schema can leak a
 * pending/rejected activity). Next.js request-memoises identical fetches, so
 * generateMetadata + the layout body share ONE network call per request.
 *
 * Security / robustness:
 *   - 3s AbortSignal timeout; any error falls back to brand metadata and
 *     simply omits JSON-LD (page still renders).
 *   - Description cut at the last full sentence (else word) within 155
 *     chars, no ellipsis, angle brackets stripped (lib/meta-description.ts).
 *   - Image URL normalised to an absolute allowlisted origin.
 *   - JSON-LD is emitted via the audited <JsonLd> component (server-built
 *     object, JSON.stringify'd, `<` escaped — never raw user HTML).
 */

import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { JsonLd } from '@/components/json-ld';
import { fetchActivityDetail } from '@/lib/activity-detail-fetch';
import { readLangServer } from '@/lib/lang-cookie.server';
import { localeAlternates, localePath } from '@/lib/locale-path';
import { metaDescription } from '@/lib/meta-description';
import { absoluteImageUrl } from '@/lib/social-image';
import { landingForActivityDetail } from '@/lib/activity-landing.server';
import { landingCopy } from '@/lib/seo-landings';
import {
  buildBreadcrumbJsonLd,
  buildProductJsonLd,
  categoryCrumb,
  type PublicActivity,
} from '@/lib/activity-structured-data';

/** Site origin for absolute schema URLs (canonical/breadcrumb items). */
function siteOrigin(): string {
  try {
    return new URL(process.env.NEXT_PUBLIC_SITE_URL ?? 'https://jadwal.qa').origin;
  } catch {
    return 'https://jadwal.qa';
  }
}

/**
 * Customer comments are shown on this page as plain text. iPhone Safari turns
 * any number that looks like a phone number into a tap-to-call link unless the
 * page says not to, which would make a number typed in a comment clickable.
 * Real links (WhatsApp, tel:) are not affected.
 */
const NO_PHONE_LINKS: NonNullable<Metadata['formatDetection']> = { telephone: false };

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>;
}): Promise<Metadata> {
  const { slug } = await params;
  const lang = await readLangServer();

  const fallback: Metadata = {
    title: 'AL Jadwal',
    formatDetection: NO_PHONE_LINKS,
    description:
      lang === 'ar'
        ? 'اكتشف واحجز أفضل الأنشطة والتجارب في الخليج'
        : 'Discover and book the best activities and experiences in the Gulf',
  };

  const result = await fetchActivityDetail(slug);
  // Genuine 404 → real notFound() (called in generateMetadata, BEFORE the page
  // streams, so the 404 status sticks where Next allows it; the root
  // not-found.tsx is noindex so even a soft-404 on this dynamic route can't be
  // indexed). A transient API blip falls back to brand metadata — never 404 a
  // valid activity.
  if (result.status === 'notfound') notFound();
  if (result.status === 'error') return fallback;
  const activity = result.activity as unknown as PublicActivity;

  const title =
    (lang === 'ar' ? activity.titleAr : activity.titleEn) || activity.titleEn || 'AL Jadwal';
  const description = metaDescription(
    lang === 'ar' ? activity.descriptionAr : activity.descriptionEn,
  );
  const image = absoluteImageUrl(activity.coverImage);

  const og: NonNullable<Metadata['openGraph']> = {
    title,
    description: description || undefined,
    type: 'website',
    siteName: 'AL Jadwal',
    locale: lang === 'ar' ? 'ar_QA' : 'en_US',
  };
  if (image) og.images = [{ url: image, width: 1200, height: 630, alt: title }];

  const twitter: NonNullable<Metadata['twitter']> = {
    card: image ? 'summary_large_image' : 'summary',
    title,
    description: description || undefined,
  };
  if (image) twitter.images = [image];

  return {
    title,
    description: description || undefined,
    alternates: localeAlternates(`/activity/${slug}`, lang),
    formatDetection: NO_PHONE_LINKS,
    openGraph: og,
    twitter,
  };
}

export default async function ActivityLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const lang = await readLangServer();
  const result = await fetchActivityDetail(slug);

  // Genuine 404 → real notFound() (the slug doesn't resolve to an ACTIVE
  // listing). A transient API blip → render the page without schema (graceful).
  if (result.status === 'notfound') notFound();
  if (result.status === 'error') return <>{children}</>;
  const activity = result.activity as unknown as PublicActivity;

  const origin = siteOrigin();
  const activityUrl = `${origin}/activity/${slug}`;
  const title =
    (lang === 'ar' ? activity.titleAr : activity.titleEn) || activity.titleEn || 'AL Jadwal';
  const description = metaDescription(
    lang === 'ar' ? activity.descriptionAr : activity.descriptionEn,
  );
  const image = absoluteImageUrl(activity.coverImage);

  // ── Product (+ Offer + AggregateRating) ──
  const product = buildProductJsonLd(activity, { lang, url: activityUrl, title, description, image });

  // ── BreadcrumbList: Home → [landing page | category] → Activity ──
  // The listing's landing page (its H1 + URL, /ar/... in Arabic) when one
  // matches; otherwise the category crumb as before. Every crumb points at the
  // page in the current language.
  const at = (path: string) => `${origin}${localePath(path, lang)}`;
  const landing = await landingForActivityDetail(activity);
  const middle = landing
    ? { name: landingCopy(landing, lang).h1, item: at(`/${landing.slug}`) }
    : categoryCrumb(activity, lang, origin);
  const breadcrumb = buildBreadcrumbJsonLd([
    { name: lang === 'ar' ? 'الرئيسية' : 'Home', item: lang === 'ar' ? `${origin}/ar` : origin },
    ...(middle ? [middle] : []),
    { name: title, item: at(`/activity/${slug}`) },
  ]);

  return (
    <>
      <JsonLd data={product} />
      <JsonLd data={breadcrumb} />
      {children}
    </>
  );
}
