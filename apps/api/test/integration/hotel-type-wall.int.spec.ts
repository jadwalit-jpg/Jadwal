/**
 * The type wall — hotel rows and the activity endpoints (real Postgres, real
 * services, HTTP with the production pipes and error filters).
 *
 * A hotel is a row in "activities" with listingType HOTEL. Every endpoint
 * that existed before hotels must:
 *   - never return a hotel in a list, a search, a count or an export;
 *   - answer a hotel id or slug exactly like one that does not exist (same
 *     status, same body), and change nothing;
 *   - never book a hotel through POST /bookings (no booking, no payment row);
 *   - keep working for a normal activity exactly as before.
 * Also pinned here: the admin pending counts, the hidden Hotels category and
 * the rules that keep that category for hotels only, and the few places that
 * handle a hotel like any other listing on purpose (suspending or deleting
 * its vendor, the delete guards of a city and a country).
 */
import { Test } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import * as request from 'supertest';
import * as crypto from 'crypto';
import { getTestContext, seedReference } from './_setup';
import { AdminController } from '../../src/admin/admin.controller';
import { AdminService } from '../../src/admin/admin.service';
import { AdminAuditInterceptor } from '../../src/admin/interceptors/audit.interceptor';
import { VendorController } from '../../src/vendor/vendor.controller';
import { VendorService } from '../../src/vendor/vendor.service';
import { VendorAuditInterceptor } from '../../src/vendor/interceptors/vendor-audit.interceptor';
import { CatalogController } from '../../src/catalog/catalog.controller';
import { CustomerInteractionController } from '../../src/catalog/customer-interaction.controller';
import { ReviewsService } from '../../src/catalog/reviews.service';
import { ReviewRequestService } from '../../src/catalog/review-request.service';
import { AvailabilityController } from '../../src/bookings/availability.controller';
import { BookingsController } from '../../src/bookings/bookings.controller';
import { BookingsService } from '../../src/bookings/bookings.service';
import { CleanupService } from '../../src/common/services/cleanup.service';
import { LoyaltyService } from '../../src/common/services/loyalty.service';
import { UploadService } from '../../src/common/services/upload.service';
import { EmailSuppressionService } from '../../src/email/email-suppression.service';
import { PrismaService } from '../../src/prisma/prisma.service';
import { ReferenceDataCacheService } from '../../src/redis/reference-data-cache.service';
import { JwtAuthGuard } from '../../src/auth/guards/jwt-auth.guard';
import { TermsAcceptedGuard } from '../../src/auth/guards/terms-accepted.guard';
import { SanitizePipe } from '../../src/common/pipes/sanitize.pipe';
import { AllExceptionsFilter } from '../../src/common/filters/all-exceptions.filter';
import { PrismaExceptionFilter } from '../../src/common/filters/prisma-exception.filter';
import { HOTELS_CATEGORY, HOTELS_CATEGORY_ID, HOTEL_ROW_FIXED } from '../../src/hotels/hotel-constants';
import { makeSessionDenylistMock } from '../mocks/auth-deps.mock';

const ctx = getTestContext();

type Seed = Awaited<ReturnType<typeof seedReference>>;
type TestUser = { id: string; email: string; role: 'ADMIN' | 'VENDOR' | 'CUSTOMER'; fullName: string };
type RoomTypeSeed = { status?: 'PENDING' | 'ACTIVE' | 'INACTIVE' | 'BLOCKED'; removed?: boolean };

function makeServices() {
  const prismaSvc = { client: ctx.prisma } as any;
  const notifications = { send: jest.fn().mockResolvedValue(undefined), notifyAdmins: jest.fn().mockResolvedValue(undefined), sendToMany: jest.fn().mockResolvedValue(undefined) } as any;
  const cache = { get: jest.fn().mockResolvedValue(null), set: jest.fn().mockResolvedValue(undefined), invalidate: jest.fn().mockResolvedValue(undefined), invalidateMany: jest.fn().mockResolvedValue(undefined) } as any;
  const loyalty = new LoyaltyService(prismaSvc);
  const configService = {
    get: (k: string, fallback?: string) => ({ RESERVATION_WINDOW_MINUTES: '15', REDIS_LOCK_TTL_MS: '30000' } as Record<string, string>)[k] ?? fallback,
  } as any;
  const redisLock = { acquire: jest.fn().mockResolvedValue('held'), release: jest.fn().mockResolvedValue(undefined) } as any;
  return {
    cache,
    bookings: new BookingsService(
      prismaSvc, { log: jest.fn().mockResolvedValue(undefined) } as any, notifications, redisLock,
      configService, loyalty, cache,
      { sendBookingOtp: jest.fn().mockResolvedValue(undefined) } as any, { tryConsume: jest.fn().mockResolvedValue(true) } as any, { log: jest.fn() } as any,
    ),
    admin: new AdminService(prismaSvc, notifications, loyalty, cache, cache, makeSessionDenylistMock() as any),
    vendor: new VendorService(prismaSvc, notifications, loyalty, cache, makeSessionDenylistMock() as any),
  };
}

/** YYYY-MM-DD some days from today. */
function futureDate(daysFromNow: number): string {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + daysFromNow);
  return d.toISOString().slice(0, 10);
}

async function ensureHotelsCategory() {
  return ctx.prisma.category.upsert({
    where: { id: HOTELS_CATEGORY_ID },
    create: { id: HOTELS_CATEGORY_ID, ...HOTELS_CATEGORY },
    update: {},
  });
}

/**
 * A hotel as the hotel module stores it: the activities row with the fixed
 * hotel values, the Hotels category, hotel_details, and room types with both
 * rates. ACTIVE with one ACTIVE room type unless told otherwise, so the only
 * thing between this row and an activity endpoint is its listingType.
 */
async function seedHotel(
  seed: Seed,
  opts: {
    titleEn?: string; status?: 'PENDING' | 'ACTIVE' | 'INACTIVE' | 'BLOCKED'; categoryId?: string; deletedAt?: Date; roomTypes?: RoomTypeSeed[];
    countryId?: string; cityId?: string;
  } = {},
) {
  await ensureHotelsCategory();
  const titleEn = opts.titleEn ?? 'Pearl Bay Hotel';
  return ctx.prisma.activity.create({
    data: {
      ...HOTEL_ROW_FIXED,
      vendorId: seed.vendor.id, countryId: opts.countryId ?? seed.country.id, cityId: opts.cityId ?? seed.city.id,
      categoryId: opts.categoryId ?? HOTELS_CATEGORY_ID,
      titleEn, titleAr: 'فندق خليج اللؤلؤة',
      slug: `${titleEn.toLowerCase().replace(/\s+/g, '-')}-${crypto.randomUUID().slice(0, 6)}`,
      descriptionEn: 'A hotel by the sea.', descriptionAr: 'فندق على البحر.',
      locationAddress: 'The Pearl, Doha', locationLat: 25.37, locationLng: 51.55,
      pricePerPerson: 450, capacity: 40,
      checkInTime: '15:00', checkOutTime: '12:00',
      coverImage: '/hotel.webp', gallery: [],
      status: opts.status ?? 'ACTIVE',
      deletedAt: opts.deletedAt ?? null,
      hotelDetails: { create: { starRating: 5, amenities: ['WIFI', 'POOL'], freeCancelHours: 48 } },
      hotelRoomTypes: {
        create: (opts.roomTypes ?? [{ status: 'ACTIVE' }]).map((rt, i) => ({
          nameEn: `Deluxe ${i + 1}`, nameAr: `ديلوكس ${i + 1}`, descriptionEn: '', descriptionAr: '',
          bedType: 'KING', totalRooms: 10, sortOrder: i,
          status: rt.status ?? 'ACTIVE',
          approvedAt: (rt.status ?? 'ACTIVE') === 'ACTIVE' ? new Date() : null,
          deletedAt: rt.removed ? new Date() : null,
          rates: { create: [{ kind: 'REFUNDABLE' as const, pricePerNight: 500 }, { kind: 'NON_REFUNDABLE' as const, pricePerNight: 450 }] },
        })),
      },
    },
  });
}

/** Everything stored for a hotel, as plain JSON, to prove a request changed nothing (updatedAt included). */
async function hotelSnapshot(id: string) {
  const row = await ctx.prisma.activity.findUniqueOrThrow({
    where: { id },
    include: {
      hotelDetails: true,
      hotelRoomTypes: { orderBy: { sortOrder: 'asc' }, include: { rates: { orderBy: { kind: 'asc' } }, datePrices: true, blocks: true } },
      blocks: true,
      specialPrices: true,
      likes: true,
      bookings: true,
    },
  });
  return JSON.parse(JSON.stringify(row));
}

// ─── HTTP harness: the real controllers over the real services ─────────────
let app: INestApplication;
let currentUser: TestUser = { id: '', email: '', role: 'CUSTOMER', fullName: '' };
const svc = makeServices();
const http = () => request(app.getHttpServer());
/** The next request is sent as this user (requests are awaited one at a time). */
const as = (user: TestUser) => { currentUser = user; return http(); };

let seed: Seed;
let hotel: Awaited<ReturnType<typeof seedHotel>>;
let admin: TestUser;
let vendor: TestUser;
let customer: TestUser;

beforeAll(async () => {
  await ctx.start();
  const passThrough = { intercept: (_c: unknown, next: { handle: () => unknown }) => next.handle() };
  const moduleRef = await Test.createTestingModule({
    controllers: [
      CatalogController, AvailabilityController, BookingsController,
      CustomerInteractionController, VendorController, AdminController,
    ],
    providers: [
      { provide: PrismaService, useValue: { client: ctx.prisma } },
      { provide: ReferenceDataCacheService, useValue: svc.cache },
      { provide: BookingsService, useValue: svc.bookings },
      { provide: VendorService, useValue: svc.vendor },
      { provide: AdminService, useValue: svc.admin },
      { provide: UploadService, useValue: {} },
      { provide: CleanupService, useValue: {} },
      { provide: EmailSuppressionService, useValue: {} },
      { provide: ReviewsService, useValue: {} },
      { provide: ReviewRequestService, useValue: {} },
    ],
  })
    .overrideGuard(JwtAuthGuard).useValue({ canActivate: (c: any) => { c.switchToHttp().getRequest().user = currentUser; return true; } })
    .overrideGuard(TermsAcceptedGuard).useValue({ canActivate: () => true })
    // The audit log is not under test; its rows are written after the response
    // and would race the next test's table reset.
    .overrideInterceptor(AdminAuditInterceptor).useValue(passThrough)
    .overrideInterceptor(VendorAuditInterceptor).useValue(passThrough)
    .compile();
  app = moduleRef.createNestApplication();
  // Same filters and pipes as main.ts, so status codes and bodies are the real ones.
  app.useGlobalFilters(new AllExceptionsFilter(), new PrismaExceptionFilter());
  app.useGlobalPipes(new SanitizePipe());
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
  await app.init();
}, 30_000);

beforeEach(async () => {
  await ctx.reset();
  seed = await seedReference(ctx.prisma);
  hotel = await seedHotel(seed);
  const adminRow = await ctx.prisma.user.create({
    data: { fullName: 'Admin One', email: 'admin@test.com', password: 'x', role: 'ADMIN', emailVerified: true },
  });
  admin = { id: adminRow.id, email: adminRow.email, role: 'ADMIN', fullName: adminRow.fullName };
  vendor = { id: seed.vendorUser.id, email: seed.vendorUser.email, role: 'VENDOR', fullName: seed.vendorUser.fullName };
  customer = { id: seed.customer.id, email: seed.customer.email, role: 'CUSTOMER', fullName: seed.customer.fullName };
});

afterAll(async () => { await app?.close(); await ctx.stop(); });

/** One route called for a listing: `id` and `slug` are the hotel's, then ones that do not exist. */
type Probe = { name: string; status: number; send: (t: { id: string; slug: string }) => request.Test };

/**
 * Every probe must answer the hotel exactly like a listing that does not
 * exist: same status, same body. The route name is part of the comparison so
 * a failure names the route that let the hotel through.
 */
async function expectSameAsMissing(user: TestUser, probes: Probe[]) {
  for (const p of probes) {
    currentUser = user;
    const missing = await p.send({ id: crypto.randomUUID(), slug: 'no-such-listing' });
    const forHotel = await p.send({ id: hotel.id, slug: hotel.slug });
    expect({ route: p.name, status: missing.status }).toEqual({ route: p.name, status: p.status });
    expect({ route: p.name, status: forHotel.status, body: forHotel.body }).toEqual({ route: p.name, status: p.status, body: missing.body });
  }
}

/**
 * A block and a special price stored on the hotel row (the hotel module never
 * writes these tables). The delete routes are then asked for rows that exist,
 * so "not found" can only come from the hotel being refused.
 */
async function seedHotelBlockAndPrice() {
  const day = new Date(`${futureDate(30)}T00:00:00.000Z`);
  const block = await ctx.prisma.activityBlock.create({
    data: { activityId: hotel.id, vendorId: seed.vendor.id, blockStart: day, blockEnd: new Date(day.getTime() + 86_400_000) },
  });
  const price = await ctx.prisma.activitySpecialPrice.create({
    data: { activityId: hotel.id, vendorId: seed.vendor.id, date: day, price: 999 },
  });
  return { blockId: block.id, priceId: price.id };
}

/** The eight block and special-price routes under /vendor/activities/:id or /admin/activities/:id. */
function blockAndPriceProbes(base: '/vendor/activities' | '/admin/activities', rows: { blockId: string; priceId: string }): Probe[] {
  const date = futureDate(20);
  return [
    { name: `GET ${base}/:id/blocks`, status: 404, send: ({ id }) => http().get(`${base}/${id}/blocks`) },
    { name: `POST ${base}/:id/blocks`, status: 404, send: ({ id }) => http().post(`${base}/${id}/blocks`).send({ date }) },
    { name: `POST ${base}/:id/blocks/bulk-delete`, status: 404, send: ({ id }) => http().post(`${base}/${id}/blocks/bulk-delete`).send({ ids: [rows.blockId] }) },
    { name: `DELETE ${base}/:id/blocks/:blockId`, status: 404, send: ({ id }) => http().delete(`${base}/${id}/blocks/${rows.blockId}`) },
    { name: `GET ${base}/:id/special-prices`, status: 404, send: ({ id }) => http().get(`${base}/${id}/special-prices`) },
    { name: `POST ${base}/:id/special-prices`, status: 404, send: ({ id }) => http().post(`${base}/${id}/special-prices`).send({ date, price: 150 }) },
    { name: `POST ${base}/:id/special-prices/bulk`, status: 404, send: ({ id }) => http().post(`${base}/${id}/special-prices/bulk`).send({ dates: [date], price: 150 }) },
    { name: `DELETE ${base}/:id/special-prices/:priceId`, status: 404, send: ({ id }) => http().delete(`${base}/${id}/special-prices/${rows.priceId}`) },
  ];
}

const listIds = (res: request.Response): string[] => res.body.data.map((a: { id: string }) => a.id);

/** A second ACTIVE activity of the seeded vendor, in the seeded category, city and country. */
async function seedSecondActivity() {
  return ctx.prisma.activity.create({
    data: {
      vendorId: seed.vendor.id, categoryId: seed.category.id, countryId: seed.country.id, cityId: seed.city.id,
      titleEn: 'Sibling Tour', titleAr: 'جولة أخرى', slug: 'sibling-tour-' + crypto.randomUUID().slice(0, 6),
      descriptionEn: 'desc', descriptionAr: 'وصف', locationAddress: 'Doha', locationLat: 25.28, locationLng: 51.53,
      bookingType: 'HOURLY', pricingModel: 'PER_PERSON', pricePerPerson: 100, capacity: 10, durationValue: 2,
      checkInTime: '09:00', checkOutTime: '21:00', coverImage: '/p.webp', status: 'ACTIVE',
    },
  });
}

function newActivityBody(overrides: Record<string, unknown> = {}) {
  return {
    categoryId: seed.category.id, cityId: seed.city.id,
    titleEn: 'Sunset Kayak Tour', titleAr: 'جولة كاياك',
    slug: 'sunset-kayak-' + crypto.randomUUID().slice(0, 6),
    descriptionEn: 'desc', descriptionAr: 'وصف',
    locationAddress: 'Doha', locationLat: 25.28, locationLng: 51.53,
    bookingType: 'HOURLY', pricingModel: 'PER_PERSON', pricePerPerson: 100,
    capacity: 10, durationValue: 2, checkInTime: '09:00', checkOutTime: '21:00',
    coverImage: '/p.webp',
    ...overrides,
  };
}

// ═══════════════════════════════════════════════════════════════════════════
// Public catalog
// ═══════════════════════════════════════════════════════════════════════════

describe('public catalog', () => {
  test('lists, search, featured and filters return the activity and never the hotel', async () => {
    // Both rows starred, so on the featured list only the type can hide the hotel.
    await ctx.prisma.activity.update({ where: { id: hotel.id }, data: { isFeatured: true, featuredOrder: 1 } });
    await ctx.prisma.activity.update({ where: { id: seed.activity.id }, data: { isFeatured: true, featuredOrder: 2 } });

    const withActivity = [
      '', '?featured=true', `?countryId=${seed.country.id}`, `?cityId=${seed.city.id}`,
      '?minPrice=1&maxPrice=100000', '?search=sample', '?bookingType=HOURLY', '?lat=25.3&lng=51.5',
    ];
    for (const query of withActivity) {
      const res = await http().get(`/catalog/activities${query}`).expect(200);
      expect({ query, ids: listIds(res), total: res.body.total }).toEqual({ query, ids: [seed.activity.id], total: 1 });
    }
    // Every filter that matches the hotel row and not the activity: nothing comes back.
    const hotelOnly = ['?search=Pearl', '?search=فندق', `?categoryId=${HOTELS_CATEGORY_ID}`, `?category=${HOTELS_CATEGORY.slug}`, '?bookingType=DAILY', '?minPrice=400'];
    for (const query of hotelOnly) {
      const res = await http().get(`/catalog/activities${encodeURI(query)}`).expect(200);
      expect({ query, ids: listIds(res), total: res.body.total }).toEqual({ query, ids: [], total: 0 });
    }
  });

  test('the sitemap lists the activity and its category, not the hotel or the Hotels category', async () => {
    const res = await http().get('/catalog/sitemap-urls').expect(200);
    expect(res.body.activities.map((a: { slug: string }) => a.slug)).toEqual([seed.activity.slug]);
    expect(res.body.categories.map((c: { slug: string }) => c.slug)).toEqual([seed.category.slug]);
  });

  test('the hotel slug answers 404 on the detail and related routes, like a slug that does not exist', async () => {
    await expectSameAsMissing(customer, [
      { name: 'GET /catalog/activities/:slug', status: 404, send: ({ slug }) => http().get(`/catalog/activities/${slug}`) },
      { name: 'GET /catalog/activities/:slug/related', status: 404, send: ({ slug }) => http().get(`/catalog/activities/${slug}/related`) },
    ]);
  });

  test('a hotel is hidden by its type, not by its category', async () => {
    // A hotel row can only be in the Hotels category. This one is put in the
    // activity's category on purpose: it must still stay out of "related"
    // and out of the category list.
    const misfiled = await seedHotel(seed, { titleEn: 'Misfiled Hotel', categoryId: seed.category.id });
    const sibling = await seedSecondActivity();
    const related = await http().get(`/catalog/activities/${seed.activity.slug}/related`).expect(200);
    expect(related.body.map((a: { id: string }) => a.id)).toEqual([sibling.id]);

    const byCategory = await http().get(`/catalog/activities?categoryId=${seed.category.id}`).expect(200);
    expect(listIds(byCategory).sort()).toEqual([seed.activity.id, sibling.id].sort());
    expect(listIds(byCategory)).not.toContain(misfiled.id);
    await http().get(`/catalog/activities/${misfiled.slug}`).expect(404);
  });

  test('availability is refused for the hotel id, like an id that does not exist', async () => {
    await expectSameAsMissing(customer, [
      { name: 'GET /availability/hourly/:id', status: 404, send: ({ id }) => http().get(`/availability/hourly/${id}?date=${futureDate(7)}`) },
      { name: 'GET /availability/daily/:id', status: 404, send: ({ id }) => http().get(`/availability/daily/${id}?checkInDate=${futureDate(7)}&checkOutDate=${futureDate(9)}`) },
      { name: 'GET /availability/calendar/:id', status: 404, send: ({ id }) => http().get(`/availability/calendar/${id}?month=${futureDate(7).slice(0, 7)}`) },
    ]);
    const res = await http().get(`/availability/daily/${hotel.id}?checkInDate=${futureDate(7)}&checkOutDate=${futureDate(9)}`);
    expect(res.body.errorCode).toBe('ACTIVITY.NOT_FOUND');
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// Booking, likes, coupons
// ═══════════════════════════════════════════════════════════════════════════

describe('POST /bookings and the customer routes', () => {
  test('a hotel id is refused as "Activity not found" and no booking or payment row is written', async () => {
    const before = await hotelSnapshot(hotel.id);
    const stay = { checkInDate: futureDate(7), checkOutDate: futureDate(9), guests: 2, bookingPhone: '+97455123456' };
    await expectSameAsMissing(customer, [
      { name: 'POST /bookings', status: 404, send: ({ id }) => http().post('/bookings').send({ activityId: id, ...stay }) },
      { name: 'POST /bookings (with an idempotency key)', status: 404, send: ({ id }) => http().post('/bookings').send({ activityId: id, ...stay, idempotencyKey: crypto.randomUUID() }) },
    ]);
    const res = await as(customer).post('/bookings').send({ activityId: hotel.id, ...stay });
    expect(res.body).toMatchObject({ statusCode: 404, errorCode: 'ACTIVITY.NOT_FOUND' });

    // The service itself refuses too, whoever calls it.
    await expect(svc.bookings.createBooking(customer.id, { activityId: hotel.id, ...stay } as any))
      .rejects.toMatchObject({ errorCode: 'ACTIVITY.NOT_FOUND' });

    expect(await ctx.prisma.booking.count()).toBe(0);
    expect(await ctx.prisma.payment.count()).toBe(0);
    expect(await hotelSnapshot(hotel.id)).toEqual(before);
  });

  test('like and unlike are refused for a hotel, and My Likes never lists one', async () => {
    await expectSameAsMissing(customer, [
      { name: 'POST /customer/likes/toggle', status: 404, send: ({ id }) => http().post('/customer/likes/toggle').send({ activityId: id }) },
    ]);
    expect(await ctx.prisma.like.count()).toBe(0);

    // A like row that somehow exists: "unlike" is refused as well, and the list skips it.
    await ctx.prisma.like.create({ data: { activityId: hotel.id, userId: customer.id } });
    await as(customer).post('/customer/likes/toggle').send({ activityId: hotel.id }).expect(404);
    expect(await ctx.prisma.like.count({ where: { activityId: hotel.id } })).toBe(1);

    await as(customer).post('/customer/likes/toggle').send({ activityId: seed.activity.id }).expect(201);
    const mine = await as(customer).get('/customer/likes').expect(200);
    expect(mine.body.map((a: { id: string }) => a.id)).toEqual([seed.activity.id]);
  });

  test('the like status of a hotel id is "0 likes, not liked", like an id that does not exist', async () => {
    // This route has no type filter. It can only answer 0 because the toggle
    // refuses a hotel, so a like on a hotel is never stored.
    await as(customer).post('/customer/likes/toggle').send({ activityId: hotel.id }).expect(404);
    await expectSameAsMissing(customer, [
      { name: 'GET /customer/likes/:activityId', status: 200, send: ({ id }) => http().get(`/customer/likes/${id}`) },
    ]);
    const status = await as(customer).get(`/customer/likes/${hotel.id}`).expect(200);
    expect(status.body).toEqual({ count: 0, liked: false });
  });

  test('a coupon cannot be checked against, or scoped to, a hotel', async () => {
    await ctx.prisma.coupon.create({
      data: {
        code: 'WALL10', vendorId: seed.vendor.id, discountType: 'PERCENTAGE', discountValue: 10, status: 'APPROVED',
        validFrom: new Date(Date.now() - 86_400_000), validTo: new Date(Date.now() + 30 * 86_400_000),
      },
    });
    await expectSameAsMissing(customer, [
      { name: 'GET /bookings/validate-coupon', status: 400, send: ({ id }) => http().get(`/bookings/validate-coupon?code=WALL10&activityId=${id}&amount=500`) },
    ]);
    const forHotel = await as(customer).get(`/bookings/validate-coupon?code=WALL10&activityId=${hotel.id}&amount=500`);
    expect(forHotel.body.errorCode).toBe('ACTIVITY.NOT_FOUND');
    const forActivity = await as(customer).get(`/bookings/validate-coupon?code=WALL10&activityId=${seed.activity.id}&amount=500`).expect(200);
    expect(forActivity.body).toMatchObject({ valid: true, discount: 50 });

    const coupon = (code: string, activityIds: string[]) => ({
      code, discountType: 'PERCENTAGE', discountValue: 10, activityIds,
      validFrom: new Date().toISOString(), validTo: new Date(Date.now() + 30 * 86_400_000).toISOString(),
    });
    await expectSameAsMissing(vendor, [
      { name: 'POST /vendor/coupons (activityIds)', status: 400, send: ({ id }) => http().post('/vendor/coupons').send(coupon('HOTELONLY', [seed.activity.id, id])) },
    ]);
    expect(await ctx.prisma.coupon.count({ where: { code: 'HOTELONLY' } })).toBe(0);
    await as(vendor).post('/vendor/coupons').send(coupon('TOURONLY', [seed.activity.id])).expect(201);
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// Vendor
// ═══════════════════════════════════════════════════════════════════════════

describe('/vendor/activities/* with a hotel id', () => {
  test('every read and write answers 404 like an id that does not exist, and the hotel is unchanged', async () => {
    const rows = await seedHotelBlockAndPrice();
    const before = await hotelSnapshot(hotel.id);
    await expectSameAsMissing(vendor, [
      { name: 'GET /vendor/activities/:id', status: 404, send: ({ id }) => http().get(`/vendor/activities/${id}`) },
      { name: 'GET /vendor/activities/by-slug/:slug', status: 404, send: ({ slug }) => http().get(`/vendor/activities/by-slug/${slug}`) },
      { name: 'PATCH /vendor/activities/:id', status: 404, send: ({ id }) => http().patch(`/vendor/activities/${id}`).send({ titleEn: 'Renamed By Vendor', pricePerPerson: 1 }) },
      { name: 'PATCH /vendor/activities/:id/toggle', status: 404, send: ({ id }) => http().patch(`/vendor/activities/${id}/toggle`) },
      ...blockAndPriceProbes('/vendor/activities', rows),
      // Last: without the wall this one would hard-delete the hotel.
      { name: 'DELETE /vendor/activities/:id', status: 404, send: ({ id }) => http().delete(`/vendor/activities/${id}`) },
    ]);
    expect(await hotelSnapshot(hotel.id)).toEqual(before);
  });

  test('the activity list, the dashboard numbers and the analytics count activities only', async () => {
    await seedHotel(seed, { titleEn: 'Second Hotel', status: 'PENDING', roomTypes: [{ status: 'PENDING' }] });

    const list = await as(vendor).get('/vendor/activities').expect(200);
    expect({ ids: listIds(list), total: list.body.total }).toEqual({ ids: [seed.activity.id], total: 1 });
    const search = await as(vendor).get('/vendor/activities?search=Hotel').expect(200);
    expect({ ids: listIds(search), total: search.body.total }).toEqual({ ids: [], total: 0 });
    const pending = await as(vendor).get('/vendor/activities?status=PENDING').expect(200);
    expect(pending.body.total).toBe(0);

    const stats = await as(vendor).get('/vendor/dashboard/stats').expect(200);
    expect(stats.body).toMatchObject({ totalActivities: 1, activeActivities: 1, pendingActivities: 0 });

    const analytics = await as(vendor).get('/vendor/analytics/activities').expect(200);
    expect(analytics.body.map((a: { id: string }) => a.id)).toEqual([seed.activity.id]);
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// Admin
// ═══════════════════════════════════════════════════════════════════════════

describe('/admin/activities/* with a hotel id', () => {
  test('every read and write answers like an id that does not exist, and the hotel is unchanged', async () => {
    // Starred on purpose (a hotel row never is): the star, unstar and order
    // routes would then have something to change if they accepted the id.
    await ctx.prisma.activity.update({ where: { id: hotel.id }, data: { isFeatured: true, featuredOrder: 1 } });
    const rows = await seedHotelBlockAndPrice();
    const before = await hotelSnapshot(hotel.id);
    await expectSameAsMissing(admin, [
      { name: 'GET /admin/activities/:id', status: 404, send: ({ id }) => http().get(`/admin/activities/${id}`) },
      { name: 'PUT /admin/activities/featured/order', status: 409, send: ({ id }) => http().put('/admin/activities/featured/order').send({ ids: [id] }) },
      { name: 'DELETE /admin/activities/featured/:id', status: 404, send: ({ id }) => http().delete(`/admin/activities/featured/${id}`) },
      { name: 'PATCH /admin/activities/:id/feature', status: 404, send: ({ id }) => http().patch(`/admin/activities/${id}/feature`) },
      ...blockAndPriceProbes('/admin/activities', rows),
      { name: 'PATCH /admin/activities/:id', status: 404, send: ({ id }) => http().patch(`/admin/activities/${id}`).send({ titleEn: 'Renamed By Admin', pricePerPerson: 1, status: 'BLOCKED' }) },
      { name: 'PATCH /admin/activities/:id/status PENDING', status: 404, send: ({ id }) => http().patch(`/admin/activities/${id}/status`).send({ status: 'PENDING' }) },
      { name: 'PATCH /admin/activities/:id/status ACTIVE', status: 404, send: ({ id }) => http().patch(`/admin/activities/${id}/status`).send({ status: 'ACTIVE' }) },
      { name: 'PATCH /admin/activities/:id/status INACTIVE', status: 404, send: ({ id }) => http().patch(`/admin/activities/${id}/status`).send({ status: 'INACTIVE' }) },
      { name: 'PATCH /admin/activities/:id/status BLOCKED', status: 404, send: ({ id }) => http().patch(`/admin/activities/${id}/status`).send({ status: 'BLOCKED', reason: 'Not allowed' }) },
    ]);
    expect(await hotelSnapshot(hotel.id)).toEqual(before);
  });

  test('the status route still approves an activity and cannot approve a PENDING hotel', async () => {
    await ctx.prisma.activity.update({ where: { id: hotel.id }, data: { status: 'PENDING' } });
    await ctx.prisma.activity.update({ where: { id: seed.activity.id }, data: { status: 'PENDING' } });

    await as(admin).patch(`/admin/activities/${hotel.id}/status`).send({ status: 'ACTIVE' }).expect(404);
    const ok = await as(admin).patch(`/admin/activities/${seed.activity.id}/status`).send({ status: 'ACTIVE' }).expect(200);
    expect(ok.body).toMatchObject({ id: seed.activity.id, status: 'ACTIVE' });

    const rows = await ctx.prisma.activity.findMany({ select: { id: true, status: true } });
    expect(rows.find((r) => r.id === hotel.id)!.status).toBe('PENDING');
    expect(rows.find((r) => r.id === seed.activity.id)!.status).toBe('ACTIVE');
  });

  test('lists, search, export and the dashboard show activities only', async () => {
    await seedHotel(seed, { titleEn: 'Second Hotel', status: 'PENDING' });

    const list = await as(admin).get('/admin/activities').expect(200);
    expect({ ids: listIds(list), total: list.body.total }).toEqual({ ids: [seed.activity.id], total: 1 });
    for (const query of ['?search=Hotel', '?search=فندق', '?status=PENDING']) {
      const res = await as(admin).get(`/admin/activities${encodeURI(query)}`).expect(200);
      expect({ query, ids: listIds(res), total: res.body.total }).toEqual({ query, ids: [], total: 0 });
    }
    // The vendor name matches both rows; only the activity is listed.
    const byVendor = await as(admin).get('/admin/activities?search=Test%20Biz').expect(200);
    expect(listIds(byVendor)).toEqual([seed.activity.id]);

    const exported = await as(admin).get('/admin/export/activities').expect(200);
    expect(exported.body.map((a: { id: string }) => a.id)).toEqual([seed.activity.id]);

    const hotelSearch = await as(admin).get('/admin/search?q=Hotel').expect(200);
    expect(hotelSearch.body.activities).toEqual([]);
    const tourSearch = await as(admin).get('/admin/search?q=Sample').expect(200);
    expect(tourSearch.body.activities.map((a: { id: string }) => a.id)).toEqual([seed.activity.id]);

    const stats = await as(admin).get('/admin/dashboard/stats').expect(200);
    expect(stats.body).toMatchObject({ totalActivities: 1, pendingActivities: 0 });
  });

  test('the "Activities" numbers of a vendor, a country, a city and a category do not count hotels', async () => {
    // Two activities and two hotels, all of the seeded vendor, country and
    // city. The second hotel is filed under the activity's category on purpose
    // (a hotel row never is), so that category has two activities and a hotel.
    await seedSecondActivity();
    await seedHotel(seed, { titleEn: 'Misfiled Hotel', categoryId: seed.category.id });
    expect(await ctx.prisma.activity.count({ where: { vendorId: seed.vendor.id, cityId: seed.city.id, countryId: seed.country.id } })).toBe(4);

    const vendors = await as(admin).get('/admin/vendors').expect(200);
    expect(vendors.body.data.map((v: any) => ({ id: v.id, count: v._count })))
      .toEqual([{ id: seed.vendor.id, count: { activities: 2, bookings: 0 } }]);
    const exported = await as(admin).get('/admin/export/vendors').expect(200);
    expect(exported.body.map((v: any) => ({ id: v.id, count: v._count })))
      .toEqual([{ id: seed.vendor.id, count: { activities: 2, bookings: 0 } }]);

    const countries = await as(admin).get('/admin/settings/countries').expect(200);
    expect(countries.body.map((c: any) => ({ id: c.id, count: c._count })))
      .toEqual([{ id: seed.country.id, count: { cities: 1, vendors: 1, activities: 2 } }]);
    const cities = await as(admin).get('/admin/settings/cities').expect(200);
    expect(cities.body.map((c: any) => ({ id: c.id, count: c._count })))
      .toEqual([{ id: seed.city.id, count: { activities: 2 } }]);

    // Sorted by English name: Adventure, then Hotels (Stays). The Hotels
    // category holds a hotel and no activity.
    const categories = await as(admin).get('/admin/settings/categories').expect(200);
    expect(categories.body.map((c: any) => ({ id: c.id, count: c._count }))).toEqual([
      { id: seed.category.id, count: { activities: 2, children: 0 } },
      { id: HOTELS_CATEGORY_ID, count: { activities: 0, children: 0 } },
    ]);
  });

  test('featured: a starred hotel row is not in the list and does not block "Save order"', async () => {
    await ctx.prisma.activity.update({ where: { id: hotel.id }, data: { isFeatured: true, featuredOrder: 1 } });
    // The first starred activity takes place 1: the hotel's number is not counted.
    const starred = await as(admin).patch(`/admin/activities/${seed.activity.id}/feature`).expect(200);
    expect(starred.body).toMatchObject({ id: seed.activity.id, isFeatured: true, featuredOrder: 1 });

    const featured = await as(admin).get('/admin/activities/featured').expect(200);
    expect(featured.body.data.map((a: { id: string }) => a.id)).toEqual([seed.activity.id]);
    expect(featured.body.total).toBe(1);

    // The page sends exactly the ids it was shown. With the hotel counted on
    // the server side only, this save would answer 409 for ever.
    const saved = await as(admin).put('/admin/activities/featured/order').send({ ids: [seed.activity.id] }).expect(200);
    expect(saved.body).toEqual({ updated: 1 });
    const hotelRow = await ctx.prisma.activity.findUniqueOrThrow({ where: { id: hotel.id }, select: { isFeatured: true, featuredOrder: true } });
    expect(hotelRow).toEqual({ isFeatured: true, featuredOrder: 1 });

    const homepage = await http().get('/catalog/activities?featured=true').expect(200);
    expect(listIds(homepage)).toEqual([seed.activity.id]);
  });

  test('bulk status changes the activities in the list and skips the hotel', async () => {
    const before = await hotelSnapshot(hotel.id);
    const res = await as(admin).post('/admin/bulk/activities/status')
      .send({ activityIds: [hotel.id, seed.activity.id], status: 'INACTIVE' }).expect(201);
    expect(res.body).toEqual({ updated: 1 });
    expect((await ctx.prisma.activity.findUniqueOrThrow({ where: { id: seed.activity.id } })).status).toBe('INACTIVE');
    expect(await hotelSnapshot(hotel.id)).toEqual(before);

    // The way a PENDING hotel must never go live: one bulk "approve".
    await ctx.prisma.activity.update({ where: { id: hotel.id }, data: { status: 'PENDING' } });
    const approve = await as(admin).post('/admin/bulk/activities/status').send({ activityIds: [hotel.id], status: 'ACTIVE' }).expect(201);
    expect(approve.body).toEqual({ updated: 0 });
    expect((await ctx.prisma.activity.findUniqueOrThrow({ where: { id: hotel.id } })).status).toBe('PENDING');
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// Activities keep working
// ═══════════════════════════════════════════════════════════════════════════

describe('a normal activity, with a hotel in the same database', () => {
  test('public: detail, related, availability, booking and likes work as before', async () => {
    const detail = await http().get(`/catalog/activities/${seed.activity.slug}`).expect(200);
    expect(detail.body).toMatchObject({ id: seed.activity.id, slug: seed.activity.slug, titleEn: 'Sample Tour' });
    // The public answer has the keys it had before hotels: the type is not one of them.
    expect(detail.body).not.toHaveProperty('listingType');
    expect(JSON.stringify(detail.body)).not.toContain('listingType');
    const related = await http().get(`/catalog/activities/${seed.activity.slug}/related`).expect(200);
    expect(related.body).toEqual([]);

    const date = futureDate(7);
    const hourly = await http().get(`/availability/hourly/${seed.activity.id}?date=${date}`).expect(200);
    expect(hourly.body.slots.length).toBeGreaterThan(0);
    const calendar = await http().get(`/availability/calendar/${seed.activity.id}?month=${date.slice(0, 7)}`).expect(200);
    expect(calendar.body.days.length).toBeGreaterThan(27);

    // Same numbers as booking-create.int.spec.ts: 2 x 100, fee 5, 10% commission.
    const created = await as(customer).post('/bookings')
      .send({ activityId: seed.activity.id, checkInDate: date, slotTime: '10:00', guests: 2, bookingPhone: '+97455123456' })
      .expect(201);
    const booking = await ctx.prisma.booking.findUniqueOrThrow({ where: { id: created.body.booking.id }, include: { payment: true } });
    expect(booking).toMatchObject({ status: 'PENDING', guests: 2, activityId: seed.activity.id, customerId: customer.id, vendorId: seed.vendor.id });
    expect(Number(booking.totalPrice)).toBe(200);
    expect(Number(booking.serviceFee)).toBe(5);
    expect(Number(booking.commissionAmount)).toBe(20);
    expect(booking.payment).toMatchObject({ status: 'PENDING', bookingId: booking.id });
    expect(Number(booking.payment!.amount)).toBe(205);
    expect(await ctx.prisma.booking.count()).toBe(1);
    expect(await ctx.prisma.payment.count()).toBe(1);

    const liked = await as(customer).post('/customer/likes/toggle').send({ activityId: seed.activity.id }).expect(201);
    expect(liked.body).toEqual({ liked: true });
    const unliked = await as(customer).post('/customer/likes/toggle').send({ activityId: seed.activity.id }).expect(201);
    expect(unliked.body).toEqual({ liked: false });
  });

  test('vendor: read, edit, blocks, special prices, toggle and delete work as before', async () => {
    const id = seed.activity.id;
    const base = `/vendor/activities/${id}`;
    const byId = await as(vendor).get(base).expect(200);
    expect(byId.body.id).toBe(id);
    const bySlug = await as(vendor).get(`/vendor/activities/by-slug/${seed.activity.slug}`).expect(200);
    expect(bySlug.body.id).toBe(id);

    const date = futureDate(20);
    await as(vendor).post(`${base}/blocks`).send({ date }).expect(201);
    const blocks = await as(vendor).get(`${base}/blocks`).expect(200);
    expect(blocks.body).toHaveLength(1);
    await as(vendor).post(`${base}/blocks/bulk-delete`).send({ ids: [blocks.body[0].id] }).expect(201);
    const block = await as(vendor).post(`${base}/blocks`).send({ date }).expect(201);
    await as(vendor).delete(`${base}/blocks/${block.body.id}`).expect(200);
    expect((await as(vendor).get(`${base}/blocks`).expect(200)).body).toEqual([]);

    const price = await as(vendor).post(`${base}/special-prices`).send({ date, price: 150 }).expect(201);
    await as(vendor).post(`${base}/special-prices/bulk`).send({ dates: [futureDate(21), futureDate(22)], price: 160 }).expect(201);
    expect((await as(vendor).get(`${base}/special-prices`).expect(200)).body).toHaveLength(3);
    await as(vendor).delete(`${base}/special-prices/${price.body.id}`).expect(200);

    // ACTIVE -> INACTIVE -> ACTIVE with no bookings, as today.
    expect((await as(vendor).patch(`${base}/toggle`).expect(200)).body).toMatchObject({ id, status: 'INACTIVE' });
    expect((await as(vendor).patch(`${base}/toggle`).expect(200)).body).toMatchObject({ id, status: 'ACTIVE' });

    // Editing an ACTIVE activity sends it back for approval, as today.
    const edited = await as(vendor).patch(base).send({ titleEn: 'Sample Tour Updated' }).expect(200);
    expect(edited.body).toMatchObject({ id, titleEn: 'Sample Tour Updated', status: 'PENDING' });

    const created = await as(vendor).post('/vendor/activities').send(newActivityBody()).expect(201);
    expect(created.body).toMatchObject({ status: 'PENDING', listingType: 'ACTIVITY', vendorId: seed.vendor.id });
    await as(vendor).delete(`/vendor/activities/${created.body.id}`).expect(200);
    expect(await ctx.prisma.activity.findUnique({ where: { id: created.body.id } })).toBeNull();
  });

  test('admin: read, edit, status, featured, blocks and special prices work as before', async () => {
    const id = seed.activity.id;
    const base = `/admin/activities/${id}`;
    expect((await as(admin).get(base).expect(200)).body.id).toBe(id);
    const edited = await as(admin).patch(base).send({ titleEn: 'Sample Tour By Admin', pricePerPerson: 120 }).expect(200);
    expect(edited.body).toMatchObject({ id, titleEn: 'Sample Tour By Admin' });

    expect((await as(admin).patch(`${base}/status`).send({ status: 'INACTIVE' }).expect(200)).body).toMatchObject({ id, status: 'INACTIVE', cancelledBookings: 0 });
    expect((await as(admin).patch(`${base}/status`).send({ status: 'ACTIVE' }).expect(200)).body).toMatchObject({ id, status: 'ACTIVE' });

    expect((await as(admin).patch(`${base}/feature`).expect(200)).body).toMatchObject({ id, isFeatured: true, featuredOrder: 1 });
    expect((await as(admin).delete(`/admin/activities/featured/${id}`).expect(200)).body).toMatchObject({ id, isFeatured: false, featuredOrder: null });

    const date = futureDate(20);
    const block = await as(admin).post(`${base}/blocks`).send({ date }).expect(201);
    expect((await as(admin).get(`${base}/blocks`).expect(200)).body).toHaveLength(1);
    await as(admin).delete(`${base}/blocks/${block.body.id}`).expect(200);
    const price = await as(admin).post(`${base}/special-prices`).send({ date, price: 150 }).expect(201);
    expect((await as(admin).get(`${base}/special-prices`).expect(200)).body).toHaveLength(1);
    await as(admin).delete(`${base}/special-prices/${price.body.id}`).expect(200);
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// Where a hotel is handled like any other listing, on purpose
// ═══════════════════════════════════════════════════════════════════════════

describe('a hotel is a listing of its vendor, its city and its country', () => {
  test('suspending the vendor switches off the hotel together with the activities', async () => {
    const waiting = await seedHotel(seed, { titleEn: 'Waiting Hotel', status: 'PENDING', roomTypes: [{ status: 'PENDING' }] });
    const refused = await seedHotel(seed, { titleEn: 'Refused Hotel', status: 'BLOCKED' });

    const res = await as(admin).patch(`/admin/vendors/${seed.vendor.id}/status`).send({ status: 'SUSPENDED' }).expect(200);
    expect(res.body).toMatchObject({ id: seed.vendor.id, status: 'SUSPENDED' });

    // ACTIVE and PENDING listings go INACTIVE, hotels included. A refused one stays refused.
    const rows = await ctx.prisma.activity.findMany({ select: { id: true, status: true } });
    const statusOf = (id: string) => rows.find((r) => r.id === id)!.status;
    expect({
      activity: statusOf(seed.activity.id), hotel: statusOf(hotel.id), waiting: statusOf(waiting.id), refused: statusOf(refused.id),
    }).toEqual({ activity: 'INACTIVE', hotel: 'INACTIVE', waiting: 'INACTIVE', refused: 'BLOCKED' });

    // Only the hotel row changes: its room types keep their own status.
    const roomTypes = await ctx.prisma.hotelRoomType.findMany({ where: { activityId: { in: [hotel.id, waiting.id] } }, select: { activityId: true, status: true } });
    expect(roomTypes.sort((a, b) => a.status.localeCompare(b.status))).toEqual([
      { activityId: hotel.id, status: 'ACTIVE' },
      { activityId: waiting.id, status: 'PENDING' },
    ]);
  });

  test('deleting the vendor removes the hotel together with the activities and frees its slug', async () => {
    await as(admin).delete(`/admin/vendors/${seed.vendor.id}`).expect(200);

    const rows = await ctx.prisma.activity.findMany({ select: { id: true, status: true, slug: true, deletedAt: true }, orderBy: { listingType: 'asc' } });
    expect(rows.map((r) => ({ id: r.id, status: r.status, slug: r.slug, removed: r.deletedAt !== null }))).toEqual([
      { id: seed.activity.id, status: 'INACTIVE', slug: `deleted-${seed.activity.id}`, removed: true },
      { id: hotel.id, status: 'INACTIVE', slug: `deleted-${hotel.id}`, removed: true },
    ]);
    // The rows of the hotel are kept, as the activity's are.
    expect(await ctx.prisma.hotelDetails.count({ where: { activityId: hotel.id } })).toBe(1);
    expect(await ctx.prisma.hotelRoomType.count({ where: { activityId: hotel.id, deletedAt: null } })).toBe(1);
  });

  test('a city or a country whose only listing is a hotel cannot be deleted', async () => {
    const country = await ctx.prisma.country.create({
      data: { nameEn: 'Oman', nameAr: 'عُمان', isoCode: 'OM', currencyCode: 'OMR', defaultTimezone: 'Asia/Muscat', status: 'ACTIVE' },
    });
    const city = await ctx.prisma.city.create({ data: { countryId: country.id, nameEn: 'Muscat', nameAr: 'مسقط' } });
    const only = await seedHotel(seed, { titleEn: 'Muscat Hotel', countryId: country.id, cityId: city.id });
    expect(await ctx.prisma.activity.count({ where: { cityId: city.id, listingType: 'ACTIVITY' } })).toBe(0);

    // The same refusals as for a city or a country that has an activity.
    const cityRes = await as(admin).delete(`/admin/settings/cities/${city.id}`);
    expect({ status: cityRes.status, message: cityRes.body.message }).toEqual({ status: 404, message: 'Cannot delete city with activities' });
    const countryRes = await as(admin).delete(`/admin/settings/countries/${country.id}`);
    expect({ status: countryRes.status, message: countryRes.body.message })
      .toEqual({ status: 403, message: 'Cannot delete a country that still has active vendors or activities. Remove them first.' });
    expect(await ctx.prisma.city.findUnique({ where: { id: city.id } })).not.toBeNull();
    expect((await ctx.prisma.country.findUniqueOrThrow({ where: { id: country.id } })).deletedAt).toBeNull();
    expect((await ctx.prisma.activity.findUniqueOrThrow({ where: { id: only.id } })).cityId).toBe(city.id);

    // Only the hotel stood in the way: without it both deletes go through.
    await ctx.prisma.activity.delete({ where: { id: only.id } });
    await as(admin).delete(`/admin/settings/cities/${city.id}`).expect(200);
    await as(admin).delete(`/admin/settings/countries/${country.id}`).expect(200);
    expect(await ctx.prisma.city.findUnique({ where: { id: city.id } })).toBeNull();
    expect((await ctx.prisma.country.findUniqueOrThrow({ where: { id: country.id } })).deletedAt).not.toBeNull();
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// GET /admin/notifications/counts
// ═══════════════════════════════════════════════════════════════════════════

describe('GET /admin/notifications/counts', () => {
  const counts = async () => (await as(admin).get('/admin/notifications/counts').expect(200)).body;

  test('nothing waiting: an ACTIVE hotel with an ACTIVE room type counts nowhere', async () => {
    expect(await counts()).toMatchObject({ pendingActivities: 0, pendingHotels: 0, pendingVendors: 0, pendingCoupons: 0, total: 0 });
  });

  test('a PENDING hotel is in pendingHotels, never in pendingActivities', async () => {
    await ctx.prisma.activity.update({ where: { id: hotel.id }, data: { status: 'PENDING' } });
    expect(await counts()).toMatchObject({ pendingActivities: 0, pendingHotels: 1, total: 1 });

    await ctx.prisma.activity.update({ where: { id: seed.activity.id }, data: { status: 'PENDING' } });
    expect(await counts()).toMatchObject({ pendingActivities: 1, pendingHotels: 1, total: 2 });
  });

  test('an ACTIVE hotel with a PENDING room type counts; a removed PENDING room type does not', async () => {
    // The seeded hotel: ACTIVE, one ACTIVE room type. Not counted.
    const waiting = await seedHotel(seed, { titleEn: 'Room Waiting Hotel', roomTypes: [{ status: 'ACTIVE' }, { status: 'PENDING' }] });
    await seedHotel(seed, { titleEn: 'Room Removed Hotel', roomTypes: [{ status: 'ACTIVE' }, { status: 'PENDING', removed: true }] });
    expect(await counts()).toMatchObject({ pendingActivities: 0, pendingHotels: 1 });

    // Once that room type is approved, switched off or refused, the hotel leaves the count.
    for (const status of ['ACTIVE', 'INACTIVE', 'BLOCKED'] as const) {
      await ctx.prisma.hotelRoomType.updateMany({ where: { activityId: waiting.id, sortOrder: 1 }, data: { status } });
      expect({ status, pendingHotels: (await counts()).pendingHotels }).toEqual({ status, pendingHotels: 0 });
    }
  });

  test('a hotel is counted once, and a deleted hotel is not counted', async () => {
    // PENDING itself and two PENDING room types: still one hotel.
    await seedHotel(seed, { titleEn: 'New Hotel', status: 'PENDING', roomTypes: [{ status: 'PENDING' }, { status: 'PENDING' }] });
    await seedHotel(seed, { titleEn: 'Deleted Hotel', status: 'PENDING', deletedAt: new Date(), roomTypes: [{ status: 'PENDING' }] });
    await seedHotel(seed, { titleEn: 'Refused Hotel', status: 'BLOCKED' });
    expect(await counts()).toMatchObject({ pendingActivities: 0, pendingHotels: 1, total: 1 });
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// The Hotels category
// ═══════════════════════════════════════════════════════════════════════════

describe('the Hotels category', () => {
  const hotelsCategory = () => ctx.prisma.category.findUniqueOrThrow({ where: { id: HOTELS_CATEGORY_ID } });
  const snapshot = async () => JSON.parse(JSON.stringify(await hotelsCategory()));

  test('GET /catalog/categories does not return it, at the top level or as a child', async () => {
    const top = await http().get('/catalog/categories').expect(200);
    expect(top.body.map((c: { slug: string }) => c.slug)).toEqual([seed.category.slug]);

    // Written straight to the database: the admin routes refuse this move.
    await ctx.prisma.category.update({ where: { id: HOTELS_CATEGORY_ID }, data: { parentId: seed.category.id } });
    await ctx.prisma.category.create({ data: { nameEn: 'Kayak', nameAr: 'كاياك', slug: 'kayak', parentId: seed.category.id } });
    const nested = await http().get('/catalog/categories').expect(200);
    expect(nested.body).toHaveLength(1);
    expect(nested.body[0].children.map((c: { slug: string }) => c.slug)).toEqual(['kayak']);
    expect(JSON.stringify(nested.body)).not.toContain(HOTELS_CATEGORY_ID);
  });

  test('admin category list still shows it, so its commission can be set', async () => {
    const list = await as(admin).get('/admin/settings/categories').expect(200);
    expect(list.body.map((c: { id: string }) => c.id)).toContain(HOTELS_CATEGORY_ID);
  });

  test('only its commission may be changed', async () => {
    const url = `/admin/settings/categories/${HOTELS_CATEGORY_ID}`;
    await as(admin).patch(url).send({ commissionPct: 12.5 }).expect(200);
    expect(Number((await hotelsCategory()).commissionPct)).toBe(12.5);

    // What the admin page sends on every save: the names and the slug as they are, plus the commission.
    await as(admin).patch(url).send({ ...HOTELS_CATEGORY, commissionPct: 15 }).expect(200);
    expect(await hotelsCategory()).toMatchObject({ ...HOTELS_CATEGORY, parentId: null, image: null });
    expect(Number((await hotelsCategory()).commissionPct)).toBe(15);
    await as(admin).patch(url).send({ ...HOTELS_CATEGORY, commissionPct: null }).expect(200);
    expect((await hotelsCategory()).commissionPct).toBeNull();

    const before = await snapshot();
    const refused: Array<Record<string, unknown>> = [
      { nameEn: 'Stays' },
      { nameAr: 'إقامات' },
      { slug: 'stays' },
      { image: '/hotels.webp' },
      { parentId: seed.category.id },
      { ...HOTELS_CATEGORY, nameEn: 'Hotels', commissionPct: 20 },
    ];
    for (const body of refused) {
      const res = await as(admin).patch(url).send(body);
      expect({ body, status: res.status, errorCode: res.body.errorCode }).toEqual({ body, status: 400, errorCode: 'HOTEL.CATEGORY_LOCKED' });
    }
    expect(await snapshot()).toEqual(before);
  });

  test('it cannot be deleted, with or without hotels in it', async () => {
    const url = `/admin/settings/categories/${HOTELS_CATEGORY_ID}`;
    const withHotel = await as(admin).delete(url);
    expect({ status: withHotel.status, errorCode: withHotel.body.errorCode }).toEqual({ status: 400, errorCode: 'HOTEL.CATEGORY_LOCKED' });

    await ctx.prisma.activity.delete({ where: { id: hotel.id } });
    const empty = await as(admin).delete(url);
    expect({ status: empty.status, errorCode: empty.body.errorCode }).toEqual({ status: 400, errorCode: 'HOTEL.CATEGORY_LOCKED' });
    expect(await hotelsCategory()).toMatchObject(HOTELS_CATEGORY);
  });

  test('it cannot be given children', async () => {
    const created = await as(admin).post('/admin/settings/categories')
      .send({ nameEn: 'Suites', nameAr: 'أجنحة', slug: 'suites', parentId: HOTELS_CATEGORY_ID });
    expect({ status: created.status, errorCode: created.body.errorCode }).toEqual({ status: 400, errorCode: 'HOTEL.CATEGORY_LOCKED' });
    const moved = await as(admin).patch(`/admin/settings/categories/${seed.category.id}`).send({ parentId: HOTELS_CATEGORY_ID });
    expect({ status: moved.status, errorCode: moved.body.errorCode }).toEqual({ status: 400, errorCode: 'HOTEL.CATEGORY_LOCKED' });

    expect(await ctx.prisma.category.count({ where: { parentId: HOTELS_CATEGORY_ID } })).toBe(0);
    expect(await ctx.prisma.category.count()).toBe(2);
  });

  test('other categories are created, edited and deleted as before', async () => {
    const created = await as(admin).post('/admin/settings/categories')
      .send({ nameEn: 'Water Sports', nameAr: 'رياضات مائية', slug: 'water-sports', commissionPct: 8 }).expect(201);
    const child = await as(admin).post('/admin/settings/categories')
      .send({ nameEn: 'Kayak', nameAr: 'كاياك', slug: 'kayak', parentId: created.body.id }).expect(201);
    const renamed = await as(admin).patch(`/admin/settings/categories/${child.body.id}`).send({ nameEn: 'Kayaking', nameAr: 'تجديف' }).expect(200);
    expect(renamed.body).toMatchObject({ nameEn: 'Kayaking', parentId: created.body.id });
    await as(admin).delete(`/admin/settings/categories/${child.body.id}`).expect(200);
    await as(admin).delete(`/admin/settings/categories/${created.body.id}`).expect(200);
    expect(await ctx.prisma.category.count()).toBe(2);
  });

  test('an activity cannot be created in it or moved into it, by a vendor or an admin', async () => {
    const reserved = (res: request.Response) => ({ status: res.status, errorCode: res.body.errorCode });
    const expected = { status: 400, errorCode: 'HOTEL.CATEGORY_RESERVED' };
    const activityBefore = JSON.parse(JSON.stringify(await ctx.prisma.activity.findUniqueOrThrow({ where: { id: seed.activity.id } })));

    expect(reserved(await as(vendor).post('/vendor/activities').send(newActivityBody({ categoryId: HOTELS_CATEGORY_ID })))).toEqual(expected);
    expect(reserved(await as(vendor).post('/vendor/activities').send(newActivityBody({ subCategoryId: HOTELS_CATEGORY_ID })))).toEqual(expected);
    expect(reserved(await as(vendor).patch(`/vendor/activities/${seed.activity.id}`).send({ categoryId: HOTELS_CATEGORY_ID }))).toEqual(expected);
    expect(reserved(await as(vendor).patch(`/vendor/activities/${seed.activity.id}`).send({ subCategoryId: HOTELS_CATEGORY_ID }))).toEqual(expected);
    expect(reserved(await as(admin).patch(`/admin/activities/${seed.activity.id}`).send({ categoryId: HOTELS_CATEGORY_ID }))).toEqual(expected);
    expect(reserved(await as(admin).patch(`/admin/activities/${seed.activity.id}`).send({ subCategoryId: HOTELS_CATEGORY_ID }))).toEqual(expected);

    // Nothing was created and the activity is as it was (still ACTIVE, same category).
    expect(await ctx.prisma.activity.count()).toBe(2);
    expect(JSON.parse(JSON.stringify(await ctx.prisma.activity.findUniqueOrThrow({ where: { id: seed.activity.id } })))).toEqual(activityBefore);
    expect(await ctx.prisma.activity.count({ where: { listingType: 'ACTIVITY', OR: [{ categoryId: HOTELS_CATEGORY_ID }, { subCategoryId: HOTELS_CATEGORY_ID }] } })).toBe(0);

    // The same body with a normal category is accepted.
    await as(vendor).post('/vendor/activities').send(newActivityBody()).expect(201);
  });
});
