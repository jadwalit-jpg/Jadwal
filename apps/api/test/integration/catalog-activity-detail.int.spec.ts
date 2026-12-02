/**
 * GET /catalog/activities/:slug — the fields the activity page's structured
 * data reads (SEO audit, Dec 2026):
 *   - avgRating / reviewCount over ALL reviews (the embedded `reviews` list is
 *     only the latest 10), rounded like the list endpoint;
 *   - category.slug for the BreadcrumbList category crumb.
 * Before this, the live Product JSON-LD had no aggregateRating and the
 * breadcrumb had no category although the page showed "5.0 (1)".
 */
import { ConfigService } from '@nestjs/config';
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
  const config = { get: (_k: string, fb?: string) => (_k === 'REVIEW_HASH_SECRET' ? 'test-review-hash-secret' : fb) } as unknown as ConfigService;
  return new CatalogController({ client: ctx.prisma } as any, refCache, config);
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
  });

  test('no reviews: avgRating null, reviewCount 0', async () => {
    const seed = await seedReference(ctx.prisma);
    const res: any = await makeCatalog().getActivityBySlug(seed.activity.slug);
    expect(res.avgRating).toBeNull();
    expect(res.reviewCount).toBe(0);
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

  test('the public payload still never carries a reviewer id or name', async () => {
    const seed = await seedReference(ctx.prisma);
    await addReviews(seed.activity.id, [5]);
    const res: any = await makeCatalog().getActivityBySlug(seed.activity.slug);
    expect(res.reviews[0]).not.toHaveProperty('customerId');
    expect(JSON.stringify(res)).not.toContain('Mariam Real-Name');
    expect(res.reviews[0].customer.displayName).toEqual(expect.any(String));
  });

  test('a non-active listing is still a 404', async () => {
    const seed = await seedReference(ctx.prisma);
    await ctx.prisma.activity.update({ where: { id: seed.activity.id }, data: { status: 'INACTIVE' } });
    await expect(makeCatalog().getActivityBySlug(seed.activity.slug)).rejects.toBeInstanceOf(NotFoundException);
  });
});
