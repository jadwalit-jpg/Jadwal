/**
 * 410 Gone for addresses Google keeps from the old Shopify store and for junk
 * paths, so they drop out of the index instead of lingering as 404s / soft
 * 404s (Search Console, Dec 2026 — about 60 URLs). Answered by middleware.ts.
 *
 * Gone (with or without an /ar or /en prefix):
 *   - Shopify pixel / analytics paths: starting /web-pixels, /wpm, /cdn/wpm
 *     (e.g. /web-pixels@…/custom/web-pixel-shopify-custom-pixel/…/products/…);
 *   - any feed ending in .atom (/collections/x.atom, /blogs/news/tagged/y.atom);
 *   - /collections and /blogs (the store's collection and blog pages; the live
 *     site has /blog, never /blogs);
 *   - single-segment base64 tokens with "=" padding (/EI34jhfCT4xYv8tLIteng==):
 *     no real address contains "=", so this cannot hit a page.
 * Never gone: anything a legacy-redirects.ts rule redirects (those 308 to a
 * real page; next.config runs them before middleware anyway, this keeps the
 * two lists from ever contradicting each other), and every real route.
 */
import { legacyRedirects } from '../../legacy-redirects';

/** path-to-regexp subset used by legacy-redirects.ts: literal segments, `:name`, `:name*`. */
function sourceToRegExp(source: string): RegExp {
  const re = '^' + source
    .replace(/[\\.]/g, '\\$&')
    .replace(/\/:(\w+)\*/g, '(?:/.*)?')
    .replace(/:(\w+)/g, '[^/]+') + '/?$';
  return new RegExp(re);
}

const LEGACY_SOURCES = legacyRedirects().map((r) => sourceToRegExp(r.source));

const SHOPIFY_PIXEL_PATHS = /^\/(?:web-pixels|wpm|cdn\/wpm)/i;
const ATOM_FEED = /\.atom\/?$/i;
const SHOPIFY_SECTIONS = /^\/(?:collections|blogs)(?:\/|$)/i;
const BASE64_TOKEN = /^\/[A-Za-z0-9+_-]{16,}={1,2}\/?$/;

export function isGonePath(pathname: string): boolean {
  if (LEGACY_SOURCES.some((re) => re.test(pathname))) return false;

  let path = pathname;
  try {
    path = decodeURIComponent(pathname);
  } catch {
    /* malformed escape: match on the raw path */
  }
  // One optional locale prefix (the old store and the old site both used them).
  const p = path.replace(/^\/(?:ar|en)(?=\/)/, '');

  return SHOPIFY_PIXEL_PATHS.test(p) || ATOM_FEED.test(p) || SHOPIFY_SECTIONS.test(p) || BASE64_TOKEN.test(p);
}

/** Small bilingual page for people who follow an old link (crawlers read the 410). */
export const GONE_HTML = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>Page no longer available – AL Jadwal</title>
</head>
<body>
<p>This page no longer exists. <a href="/explore">Browse activities in Qatar</a></p>
<p dir="rtl" lang="ar">هذه الصفحة لم تعد موجودة. <a href="/ar/explore">تصفّح الأنشطة في قطر</a></p>
</body>
</html>
`;
