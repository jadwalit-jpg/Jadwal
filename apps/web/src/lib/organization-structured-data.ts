/**
 * Site-wide Organization JSON-LD (root layout): powers the brand entity /
 * Knowledge Panel. The type stays Organization: TravelAgency is a
 * LocalBusiness subtype, which Google validates as a local business and
 * expects a postal address for.
 */

export const ORGANIZATION_SAME_AS = [
  'https://www.instagram.com/jadwal.qtr/',
  'https://www.facebook.com/Jadwal.qtr/',
  // Google Business Profile (Maps).
  'https://maps.google.com/?cid=9999659641634616537',
] as const;

export function organizationJsonLd(siteUrl: URL): Record<string, unknown> {
  return {
    '@context': 'https://schema.org',
    '@type': 'Organization',
    name: 'AL Jadwal',
    url: siteUrl.toString(),
    logo: new URL('/android-chrome-512x512.png', siteUrl).toString(),
    sameAs: [...ORGANIZATION_SAME_AS],
    contactPoint: {
      '@type': 'ContactPoint',
      telephone: '+974 7749 9399',
      contactType: 'customer service',
      availableLanguage: ['English', 'Arabic'],
    },
  };
}
