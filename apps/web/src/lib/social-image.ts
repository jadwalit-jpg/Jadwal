/**
 * Social preview images (Open Graph + Twitter) for public pages.
 *
 *   - DEFAULT_SOCIAL_IMAGE: a real activity photo — the Overnight Desert Camp
 *     at Sealine at sunset (that listing's cover, cropped to 1200x630 and kept
 *     in the repo so a change to the listing can never break the site-wide
 *     preview). Used by the home page, /explore, /blog, /offers, /about and the
 *     root layout default. It replaces the login background.
 *   - listingSocialImage(): a listing's own cover (landing pages: the first
 *     listing in the grid; blog posts: the first activity the post links to).
 *     Covers keep their uploaded aspect ratio, so no width/height is claimed.
 */

export const DEFAULT_SOCIAL_IMAGE = {
  url: '/images/og-default.jpg',
  width: 1200,
  height: 630,
  alt: {
    en: 'Overnight desert camp at Sealine, Qatar, at sunset',
    ar: 'مخيم صحراوي ليلي في سيلين بقطر عند الغروب',
  },
} as const;

export type SocialLang = 'en' | 'ar';

export interface SocialImage {
  url: string;
  alt: string;
  width?: number;
  height?: number;
}

export function defaultSocialImage(lang: SocialLang): SocialImage {
  const { url, width, height, alt } = DEFAULT_SOCIAL_IMAGE;
  return { url, width, height, alt: alt[lang] };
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
export function absoluteImageUrl(coverImage: string | null | undefined): string | null {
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

/** A listing cover as a social image (allowlisted origin only), or null. */
export function listingSocialImage(coverImage: string | null | undefined, alt: string): SocialImage | null {
  const url = absoluteImageUrl(coverImage);
  return url ? { url, alt } : null;
}

/** `openGraph.images` + `twitter.images` for one image. */
export function socialImageMetadata(image: SocialImage): {
  openGraph: SocialImage[];
  twitter: string[];
} {
  return { openGraph: [image], twitter: [image.url] };
}
