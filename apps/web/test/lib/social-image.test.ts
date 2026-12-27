/**
 * Social preview images (SEO audit, Dec 2026): pages used the login
 * background as og:image. Now: a real 1200x630 activity photo by default, the
 * first listing's cover on landing pages, and the first linked activity's
 * cover on blog posts.
 */
import * as fs from 'fs';
import * as path from 'path';

jest.mock('server-only', () => ({}), { virtual: true });
const fetchActivitiesForLanding = jest.fn();
jest.mock('@/lib/seo-fetch', () => ({
  fetchActivitiesForLanding: (...args: unknown[]) => fetchActivitiesForLanding(...args),
}));
let mockLang: 'en' | 'ar' = 'en';
jest.mock('@/lib/lang-cookie.server', () => ({ readLangServer: async () => mockLang }));
jest.mock('@/components/navbar', () => ({ __esModule: true, default: () => null }));
jest.mock('@/components/footer', () => ({ __esModule: true, default: () => null }));
jest.mock('@/components/ui', () => ({ ActivityCard: () => null }));

import {
  DEFAULT_SOCIAL_IMAGE,
  defaultSocialImage,
  listingSocialImage,
  socialImageMetadata,
} from '@/lib/social-image';
import { generateMetadata as landingMetadata } from '../../src/app/[landingSlug]/page';
import { generateMetadata as guideMetadata } from '../../src/app/blog/[slug]/page';

const PUBLIC = path.join(__dirname, '..', '..', 'public');
const COVER = 'https://cdn.jadwal.qa/activities/1784204401138-c70616cc.webp';

/** Width x height from a baseline or progressive JPEG's SOF marker. */
function jpegSize(buf: Buffer): { width: number; height: number } {
  let i = 2;
  while (i < buf.length) {
    const marker = buf[i + 1];
    const len = buf.readUInt16BE(i + 2);
    if (marker >= 0xc0 && marker <= 0xc3) return { height: buf.readUInt16BE(i + 5), width: buf.readUInt16BE(i + 7) };
    i += 2 + len;
  }
  throw new Error('no SOF marker');
}

const card = (n: number, cover: string | null) => ({
  id: `id-${n}`, slug: `listing-${n}`, titleEn: `Listing ${n}`, titleAr: `قائمة ${n}`,
  pricePerPerson: '100', coverImage: cover, bookingType: 'DAILY',
});

beforeEach(() => {
  mockLang = 'en';
  fetchActivitiesForLanding.mockReset().mockResolvedValue({ data: [], total: 0 });
});

describe('DEFAULT_SOCIAL_IMAGE', () => {
  it('is a real 1200x630 JPEG in /public, small enough for WhatsApp previews', () => {
    expect(DEFAULT_SOCIAL_IMAGE.url).toBe('/images/og-default.jpg');
    const buf = fs.readFileSync(path.join(PUBLIC, DEFAULT_SOCIAL_IMAGE.url));
    expect(buf.subarray(0, 2).toString('hex')).toBe('ffd8');
    expect(jpegSize(buf)).toEqual({ width: DEFAULT_SOCIAL_IMAGE.width, height: DEFAULT_SOCIAL_IMAGE.height });
    expect([DEFAULT_SOCIAL_IMAGE.width, DEFAULT_SOCIAL_IMAGE.height]).toEqual([1200, 630]);
    expect(buf.length).toBeLessThan(300 * 1024);
  });

  it('is not the login background, and has alt text in both languages', () => {
    expect(DEFAULT_SOCIAL_IMAGE.url).not.toContain('login-bg');
    expect(defaultSocialImage('en').alt).toMatch(/desert camp/i);
    expect(defaultSocialImage('ar').alt).toMatch(/[؀-ۿ]/);
  });
});

describe('listingSocialImage', () => {
  it('uses an allowlisted cover as is, with no invented width/height', () => {
    expect(listingSocialImage(COVER, 'Overnight Desert Camp')).toEqual({ url: COVER, alt: 'Overnight Desert Camp' });
  });

  it('drops a missing or off-domain cover', () => {
    expect(listingSocialImage(null, 'x')).toBeNull();
    expect(listingSocialImage('https://evil.example/x.webp', 'x')).toBeNull();
  });

  it('socialImageMetadata gives Open Graph and Twitter the same image', () => {
    expect(socialImageMetadata({ url: COVER, alt: 'a' })).toEqual({ openGraph: [{ url: COVER, alt: 'a' }], twitter: [COVER] });
  });
});

describe('no page still shares the login background', () => {
  it('no page or layout metadata references login-bg', () => {
    const hits: string[] = [];
    const walk = (dir: string) => {
      for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        const p = path.join(dir, e.name);
        if (e.isDirectory()) walk(p);
        else if (/\.(tsx?)$/.test(e.name)) {
          fs.readFileSync(p, 'utf8').split('\n').forEach((line, i) => {
            if (line.includes('login-bg') && !line.includes('backgroundImage') && !line.trim().startsWith('//')) hits.push(`${p}:${i + 1}`);
          });
        }
      }
    };
    walk(path.join(__dirname, '..', '..', 'src', 'app'));
    expect(hits).toEqual([]);
  });
});

describe('landing pages: the first listing in the grid', () => {
  const params = (landingSlug: string) => ({ params: Promise.resolve({ landingSlug }) });

  it('uses the first listing\'s cover and title, from the page\'s own query', async () => {
    fetchActivitiesForLanding.mockResolvedValue({ data: [card(1, COVER), card(2, 'https://cdn.jadwal.qa/b.webp')], total: 2 });
    const meta = await landingMetadata(params('desert-safari-qatar'));
    expect(fetchActivitiesForLanding).toHaveBeenCalledWith({ subCategories: ['desert-camp', 'camping'] }, 60);
    expect(meta.openGraph?.images).toEqual([{ url: COVER, alt: 'Listing 1' }]);
    expect(meta.twitter?.images).toEqual([COVER]);
  });

  it('Arabic alt text', async () => {
    mockLang = 'ar';
    fetchActivitiesForLanding.mockResolvedValue({ data: [card(1, COVER)], total: 1 });
    const meta = await landingMetadata(params('yacht-rental-qatar'));
    expect(meta.openGraph?.images).toEqual([{ url: COVER, alt: 'قائمة 1' }]);
  });

  it('no listing (or no usable cover) → the default photo', async () => {
    expect((await landingMetadata(params('caravan-rental-qatar'))).openGraph?.images).toEqual([defaultSocialImage('en')]);
    fetchActivitiesForLanding.mockResolvedValue({ data: [card(1, null)], total: 1 });
    expect((await landingMetadata(params('caravan-rental-qatar'))).twitter?.images).toEqual([DEFAULT_SOCIAL_IMAGE.url]);
  });
});

describe('blog posts: the first activity the post links to', () => {
  const params = (slug: string) => ({ params: Promise.resolve({ slug }) });

  it('uses the first pick card\'s cover', async () => {
    fetchActivitiesForLanding.mockResolvedValue({ data: [card(7, COVER)], total: 1 });
    const meta = await guideMetadata(params('best-water-activities-in-doha'));
    expect(meta.openGraph?.images).toEqual([{ url: COVER, alt: 'Listing 7' }]);
    expect(meta.twitter?.images).toEqual([COVER]);
  });

  it('no linked activity → the default photo', async () => {
    const meta = await guideMetadata(params('best-water-activities-in-doha'));
    expect(meta.openGraph?.images).toEqual([defaultSocialImage('en')]);
  });
});
