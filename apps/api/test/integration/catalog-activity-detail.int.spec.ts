/**
 * GET /catalog/activities/:slug — the fields the activity page's structured
 * data reads (SEO audit, Dec 2026):
 *   - avgRating / reviewCount over ALL reviews (the embedded `reviews` list is
 *     only the latest 10), rounded like the list endpoint;
 *   - category.slug for the BreadcrumbList category crumb.
 * Before this, the live Product JSON-LD had no aggregateRating and the
 * breadcrumb had no category although the page showed "5.0 (1)".
 *
 * Reviewer names (Dec 2026): each review carries `customer.displayName`, the
 * first name and the last initial built from the account name ("Sara M." /
 * "سارة م."), or null when the account has no usable name. The full name, the
 * email and the phone number never leave the API.
 */
import { NotFoundException } from '@nestjs/common';
import * as crypto from 'crypto';
import { getTestContext, seedReference } from './_setup';
import { CatalogController } from '../../src/catalog/catalog.controller';

const ctx = getTestContext();

beforeAll(async () => { await ctx.start(); }, 30_000);
beforeEach(async () => { await ctx.reset(); });
afterAll(async () => { await ctx.stop(); });

function makeCatalog() {
  const refCache = { get: jest.fn().mockResolvedValue(null), set: jest.fn().mockResolvedValue(undefined) } as any;
  return new CatalogController({ client: ctx.prisma } as any, refCache);
}

async function addReviews(activityId: string, ratings: number[]) {
  for (const rating of ratings) {
    const u = await ctx.prisma.user.create({
      data: {
        fullName: 'Mariam Real-Name', email: `rv-${crypto.randomUUID().slice(0, 8)}@t.com`,
        password: '$2b$10$dummy', role: 'CUSTOMER', emailVerified: true,
      },
    });
    await ctx.prisma.review.create({ data: { activityId, customerId: u.id, rating, text: 'ok' } });
  }
}

/** A reviewer account with exactly this name, and its review. `minutesAgo` fixes the newest-first order. */
async function addReviewBy(activityId: string, fullName: string, opts: { email?: string; phone?: string; minutesAgo?: number } = {}) {
  const u = await ctx.prisma.user.create({
    data: {
      fullName, email: opts.email ?? `rv-${crypto.randomUUID().slice(0, 8)}@t.com`, phone: opts.phone ?? null,
      password: '$2b$10$dummy', role: 'CUSTOMER', emailVerified: true,
    },
  });
  const review = await ctx.prisma.review.create({
    data: { activityId, customerId: u.id, rating: 5, createdAt: new Date(Date.now() - (opts.minutesAgo ?? 0) * 60_000) },
  });
  return { user: u, review };
}

async function displayNameFor(fullName: string): Promise<string | null | undefined> {
  const seed = await seedReference(ctx.prisma);
  await addReviewBy(seed.activity.id, fullName);
  const res: any = await makeCatalog().getActivityBySlug(seed.activity.slug);
  expect(res.reviews).toHaveLength(1);
  return res.reviews[0].customer.displayName;
}

describe('GET /catalog/activities/:slug — rating aggregate and category slug', () => {
  test('one review: avgRating 5, reviewCount 1, and the category carries its slug', async () => {
    const seed = await seedReference(ctx.prisma);
    await addReviews(seed.activity.id, [5]);

    const res: any = await makeCatalog().getActivityBySlug(seed.activity.slug);
    expect(res.avgRating).toBe(5);
    expect(res.reviewCount).toBe(1);
    expect(res.category).toEqual({ nameEn: 'Adventure', nameAr: 'مغامرة', slug: 'adventure' });
  });

  test('averages over every review, not only the 10 embedded ones, rounded to one decimal', async () => {
    const seed = await seedReference(ctx.prisma);
    // 12 reviews: ten 5★ then two 1★ (created last → the embedded list is the
    // newest 10, i.e. both 1★ + eight 5★). True average: 52 / 12 = 4.333…
    await addReviews(seed.activity.id, [5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 1, 1]);

    const res: any = await makeCatalog().getActivityBySlug(seed.activity.slug);
    expect(res.reviews).toHaveLength(10);
    expect(res.reviewCount).toBe(12);
    expect(res.avgRating).toBe(4.3);
    expect(res._count.reviews).toBe(12);
    // The rating bars count every review too.
    expect(res.ratingCounts).toEqual({ '1': 2, '2': 0, '3': 0, '4': 0, '5': 10 });
  });

  test('ratingCounts: how many reviews gave each number of stars', async () => {
    const seed = await seedReference(ctx.prisma);
    await addReviews(seed.activity.id, [5, 4, 4, 3, 1, 5, 5]);

    const res: any = await makeCatalog().getActivityBySlug(seed.activity.slug);
    expect(res.ratingCounts).toEqual({ '1': 1, '2': 0, '3': 1, '4': 2, '5': 3 });
    expect(Object.values(res.ratingCounts as Record<string, number>).reduce((a, b) => a + b, 0)).toBe(res.reviewCount);
  });

  test('no reviews: avgRating null, reviewCount 0', async () => {
    const seed = await seedReference(ctx.prisma);
    const res: any = await makeCatalog().getActivityBySlug(seed.activity.slug);
    expect(res.avgRating).toBeNull();
    expect(res.reviewCount).toBe(0);
    expect(res.ratingCounts).toEqual({ '1': 0, '2': 0, '3': 0, '4': 0, '5': 0 });
  });

  test("another listing's reviews are not counted", async () => {
    const seed = await seedReference(ctx.prisma);
    const other = await ctx.prisma.activity.create({
      data: {
        vendorId: seed.vendor.id, categoryId: seed.category.id, countryId: seed.country.id, cityId: seed.city.id,
        titleEn: 'Other', titleAr: 'آخر', slug: `other-${crypto.randomUUID().slice(0, 6)}`,
        descriptionEn: 'd', descriptionAr: 'و', locationAddress: 'Doha', locationLat: 25.28, locationLng: 51.53,
        bookingType: 'HOURLY', pricingModel: 'PER_PERSON', pricePerPerson: 100, capacity: 10, durationValue: 2,
        checkInTime: '09:00', checkOutTime: '21:00', status: 'ACTIVE',
      },
    });
    await addReviews(other.id, [1, 1]);
    await addReviews(seed.activity.id, [4]);

    const res: any = await makeCatalog().getActivityBySlug(seed.activity.slug);
    expect(res).toEqual(expect.objectContaining({ avgRating: 4, reviewCount: 1 }));
  });

  test('the public payload still never carries a reviewer id or the full name', async () => {
    const seed = await seedReference(ctx.prisma);
    await addReviews(seed.activity.id, [5]);
    const res: any = await makeCatalog().getActivityBySlug(seed.activity.slug);
    expect(res.reviews[0]).not.toHaveProperty('customerId');
    expect(JSON.stringify(res)).not.toContain('Mariam Real-Name');
    expect(JSON.stringify(res)).not.toContain('Real-Name');
    // First name and last initial; the old "Reviewer #hash" pseudonym is gone.
    expect(res.reviews[0].customer.displayName).toBe('Mariam R.');
  });

  test('a non-active listing is still a 404', async () => {
    const seed = await seedReference(ctx.prisma);
    await ctx.prisma.activity.update({ where: { id: seed.activity.id }, data: { status: 'INACTIVE' } });
    await expect(makeCatalog().getActivityBySlug(seed.activity.slug)).rejects.toBeInstanceOf(NotFoundException);
  });
});

describe('GET /catalog/activities/:slug — reviewer names', () => {
  test.each([
    ['Sara Mohammed', 'Sara M.'],
    ['سارة محمد', 'سارة م.'],
    // More than two words: the first word and the first letter of the LAST word.
    ['Sara Ali Mohammed', 'Sara M.'],
    ['سارة علي محمد', 'سارة م.'],
    // One word: that word, no initial.
    ['Sara', 'Sara'],
    ['سارة', 'سارة'],
    // Typed in capitals, in small letters or with stray spaces: the same name.
    ['SARA MOHAMMED', 'Sara M.'],
    ['sara mohammed', 'Sara M.'],
    ['  Sara   Mohammed ', 'Sara M.'],
  ])('"%s" is shown as "%s"', async (fullName, shown) => {
    expect(await displayNameFor(fullName)).toBe(shown);
  });

  test.each([
    ['an empty name', ''],
    ['a name of spaces only', '   '],
    ['an email typed as the name', 'sara.mohammed@example.com'],
    ['a phone number typed as the name', '+974 5512 3456'],
    ['digits only', '55123456'],
    ['an anonymised account', 'Deleted User'],
  ])('%s gives displayName null (the web shows "Guest")', async (_label, fullName) => {
    expect(await displayNameFor(fullName)).toBeNull();
  });

  test('newest first, each with its own name; no email, phone, full surname or "Reviewer #" anywhere in the response', async () => {
    const seed = await seedReference(ctx.prisma);
    const en = await addReviewBy(seed.activity.id, 'Sara Mohammed', { email: 'sara.private@example.com', phone: '+97455123456', minutesAgo: 1 });
    const ar = await addReviewBy(seed.activity.id, 'سارة محمد', { email: 'sara.ar.private@example.com', phone: '+97466778899', minutesAgo: 2 });
    const single = await addReviewBy(seed.activity.id, 'Khalid', { email: 'khalid.private@example.com', phone: '+97433445566', minutesAgo: 3 });
    const emailName = await addReviewBy(seed.activity.id, 'typed.as.name@example.org', { email: 'other.private@example.com', minutesAgo: 4 });
    const phoneName = await addReviewBy(seed.activity.id, '+974 7700 1122', { email: 'phone.private@example.com', phone: '+97477001122', minutesAgo: 5 });

    const res: any = await makeCatalog().getActivityBySlug(seed.activity.slug);
    expect(res.reviews.map((r: any) => r.id)).toEqual([en.review.id, ar.review.id, single.review.id, emailName.review.id, phoneName.review.id]);
    expect(res.reviews.map((r: any) => r.customer.displayName)).toEqual(['Sara M.', 'سارة م.', 'Khalid', null, null]);

    // The contract: nothing about the reviewer beyond the display name.
    for (const r of res.reviews) {
      expect(Object.keys(r).sort()).toEqual(['createdAt', 'customer', 'id', 'rating', 'text', 'vendorReply']);
      expect(Object.keys(r.customer)).toEqual(['displayName']);
    }
    const body = JSON.stringify(res);
    for (const secret of [
      'Mohammed', 'محمد', 'Reviewer #', 'Reviewer',
      'sara.private@example.com', 'sara.ar.private@example.com', 'khalid.private@example.com', 'other.private@example.com', 'phone.private@example.com',
      'typed.as.name@example.org', '@example',
      '+97455123456', '55123456', '66778899', '33445566', '7700 1122', '77001122',
      en.user.id, ar.user.id, single.user.id, emailName.user.id, phoneName.user.id,
    ]) {
      expect(body).not.toContain(secret);
    }
  });

  test('applies to reviews that already exist: the name is built from the account each time the listing is read', async () => {
    const seed = await seedReference(ctx.prisma);
    const { user } = await addReviewBy(seed.activity.id, 'old.signup@example.com');
    const before: any = await makeCatalog().getActivityBySlug(seed.activity.slug);
    expect(before.reviews[0].customer.displayName).toBeNull();

    await ctx.prisma.user.update({ where: { id: user.id }, data: { fullName: 'Noura Al-Kuwari' } });
    const after: any = await makeCatalog().getActivityBySlug(seed.activity.slug);
    expect(after.reviews[0].customer.displayName).toBe('Noura A.');
    expect(JSON.stringify(after)).not.toContain('Kuwari');
  });
});
