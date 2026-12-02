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
 *   - Description truncated to 160 chars and stripped of angle brackets.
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
import { landingForActivityDetail } from '@/lib/activity-landing.server';
import { landingCopy } from '@/lib/seo-landings';
import {
  buildBreadcrumbJsonLd,
  buildProductJsonLd,
  categoryCrumb,
  type PublicActivity,
} from '@/lib/activity-structured-data';

const DESCRIPTION_MAX = 160;

/** Strip stray HTML brackets and clamp to a social-card-friendly length. */
function safeDescription(raw: string | null | undefined): string {
  if (!raw) return '';
  const stripped = raw.replace(/[<>]/g, '').replace(/\s+/g, ' ').trim();
  return stripped.length > DESCRIPTION_MAX
    ? stripped.slice(0, DESCRIPTION_MAX - 1) + '…'
    : stripped;
}

// Trusted origins for OG + schema images. Mirrors next.config `images.remotePatterns`
// (the CDN + S3 upload buckets) PLUS any configured origins. This is the fix for a
// prod bug where the image was silently dropped: cover images are served from
// https://cdn.jadwal.qa/… but the old allowlist was derived solely from
// NEXT_PUBLIC_API_URL, which is the RELATIVE "/api" in prod (no origin) — so every
// image failed the check. Defense-in-depth is preserved: an off-domain / untrusted
// coverImage is still rejected from share previews + structured data.
const TRUSTED_IMAGE_HOSTS = [
  'cdn.jadwal.qa',
  'jadwal-assets.s3.amazonaws.com',
  'jadwal-assets.s3.eu-central-1.amazonaws.com', // active region — matches the CSP allowlist in middleware.ts
  'jadwal-assets.s3.me-south-1.amazonaws.com',   // legacy — matches next.config images.remotePatterns
] as const;

function trustedImageOrigins(): Set<string> {
  const allowed = new Set<string>();
  for (const host of TRUSTED_IMAGE_HOSTS) allowed.add(`https://${host}`);
  for (const base of [
    process.env.NEXT_PUBLIC_CDN_URL,
    process.env.NEXT_PUBLIC_SITE_URL,
    process.env.NEXT_PUBLIC_API_URL,
    process.env.INTERNAL_API_URL,
  ]) {
    if (!base) continue;
    try {
      allowed.add(new URL(base).origin);
    } catch {
      /* relative ("/api") or invalid → contributes no origin; skip */
    }
  }
  return allowed;
}

/**
 * Build an absolute, ALLOWLISTED URL for the cover image, dropping it entirely
 * if it points to an untrusted origin (defense-in-depth on share previews +
 * schema images). Prod cover images are absolute `https://cdn.jadwal.qa/…` URLs;
 * dev may serve a relative `/uploads/…` path from the API origin.
 */
function absoluteImageUrl(coverImage: string | null | undefined): string | null {
  if (!coverImage) return null;
  const allowed = trustedImageOrigins();
  if (allowed.size === 0) return null;

  let absolute: string;
  if (/^https?:\/\//i.test(coverImage)) {
    absolute = coverImage;
  } else {
    // Relative path (dev /uploads) → resolve against the API origin if it has one.
    let apiOrigin: string | null = null;
    try {
      apiOrigin = process.env.NEXT_PUBLIC_API_URL ? new URL(process.env.NEXT_PUBLIC_API_URL).origin : null;
    } catch {
      apiOrigin = null;
    }
    if (!apiOrigin) return null;
    absolute = coverImage.startsWith('/') ? `${apiOrigin}${coverImage}` : `${apiOrigin}/${coverImage}`;
  }

  let parsed: URL;
  try {
    parsed = new URL(absolute);
  } catch {
    return null;
  }
  return allowed.has(parsed.origin) ? parsed.toString() : null;
}

/** Site origin for absolute schema URLs (canonical/breadcrumb items). */
function siteOrigin(): string {
  try {
    return new URL(process.env.NEXT_PUBLIC_SITE_URL ?? 'https://jadwal.qa').origin;
  } catch {
    return 'https://jadwal.qa';
  }
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>;
}): Promise<Metadata> {
  const { slug } = await params;
  const lang = await readLangServer();

  const fallback: Metadata = {
    title: 'AL Jadwal',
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
  const description = safeDescription(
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
  const description = safeDescription(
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
