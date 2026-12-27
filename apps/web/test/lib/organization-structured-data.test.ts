import { organizationJsonLd } from '@/lib/organization-structured-data';

describe('organizationJsonLd', () => {
  const org = organizationJsonLd(new URL('https://jadwal.qa'));

  it('stays an Organization with the same name, url and logo', () => {
    expect(org).toEqual(expect.objectContaining({
      '@context': 'https://schema.org',
      '@type': 'Organization',
      name: 'AL Jadwal',
      url: 'https://jadwal.qa/',
      logo: 'https://jadwal.qa/android-chrome-512x512.png',
    }));
  });

  it('sameAs: Instagram (kept), Facebook and the Google Maps profile', () => {
    expect(org.sameAs).toEqual([
      'https://www.instagram.com/jadwal.qtr/',
      'https://www.facebook.com/Jadwal.qtr/',
      'https://maps.google.com/?cid=9999659641634616537',
    ]);
  });

  it('contactPoint: customer service phone in English and Arabic', () => {
    expect(org.contactPoint).toEqual({
      '@type': 'ContactPoint',
      telephone: '+974 7749 9399',
      contactType: 'customer service',
      availableLanguage: ['English', 'Arabic'],
    });
  });
});
