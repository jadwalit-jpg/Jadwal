/**
 * 410 Gone for the old Shopify store's addresses and junk paths that Search
 * Console still lists (SEO audit, Dec 2026). The expensive failure is the
 * opposite one — a 410 on a page that exists delists it — so most of these
 * tests pin what must NOT be gone.
 */
import { GONE_HTML, isGonePath } from '@/lib/gone-paths';
import { SEO_LANDINGS } from '@/lib/seo-landings';
import { allGuideSlugs } from '@/lib/seo-guides';
import { legacyRedirects } from '../../legacy-redirects';

describe('isGonePath — gone', () => {
  it.each([
    // Shopify pixel / analytics sandboxes
    '/web-pixels@a1b2c3d4w5e6/custom/web-pixel-shopify-custom-pixel/sandbox/modern/products/al-reem-caravan',
    '/web-pixels@0e2c/sandbox/modern/',
    '/wpm@a1b2c3d4/custom/web-pixel-12345@1/sandbox/modern/collections/yacht-rentals',
    '/wpm@abc',
    '/cdn/wpm/s0123456789w3c.js-not-really',
    '/cdn/wpm@abc/sandbox',
    // .atom feeds
    '/collections/yacht-rentals.atom',
    '/blogs/news/tagged/desert-safari.atom',
    '/blogs/news.atom',
    '/anything/feed.atom',
    '/collections/all.ATOM',
    // store sections the new site never had
    '/collections/yacht-rentals',
    '/collections',
    '/collections/',
    '/blogs',
    '/blogs/news',
    '/blogs/news/tagged/boat-trip',
    // with the old locale prefixes
    '/ar/collections/yacht-rentals',
    '/ar/blogs/news.atom',
    '/en/collections/resorts',
    '/ar/web-pixels@abc/sandbox',
    // single-segment base64 tokens with "=" padding
    '/EI34jhfCT4xYv8tLIteng==',
    '/Zm9vYmFyYmF6cXV4cXV1eA=',
    '/EI34jhfCT4xYv8tLIteng%3D%3D',
  ])('%s', (p) => {
    expect(isGonePath(p)).toBe(true);
  });
});

describe('isGonePath — never a real page', () => {
  it.each([
    '/', '/ar', '/explore', '/ar/explore', '/offers', '/about', '/contact', '/terms', '/privacy', '/redsea',
    '/blog', '/ar/blog', '/blog/things-to-do-in-qatar', '/ar/blog/best-water-activities-in-doha',
    '/activity/overnight-desert-safari-qatar', '/ar/activity/versace-yacht', '/activity/al-reem-caravan',
    '/review/JDWL-ABC123', '/payment/callback', '/login', '/register', '/admin/dashboard', '/vendor/acme/dashboard',
    '/api/catalog/activities', '/sitemap.xml', '/robots.txt', '/health',
    // look-alikes that are NOT the Shopify sections
    '/blogs-and-more', '/collection', '/collections-qatar', '/wp-admin', '/cdn',
    // base64 WITHOUT padding is indistinguishable from a slug — left alone
    '/EI34jhfCT4xYv8tLIteng', '/short==',
  ])('%s', (p) => {
    expect(isGonePath(p)).toBe(false);
  });

  it('no landing page, launched or dormant, in either language', () => {
    for (const l of SEO_LANDINGS) {
      expect(isGonePath(`/${l.slug}`)).toBe(false);
      expect(isGonePath(`/ar/${l.slug}`)).toBe(false);
    }
  });

  it('no guide', () => {
    for (const slug of allGuideSlugs()) {
      expect(isGonePath(`/blog/${slug}`)).toBe(false);
      expect(isGonePath(`/ar/blog/${slug}`)).toBe(false);
    }
  });

  it('nothing that legacy-redirects.ts redirects (it 308s to a real page instead)', () => {
    const samples = legacyRedirects().map((r) =>
      r.source.replace(/\/:\w+\*/g, '/some/old/path').replace(/:\w+/g, 'x'),
    );
    expect(samples.length).toBeGreaterThan(10);
    for (const p of samples) expect([p, isGonePath(p)]).toEqual([p, false]);
  });
});

describe('GONE_HTML', () => {
  it('is noindex and sends people on to the catalogue in both languages', () => {
    expect(GONE_HTML).toContain('<meta name="robots" content="noindex">');
    expect(GONE_HTML).toContain('href="/explore"');
    expect(GONE_HTML).toContain('href="/ar/explore"');
    expect(GONE_HTML).not.toMatch(/<script|style=/); // nothing the CSP would have to allow
  });
});
