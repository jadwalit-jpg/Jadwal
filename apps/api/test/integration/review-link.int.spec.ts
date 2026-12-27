/**
 * The review link without sign-in, against a real DB — ReviewsService
 * (openLink / submitLink / dismissLink / statusForCustomer),
 * ReviewLinkTokenService, and the routes under /reviews/link and /customer
 * with the guard and the pipes of production.
 *
 *   - a token issued for a booking opens and rates that one booking with no
 *     signed-in user; the review is the booking customer's, for the booking's
 *     listing, and its comment waits for approval
 *   - 403 REVIEW.LINK_INVALID: another booking's reference, a tampered,
 *     truncated or garbage token, a closed or non-customer account
 *   - 410 REVIEW.LINK_EXPIRED: more than 30 days after the activity ended
 *     (counted on the Qatar clock, like the booking's end time)
 *   - works until a review exists, then 409 REVIEW.ALREADY_REVIEWED
 *   - 400 REVIEW.NOT_RATEABLE: a cancelled booking, a listing that is not live
 *   - "Don't ask again" from the link stops further asks for that booking
 *   - no token is issued or accepted without UNSUBSCRIBE_TOKEN_SECRET (32
 *     characters or more)
 *   - over HTTP: the link routes need no session and submit is rate limited;
 *     the routes without a token still need a signed-in customer
 *   - My Bookings: GET /customer/review-status
 */
import { Test } from '@nestjs/testing';
import { HttpException, INestApplication, ValidationPipe } from '@nestjs/common';
import { GUARDS_METADATA } from '@nestjs/common/constants';
import { APP_GUARD } from '@nestjs/core';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { ThrottlerModule } from '@nestjs/throttler';
import { Prisma } from '@prisma/client';
import * as cookieParser from 'cookie-parser';
import * as request from 'supertest';
import * as crypto from 'crypto';
import { getTestContext, seedReference } from './_setup';
import { ReviewsService } from '../../src/catalog/reviews.service';
import { ReviewRequestService, SECOND_ASK_AFTER_DAYS, taggedNow } from '../../src/catalog/review-request.service';
import { ReviewLinkTokenService, REVIEW_LINK_VALID_DAYS } from '../../src/catalog/review-link-token.service';
import { ReviewLinkController } from '../../src/catalog/review-link.controller';
import { CustomerInteractionController } from '../../src/catalog/customer-interaction.controller';
import { CatalogController } from '../../src/catalog/catalog.controller';
import { REVIEW_COMMENT_MAX } from '../../src/catalog/review-comment';
import { GOOGLE_REVIEW_URL } from '../../src/common/google-review';
import { RATE_LIMIT_AUTH } from '../../src/common/throttle-config';
import { RealIpThrottlerGuard } from '../../src/common/guards/real-ip-throttler.guard';
import { SanitizePipe } from '../../src/common/pipes/sanitize.pipe';
import { AllExceptionsFilter } from '../../src/common/filters/all-exceptions.filter';
import { ThrottlerExceptionFilter } from '../../src/common/filters/throttler-exception.filter';
import { JwtAuthGuard } from '../../src/auth/guards/jwt-auth.guard';
import { JwtStrategy } from '../../src/auth/strategies/jwt.strategy';
import { IS_PUBLIC_KEY } from '../../src/auth/decorators/public.decorator';
import { PrismaService } from '../../src/prisma/prisma.service';
import { RedisThrottlerStorage } from '../../src/redis/redis-throttler.storage';
import { makeSessionDenylistMock } from '../mocks/auth-deps.mock';

const ctx = getTestContext();

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
/** A real instant, given as Qatar wall-clock time (UTC+3, no daylight saving). */
const qatar = (date: string, time: string) => new Date(`${date}T${time}:00.000+03:00`);
/** A booking time: the Qatar wall clock tagged as UTC, the way the schema stores it. */
const tagged = (date: string, time: string) => new Date(`${date}T${time}:00.000Z`);

// The activity ended at 6 PM Qatar time on 10 Dec; the link is opened the next morning.
const ENDED = tagged('2026-12-10', '18:00');
const NOW = qatar('2026-12-11', '10:00');

// Stands in for UNSUBSCRIBE_TOKEN_SECRET (32 characters or more). Not written
// out in full: the secret scanners read any such text as a real key.
const LINK_SECRET = 'l'.repeat(48);

const INVALID = 'REVIEW.LINK_INVALID';
const EXPIRED = 'REVIEW.LINK_EXPIRED';
const ALREADY_REVIEWED = 'REVIEW.ALREADY_REVIEWED';
const NOT_RATEABLE = 'REVIEW.NOT_RATEABLE';

/** `null` = the secret is not set at all. */
function makeTokens(secret: string | null = LINK_SECRET) {
  return new ReviewLinkTokenService({ get: (k: string) => (k === 'UNSUBSCRIBE_TOKEN_SECRET' ? secret ?? undefined : undefined) } as unknown as ConfigService);
}

function makeServices(tokens: ReviewLinkTokenService = makeTokens()) {
  const prismaSvc = { client: ctx.prisma } as any;
  const notifications = { send: jest.fn().mockResolvedValue(undefined), notifyAdmins: jest.fn() } as any;
  const lock = { withLeaderLock: jest.fn(async (_k: string, _t: number, fn: () => Promise<unknown>) => fn()) } as any;
  const refCache = { get: jest.fn().mockResolvedValue(null), set: jest.fn().mockResolvedValue(undefined) } as any;
  const reviewRequests = new ReviewRequestService(prismaSvc, lock, notifications, tokens);
  return {
    tokens,
    notifications,
    reviewRequests,
    reviews: new ReviewsService(prismaSvc, notifications, reviewRequests, tokens),
    catalog: new CatalogController(prismaSvc, refCache),
  };
}

type Seed = Awaited<ReturnType<typeof seedReference>>;
type BookingOpts = {
  ref?: string;
  endAt?: Date;
  activityId?: string;
  customerId?: string;
  status?: 'PENDING' | 'CONFIRMED' | 'COMPLETED' | 'CANCELLED';
  paymentStatus?: 'SUCCESS' | 'REFUNDED' | 'REFUND_PENDING' | null;
};

/** A booking, COMPLETED and paid unless told otherwise, whose activity ended at `endAt` (wall-clock tagged UTC). */
async function makeBooking(seed: Seed, opts: BookingOpts = {}) {
  const end = opts.endAt ?? ENDED;
  const start = new Date(end.getTime() - 2 * HOUR);
  const payment = opts.paymentStatus === null ? null : await ctx.prisma.payment.create({
    data: { amount: 200, currency: 'QAR', status: opts.paymentStatus ?? 'SUCCESS', method: 'PAY2M', gatewayBasketId: `B-${crypto.randomUUID().slice(0, 8)}`, paidAt: start },
  });
  const booking = await ctx.prisma.booking.create({
    data: {
      ref: opts.ref ?? `JDWL-${crypto.randomUUID().slice(0, 8).toUpperCase()}`, currencyCode: 'QAR', guests: 2, bookingPhone: '+97455123456',
      totalPrice: 195, serviceFee: 5, status: opts.status ?? 'COMPLETED', startDatetime: start, endDatetime: end,
      activityId: opts.activityId ?? seed.activity.id, customerId: opts.customerId ?? seed.customer.id, vendorId: seed.vendor.id,
      paymentId: payment?.id ?? null,
    },
  });
  if (payment) await ctx.prisma.payment.update({ where: { id: payment.id }, data: { bookingId: booking.id } });
  return booking;
}

async function secondActivity(seed: Seed) {
  return ctx.prisma.activity.create({
    data: {
      vendorId: seed.vendor.id, categoryId: seed.category.id, countryId: seed.country.id, cityId: seed.city.id,
      titleEn: 'Second Tour', titleAr: 'جولة ثانية', slug: 'second-tour-' + crypto.randomUUID().slice(0, 6),
      descriptionEn: 'd', descriptionAr: 'و', locationAddress: 'Doha', locationLat: 25.2, locationLng: 51.5,
      bookingType: 'HOURLY', pricingModel: 'PER_PERSON', pricePerPerson: 50, capacity: 10, durationValue: 2,
      checkInTime: '09:00', checkOutTime: '21:00', status: 'ACTIVE',
    },
  });
}

async function anotherCustomer(fullName: string) {
  return ctx.prisma.user.create({
    data: { fullName, email: `c-${crypto.randomUUID().slice(0, 8)}@test.com`, password: 'x', role: 'CUSTOMER', emailVerified: true },
  });
}

/** The call was refused with this HTTP status and error code. */
async function expectRefused(call: Promise<unknown>, status: number, errorCode: string) {
  const err: any = await call.then(() => null, (e) => e);
  expect(err).toBeInstanceOf(HttpException);
  expect(err.getStatus()).toBe(status);
  expect(err.getResponse()).toEqual(expect.objectContaining({ statusCode: status, errorCode, message: expect.any(String) }));
}

/** Open, submit and dismiss are all refused the same way. */
async function expectLinkRefused(reviews: ReviewsService, ref: unknown, token: unknown, status: number, errorCode: string, now: Date = NOW) {
  await expectRefused(reviews.openLink(ref, token, now), status, errorCode);
  await expectRefused(reviews.submitLink(ref, token, { rating: 5, comment: 'Should never be stored.' }, now), status, errorCode);
  await expectRefused(reviews.dismissLink(ref, token, now), status, errorCode);
}

/** No review and no ask-ledger row: the refused calls changed nothing. */
async function expectNothingWritten() {
  expect(await ctx.prisma.review.count()).toBe(0);
  expect(await ctx.prisma.reviewRequest.count()).toBe(0);
}

// ─── HTTP harness: the link routes and the signed-in routes behind the real guard ───
const JWT_SECRET = 'j'.repeat(48);
const http = makeServices();
const jwt = new JwtService({ secret: JWT_SECRET, signOptions: { expiresIn: '15m' } });
/** The session cookie the API sets at sign-in. */
const sessionOf = (user: { id: string; email: string; role: string }) =>
  `Authentication=${jwt.sign({ sub: user.id, email: user.email, role: user.role })}`;

let app: INestApplication;
/** The same routes with the rate limiter of production in front (Redis counters, per IP). */
let throttledApp: INestApplication;

async function makeApp(opts: { throttled: boolean }) {
  const prismaSvc = { client: ctx.prisma } as any;
  const config = { get: (k: string) => (k === 'JWT_SECRET' ? JWT_SECRET : undefined) } as unknown as ConfigService;
  const storage = new RedisThrottlerStorage({ getClient: () => ctx.redis } as any);
  storage.onModuleInit();
  const moduleRef = await Test.createTestingModule({
    // The three tiers of app.module with their defaults; @Throttle on a route overrides "short".
    imports: opts.throttled
      ? [ThrottlerModule.forRoot({
          storage,
          throttlers: [{ name: 'short', ttl: 60_000, limit: 20 }, { name: 'long', ttl: 600_000, limit: 100 }, { name: 'availability', ttl: 60_000, limit: 30 }],
        })]
      : [],
    controllers: [ReviewLinkController, CustomerInteractionController],
    providers: [
      { provide: ReviewsService, useValue: http.reviews },
      { provide: ReviewRequestService, useValue: http.reviewRequests },
      { provide: PrismaService, useValue: prismaSvc },
      { provide: JwtStrategy, useFactory: () => new JwtStrategy(config, prismaSvc, makeSessionDenylistMock() as any) },
      // As in app.module: the rate limiter first, then sign-in on every route that is not @Public().
      ...(opts.throttled ? [{ provide: APP_GUARD, useClass: RealIpThrottlerGuard }] : []),
      { provide: APP_GUARD, useClass: JwtAuthGuard },
    ],
  }).compile();
  const nest = moduleRef.createNestApplication();
  nest.use(cookieParser());
  // Same filters and pipes as main.ts.
  nest.useGlobalFilters(new AllExceptionsFilter(), new ThrottlerExceptionFilter());
  nest.useGlobalPipes(new SanitizePipe());
  nest.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
  await nest.init();
  return nest;
}

beforeAll(async () => {
  await ctx.start();
  app = await makeApp({ throttled: false });
  throttledApp = await makeApp({ throttled: true });
}, 30_000);
beforeEach(async () => { await ctx.reset(); });
afterAll(async () => { await app?.close(); await throttledApp?.close(); await ctx.stop(); });

describe('a token issued for a booking', () => {
  test('opens that booking with no signed-in user, and tells nothing about the account', async () => {
    const svc = makeServices();
    const seed = await seedReference(ctx.prisma);
    await ctx.prisma.user.update({ where: { id: seed.customer.id }, data: { fullName: 'Sara Mohammed', phone: '+97455123456' } });
    const b = await makeBooking(seed, { ref: 'JDWL-AB12CD34' });
    const token = svc.tokens.issue(b.id, b.endDatetime)!;
    // URL-safe, no colon (notification links refuse one), short enough for a link.
    expect(token).toMatch(/^[A-Za-z0-9._-]{60,128}$/);

    const res = await svc.reviews.openLink(b.ref, token, NOW);
    expect(res).toEqual({
      prompt: {
        bookingId: b.id, bookingRef: b.ref, endDate: ENDED.toISOString(),
        activity: { id: seed.activity.id, titleEn: 'Sample Tour', titleAr: 'جولة', slug: seed.activity.slug, coverImage: '/placeholder.webp' },
      },
      alreadyReviewed: false, canReview: true, googleReviewUrl: GOOGLE_REVIEW_URL,
    });
    // The letters after "JDWL-" may come in either case.
    expect((await svc.reviews.openLink('JDWL-ab12cd34', token, NOW)).prompt.bookingId).toBe(b.id);

    // It is not a session: nothing about the account comes back.
    const body = JSON.stringify(res);
    for (const secret of [seed.customer.id, 'customer@test.com', 'Sara', 'Mohammed', '55123456']) {
      expect(body).not.toContain(secret);
    }
    // Opening the link changes nothing.
    await expectNothingWritten();
  });

  test('rates that booking: the review is the booking customer\'s, for its listing; the stars count at once and the comment is PENDING', async () => {
    const svc = makeServices();
    const seed = await seedReference(ctx.prisma);
    const b = await makeBooking(seed);
    const token = svc.tokens.issue(b.id, b.endDatetime)!;

    const res = await svc.reviews.submitLink(b.ref, token, { rating: 4, comment: 'Lovely sunset and a kind guide.' }, NOW);
    expect(res).toEqual({ ok: true, rating: 4, commentStatus: 'PENDING' });

    const rows = await ctx.prisma.review.findMany();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toEqual(expect.objectContaining({
      activityId: seed.activity.id, customerId: seed.customer.id, rating: 4, text: 'Lovely sunset and a kind guide.',
      commentStatus: 'PENDING', commentModeratedAt: null, commentModeratedById: null,
    }));

    // The listing: the stars are in, the words wait for the admin.
    const page: any = await svc.catalog.getActivityBySlug(seed.activity.slug);
    expect(page).toEqual(expect.objectContaining({ avgRating: 4, reviewCount: 1 }));
    expect(page.reviews).toHaveLength(1);
    expect(page.reviews[0]).toEqual(expect.objectContaining({ rating: 4, text: null, customer: { displayName: 'Test C.' } }));
    expect(JSON.stringify(page)).not.toContain('Lovely sunset');
    // The vendor hears about it like about any other review.
    expect(svc.notifications.send).toHaveBeenCalledTimes(1);
    expect(svc.notifications.send).toHaveBeenCalledWith(expect.objectContaining({ userId: seed.vendorUser.id, type: 'REVIEW_RECEIVED' }));
  });

  test('stars only is enough; a comment is cleaned and flagged like one sent signed in', async () => {
    const svc = makeServices();
    const seed = await seedReference(ctx.prisma);
    const other = await secondActivity(seed);
    const b1 = await makeBooking(seed);
    const b2 = await makeBooking(seed, { activityId: other.id });

    const starsOnly = await svc.reviews.submitLink(b1.ref, svc.tokens.issue(b1.id, b1.endDatetime), { rating: 5 }, NOW);
    expect(starsOnly).toEqual({ ok: true, rating: 5, commentStatus: null });
    expect(await ctx.prisma.review.findFirstOrThrow({ where: { activityId: seed.activity.id } })).toEqual(
      expect.objectContaining({ customerId: seed.customer.id, rating: 5, text: null, commentStatus: null }),
    );

    const flagged = await svc.reviews.submitLink(b2.ref, svc.tokens.issue(b2.id, b2.endDatetime), { rating: 3, comment: '  Call 55123456 or see www.example.com  ' }, NOW);
    expect(flagged).toEqual({ ok: true, rating: 3, commentStatus: 'PENDING' });
    expect(await ctx.prisma.review.findFirstOrThrow({ where: { activityId: other.id } })).toEqual(
      expect.objectContaining({ customerId: seed.customer.id, rating: 3, text: 'Call 55123456 or see www.example.com', commentStatus: 'PENDING' }),
    );
  });

  test('a comment longer than 500 characters is refused (400 REVIEW.COMMENT_TOO_LONG), nothing is stored, and the link still works', async () => {
    const svc = makeServices();
    const seed = await seedReference(ctx.prisma);
    const b = await makeBooking(seed);
    const token = svc.tokens.issue(b.id, b.endDatetime)!;

    await expectRefused(svc.reviews.submitLink(b.ref, token, { rating: 5, comment: 'a'.repeat(REVIEW_COMMENT_MAX + 1) }, NOW), 400, 'REVIEW.COMMENT_TOO_LONG');
    expect(await ctx.prisma.review.count()).toBe(0);

    // The customer shortens the comment and sends again.
    expect(await svc.reviews.submitLink(b.ref, token, { rating: 5, comment: 'a'.repeat(REVIEW_COMMENT_MAX) }, NOW)).toEqual({ ok: true, rating: 5, commentStatus: 'PENDING' });
    expect(await ctx.prisma.review.count()).toBe(1);
  });

  test('the token from the ask email rates the booking, and the review closes the asks: no reminder follows', async () => {
    const svc = makeServices();
    const seed = await seedReference(ctx.prisma);
    const b = await makeBooking(seed);
    expect((await svc.reviewRequests.run(NOW)).firstAsks).toBe(1);
    const [mail] = await ctx.prisma.emailOutbox.findMany({ where: { bookingId: b.id } });
    const token = (mail.payload as any).reviewToken as string;
    // The in-app notification carries the same link.
    expect(svc.notifications.send.mock.calls[0][0].link).toBe(`/review/${b.ref}?t=${token}`);

    expect(await svc.reviews.submitLink(b.ref, token, { rating: 5 }, new Date(NOW.getTime() + HOUR))).toEqual({ ok: true, rating: 5, commentStatus: null });
    expect((await ctx.prisma.reviewRequest.findUniqueOrThrow({ where: { bookingId: b.id } })).reviewedAt).toBeInstanceOf(Date);
    expect(await svc.reviewRequests.nextPromptFor(seed.customer.id)).toBeNull();

    const later = await svc.reviewRequests.run(new Date(NOW.getTime() + SECOND_ASK_AFTER_DAYS * DAY));
    expect(later).toEqual(expect.objectContaining({ firstAsks: 0, secondAsks: 0 }));
    expect(await ctx.prisma.emailOutbox.count({ where: { bookingId: b.id } })).toBe(1);
  });
});

describe('only the booking it was issued for', () => {
  test('the same token with another booking\'s reference is refused (403 REVIEW.LINK_INVALID)', async () => {
    const svc = makeServices();
    const seed = await seedReference(ctx.prisma);
    const other = await secondActivity(seed);
    const stranger = await anotherCustomer('Khalid Hassan');
    const mine = await makeBooking(seed);
    const sameCustomer = await makeBooking(seed, { activityId: other.id });
    const otherCustomer = await makeBooking(seed, { customerId: stranger.id });
    const token = svc.tokens.issue(mine.id, mine.endDatetime)!;

    for (const b of [sameCustomer, otherCustomer]) {
      await expectLinkRefused(svc.reviews, b.ref, token, 403, INVALID);
    }
    await expectNothingWritten();

    // Each booking's own token opens it.
    for (const b of [mine, sameCustomer, otherCustomer]) {
      const own = svc.tokens.issue(b.id, b.endDatetime)!;
      expect((await svc.reviews.openLink(b.ref, own, NOW)).prompt.bookingId).toBe(b.id);
    }
  });

  test('a reference that is not a booking reference, or is not this booking\'s, is refused the same way', async () => {
    const svc = makeServices();
    const seed = await seedReference(ctx.prisma);
    const b = await makeBooking(seed);
    const token = svc.tokens.issue(b.id, b.endDatetime)!;
    for (const ref of ['', 'JDWL-', 'ABC-12345678', `${b.ref}/../x`, 'JDWL-DOESNOTEXIST', b.id, undefined, null, 12345]) {
      await expectLinkRefused(svc.reviews, ref, token, 403, INVALID);
    }
    await expectNothingWritten();
  });

  test('a token for a booking that does not exist is refused', async () => {
    const svc = makeServices();
    const seed = await seedReference(ctx.prisma);
    const b = await makeBooking(seed);
    const token = svc.tokens.issue(crypto.randomUUID(), ENDED)!;
    expect(svc.tokens.verify(token).ok).toBe(true); // well signed, but for nothing
    await expectLinkRefused(svc.reviews, b.ref, token, 403, INVALID);
    await expectNothingWritten();
  });
});

type TokenParts = { token: string; id: string; exp: string; sig: string };
const partsOf = (token: string): TokenParts => {
  const [, id, exp, sig] = token.split('.');
  return { token, id, exp, sig };
};
const otherChar = (ch: string) => (ch === 'A' ? 'B' : 'A');
/** Builds the bad token from this booking's token, another booking's token, and the booking itself. */
type Tamper = (mine: TokenParts, theirs: TokenParts, booking: { id: string; endDatetime: Date }) => unknown;

describe('a tampered token is refused (403 REVIEW.LINK_INVALID)', () => {
  test.each<[string, Tamper]>([
    ['the booking id changed to another booking\'s, signature kept', (m, t) => `v1.${t.id}.${m.exp}.${m.sig}`],
    ['one character of the booking id changed', (m) => `v1.${otherChar(m.id[0])}${m.id.slice(1)}.${m.exp}.${m.sig}`],
    ['the expiry moved a year later, signature kept', (m) => `v1.${m.id}.${(parseInt(m.exp, 36) + 365 * 86_400).toString(36)}.${m.sig}`],
    ['the expiry moved by one second, signature kept', (m) => `v1.${m.id}.${(parseInt(m.exp, 36) + 1).toString(36)}.${m.sig}`],
    ['one character of the signature changed', (m) => `v1.${m.id}.${m.exp}.${otherChar(m.sig[0])}${m.sig.slice(1)}`],
    ['the signature of another booking\'s token', (m, t) => `v1.${m.id}.${m.exp}.${t.sig}`],
    ['signed with another secret', (_m, _t, b) => makeTokens('another-secret-of-at-least-32-characters!').issue(b.id, b.endDatetime)],
    ['signed with the secret itself instead of the review-link key', (m) => `v1.${m.id}.${m.exp}.${crypto.createHmac('sha256', LINK_SECRET).update(`v1.${m.id}.${m.exp}`).digest('base64url')}`],
    ['truncated by one character', (m) => m.token.slice(0, -1)],
    ['truncated to half', (m) => m.token.slice(0, Math.floor(m.token.length / 2))],
    ['the signature cut off', (m) => `v1.${m.id}.${m.exp}`],
    ['the signature empty', (m) => `v1.${m.id}.${m.exp}.`],
    ['one character added at the end', (m) => `${m.token}A`],
    ['another version in front', (m) => m.token.replace(/^v1\./, 'v2.')],
    ['the right shape with made-up parts', () => `v1.${'A'.repeat(22)}.zzzzzz.${'A'.repeat(43)}`],
    ['garbage', () => 'garbage'],
    ['an empty string', () => ''],
    ['longer than any token', () => 'A'.repeat(300)],
    ['missing (undefined)', () => undefined],
    ['null', () => null],
    ['a number', () => 12345],
    ['an object', (m) => ({ token: m.token })],
    ['a list holding the real token', (m) => [m.token]],
  ])('%s', async (_label, tamper) => {
    const svc = makeServices();
    const seed = await seedReference(ctx.prisma);
    const other = await secondActivity(seed);
    const b = await makeBooking(seed);
    const b2 = await makeBooking(seed, { activityId: other.id });
    const mine = partsOf(svc.tokens.issue(b.id, b.endDatetime)!);
    const theirs = partsOf(svc.tokens.issue(b2.id, b2.endDatetime)!);
    const bad = tamper(mine, theirs, b);
    expect(bad).not.toBe(mine.token);
    expect(bad).not.toBe(theirs.token);

    // Refused for the booking it was made for and for the one it was changed towards.
    await expectLinkRefused(svc.reviews, b.ref, bad, 403, INVALID);
    await expectLinkRefused(svc.reviews, b2.ref, bad, 403, INVALID);
    await expectNothingWritten();
    // The untouched token still opens its booking.
    expect((await svc.reviews.openLink(b.ref, mine.token, NOW)).canReview).toBe(true);
  });
});

describe('expiry: 30 days after the activity ended', () => {
  // Ended 6 PM on 10 Dec, so the link is good until 6 PM on 9 Jan, Qatar time.
  const lastMinute = qatar('2027-01-09', '18:00');
  const minuteAfter = qatar('2027-01-09', '18:01');

  test('works until 30 days after the end, to the minute, and is refused after that (410 REVIEW.LINK_EXPIRED)', async () => {
    const svc = makeServices();
    const seed = await seedReference(ctx.prisma);
    const b = await makeBooking(seed);
    const token = svc.tokens.issue(b.id, b.endDatetime)!;
    expect(REVIEW_LINK_VALID_DAYS).toBe(30);
    expect(svc.tokens.verify(token)).toEqual({ ok: true, bookingId: b.id, expiresAt: new Date(ENDED.getTime() + 30 * DAY) });

    for (const at of [NOW, qatar('2026-12-25', '12:00'), qatar('2027-01-09', '17:59'), lastMinute]) {
      expect((await svc.reviews.openLink(b.ref, token, at)).canReview).toBe(true);
    }
    // 6:01 PM in Qatar is 15:01 UTC: the 30 days are counted on the Qatar clock, like the booking's end time.
    expect(minuteAfter.toISOString()).toBe('2027-01-09T15:01:00.000Z');
    for (const at of [minuteAfter, qatar('2027-01-10', '09:00'), qatar('2027-06-01', '12:00')]) {
      await expectLinkRefused(svc.reviews, b.ref, token, 410, EXPIRED, at);
    }
    await expectNothingWritten();
  });

  test('a review sent in the last minute is accepted; one minute later it is not', async () => {
    const svc = makeServices();
    const seed = await seedReference(ctx.prisma);
    const other = await secondActivity(seed);
    const b1 = await makeBooking(seed);
    const b2 = await makeBooking(seed, { activityId: other.id });

    expect(await svc.reviews.submitLink(b1.ref, svc.tokens.issue(b1.id, b1.endDatetime), { rating: 5 }, lastMinute)).toEqual({ ok: true, rating: 5, commentStatus: null });
    await expectRefused(svc.reviews.submitLink(b2.ref, svc.tokens.issue(b2.id, b2.endDatetime), { rating: 5 }, minuteAfter), 410, EXPIRED);
    expect((await ctx.prisma.review.findMany()).map((r) => r.activityId)).toEqual([seed.activity.id]);
  });

  test('a token issued for an activity that ended more than 30 days ago is expired from the start', async () => {
    const svc = makeServices();
    const seed = await seedReference(ctx.prisma);
    const b = await makeBooking(seed, { endAt: tagged('2026-11-10', '09:59') }); // 31 days and a minute before NOW
    const token = svc.tokens.issue(b.id, b.endDatetime)!;
    await expectLinkRefused(svc.reviews, b.ref, token, 410, EXPIRED);
    await expectNothingWritten();
  });

  test('the expiry is signed into the token: moving the booking later does not extend the link', async () => {
    const svc = makeServices();
    const seed = await seedReference(ctx.prisma);
    const b = await makeBooking(seed);
    const token = svc.tokens.issue(b.id, b.endDatetime)!;
    await ctx.prisma.booking.update({ where: { id: b.id }, data: { endDatetime: new Date(ENDED.getTime() + 20 * DAY) } });

    expect((await svc.reviews.openLink(b.ref, token, lastMinute)).canReview).toBe(true);
    await expectLinkRefused(svc.reviews, b.ref, token, 410, EXPIRED, minuteAfter);
    await expectNothingWritten();
  });

  test('the booking\'s own end counts too: moved earlier, the link expires 30 days after the new end', async () => {
    const svc = makeServices();
    const seed = await seedReference(ctx.prisma);
    const b = await makeBooking(seed);
    const token = svc.tokens.issue(b.id, b.endDatetime)!;
    await ctx.prisma.booking.update({ where: { id: b.id }, data: { endDatetime: tagged('2026-11-30', '18:00') } });

    expect((await svc.reviews.openLink(b.ref, token, qatar('2026-12-30', '18:00'))).canReview).toBe(true);
    // The token itself would run until 9 Jan.
    expect((svc.tokens.verify(token) as { expiresAt: Date }).expiresAt.getTime()).toBeGreaterThan(taggedNow(qatar('2026-12-30', '18:01')).getTime());
    await expectLinkRefused(svc.reviews, b.ref, token, 410, EXPIRED, qatar('2026-12-30', '18:01'));
    await expectNothingWritten();
  });
});

describe('the link works until a review is submitted', () => {
  test('a second submit is refused (409 REVIEW.ALREADY_REVIEWED) and open then reports alreadyReviewed', async () => {
    const svc = makeServices();
    const seed = await seedReference(ctx.prisma);
    const b = await makeBooking(seed);
    const token = svc.tokens.issue(b.id, b.endDatetime)!;
    expect(await svc.reviews.openLink(b.ref, token, NOW)).toEqual(expect.objectContaining({ alreadyReviewed: false, canReview: true }));

    await svc.reviews.submitLink(b.ref, token, { rating: 2, comment: 'First and only.' }, NOW);
    await expectRefused(svc.reviews.submitLink(b.ref, token, { rating: 5, comment: 'Changed my mind.' }, NOW), 409, ALREADY_REVIEWED);
    await expectRefused(svc.reviews.submitLink(b.ref, token, { rating: 5 }, new Date(NOW.getTime() + 5 * DAY)), 409, ALREADY_REVIEWED);

    // The first review stands as sent: a customer cannot edit it.
    const rows = await ctx.prisma.review.findMany();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toEqual(expect.objectContaining({ rating: 2, text: 'First and only.', commentStatus: 'PENDING' }));

    const reopened = await svc.reviews.openLink(b.ref, token, NOW);
    expect(reopened).toEqual(expect.objectContaining({ alreadyReviewed: true, canReview: false }));
    expect(reopened.prompt.bookingId).toBe(b.id);
  });

  test('a review written signed in closes the link as well', async () => {
    const svc = makeServices();
    const seed = await seedReference(ctx.prisma);
    const b = await makeBooking(seed);
    const token = svc.tokens.issue(b.id, b.endDatetime)!;
    await svc.reviews.create(seed.customer.id, { activityId: seed.activity.id, rating: 4 });

    await expectRefused(svc.reviews.submitLink(b.ref, token, { rating: 1 }, NOW), 409, ALREADY_REVIEWED);
    expect(await svc.reviews.openLink(b.ref, token, NOW)).toEqual(expect.objectContaining({ alreadyReviewed: true, canReview: false }));
    expect((await ctx.prisma.review.findMany()).map((r) => r.rating)).toEqual([4]);
  });

  test('the link stays used after an admin deletes the review: it cannot rate again; signed in, the customer still can', async () => {
    const svc = makeServices();
    const seed = await seedReference(ctx.prisma);
    const b = await makeBooking(seed);
    expect((await svc.reviewRequests.run(NOW)).firstAsks).toBe(1);
    const [mail] = await ctx.prisma.emailOutbox.findMany({ where: { bookingId: b.id } });
    const token = (mail.payload as any).reviewToken as string;
    const after = new Date(NOW.getTime() + HOUR);

    await svc.reviews.submitLink(b.ref, token, { rating: 1, comment: 'Not for the public.' }, after);
    // Admin -> Reviews -> Delete removes the row.
    await ctx.prisma.review.deleteMany({ where: { customerId: seed.customer.id } });

    await expectRefused(svc.reviews.submitLink(b.ref, token, { rating: 1, comment: 'Again.' }, after), 409, ALREADY_REVIEWED);
    expect(await svc.reviews.openLink(b.ref, token, after)).toEqual(expect.objectContaining({ alreadyReviewed: true, canReview: false }));
    expect(await ctx.prisma.review.count()).toBe(0);

    // Signed in, the usual rules apply: with no review left, the customer may write one.
    await svc.reviews.create(seed.customer.id, { activityId: seed.activity.id, rating: 4 });
    expect((await ctx.prisma.review.findMany()).map((r) => r.rating)).toEqual([4]);
  });

  test('one review per customer and listing: the link of a second booking of the same listing is closed by the first review', async () => {
    const svc = makeServices();
    const seed = await seedReference(ctx.prisma);
    const first = await makeBooking(seed, { endAt: tagged('2026-12-03', '18:00') });
    const second = await makeBooking(seed);
    await svc.reviews.submitLink(first.ref, svc.tokens.issue(first.id, first.endDatetime), { rating: 5 }, NOW);

    const token2 = svc.tokens.issue(second.id, second.endDatetime)!;
    await expectRefused(svc.reviews.submitLink(second.ref, token2, { rating: 1 }, NOW), 409, ALREADY_REVIEWED);
    expect(await svc.reviews.openLink(second.ref, token2, NOW)).toEqual(expect.objectContaining({ alreadyReviewed: true, canReview: false }));
    expect(await ctx.prisma.review.count()).toBe(1);
  });

  test('two submits at the same moment create one review: one is accepted, the other gets the 409', async () => {
    const svc = makeServices();
    const seed = await seedReference(ctx.prisma);
    const b = await makeBooking(seed);
    const token = svc.tokens.issue(b.id, b.endDatetime)!;

    const results = await Promise.allSettled([
      svc.reviews.submitLink(b.ref, token, { rating: 5, comment: 'Sent twice.' }, NOW),
      svc.reviews.submitLink(b.ref, token, { rating: 5, comment: 'Sent twice.' }, NOW),
    ]);
    const accepted = results.filter((r) => r.status === 'fulfilled');
    const refused = results.filter((r): r is PromiseRejectedResult => r.status === 'rejected');
    expect(accepted).toHaveLength(1);
    expect(refused).toHaveLength(1);
    await expectRefused(Promise.reject(refused[0].reason), 409, ALREADY_REVIEWED);
    expect(await ctx.prisma.review.count()).toBe(1);
    expect(svc.notifications.send).toHaveBeenCalledTimes(1);
  });
});

describe('a booking that cannot be rated (400 REVIEW.NOT_RATEABLE)', () => {
  test.each<[string, BookingOpts]>([
    ['cancelled', { status: 'CANCELLED', paymentStatus: null }],
    ['cancelled and refunded', { status: 'CANCELLED', paymentStatus: 'REFUNDED' }],
    ['cancelled, the refund not decided yet', { status: 'CANCELLED', paymentStatus: 'REFUND_PENDING' }],
    ['never paid (still pending)', { status: 'PENDING', paymentStatus: null }],
  ])('a booking that is %s: open says it cannot be rated and submit is refused', async (_label, opts) => {
    const svc = makeServices();
    const seed = await seedReference(ctx.prisma);
    const b = await makeBooking(seed, opts);
    const token = svc.tokens.issue(b.id, b.endDatetime)!;

    const opened = await svc.reviews.openLink(b.ref, token, NOW);
    expect(opened).toEqual(expect.objectContaining({ canReview: false, alreadyReviewed: false }));
    expect(opened.prompt.bookingId).toBe(b.id);
    await expectRefused(svc.reviews.submitLink(b.ref, token, { rating: 5, comment: 'Should never be stored.' }, NOW), 400, NOT_RATEABLE);
    expect(await ctx.prisma.review.count()).toBe(0);
  });

  test('the link rates its own booking only: a cancelled booking\'s link is refused even when the customer finished the same listing another day', async () => {
    const svc = makeServices();
    const seed = await seedReference(ctx.prisma);
    const finished = await makeBooking(seed, { endAt: tagged('2026-12-03', '18:00') });
    const cancelled = await makeBooking(seed, { status: 'CANCELLED', paymentStatus: 'REFUNDED' });

    await expectRefused(svc.reviews.submitLink(cancelled.ref, svc.tokens.issue(cancelled.id, cancelled.endDatetime), { rating: 1 }, NOW), 400, NOT_RATEABLE);
    expect(await ctx.prisma.review.count()).toBe(0);
    // The finished booking's own link still rates the listing.
    expect(await svc.reviews.submitLink(finished.ref, svc.tokens.issue(finished.id, finished.endDatetime), { rating: 5 }, NOW)).toEqual({ ok: true, rating: 5, commentStatus: null });
  });

  test.each<[string, Prisma.ActivityUpdateInput]>([
    ['switched off', { status: 'INACTIVE' }],
    ['blocked', { status: 'BLOCKED' }],
    ['waiting for approval', { status: 'PENDING' }],
    ['deleted', { deletedAt: new Date('2026-12-11T00:00:00.000Z') }],
  ])('a listing that is %s: open says it cannot be rated and submit is refused; live again, the same link works', async (_label, change) => {
    const svc = makeServices();
    const seed = await seedReference(ctx.prisma);
    const b = await makeBooking(seed);
    const token = svc.tokens.issue(b.id, b.endDatetime)!;
    await ctx.prisma.activity.update({ where: { id: seed.activity.id }, data: change });

    expect(await svc.reviews.openLink(b.ref, token, NOW)).toEqual(expect.objectContaining({ canReview: false, alreadyReviewed: false }));
    await expectRefused(svc.reviews.submitLink(b.ref, token, { rating: 5, comment: 'Should never be stored.' }, NOW), 400, NOT_RATEABLE);
    expect(await ctx.prisma.review.count()).toBe(0);

    await ctx.prisma.activity.update({ where: { id: seed.activity.id }, data: { status: 'ACTIVE', deletedAt: null } });
    expect(await svc.reviews.openLink(b.ref, token, NOW)).toEqual(expect.objectContaining({ canReview: true }));
    expect(await svc.reviews.submitLink(b.ref, token, { rating: 4 }, NOW)).toEqual({ ok: true, rating: 4, commentStatus: null });
  });
});

describe('the account behind the booking', () => {
  test.each<[string, Prisma.UserUpdateInput]>([
    ['was deleted', { deletedAt: new Date('2026-12-11T00:00:00.000Z') }],
    ['was deactivated', { isDeactivated: true }],
    ['is now a vendor', { role: 'VENDOR' }],
    ['is now an admin', { role: 'ADMIN' }],
  ])('a customer who %s: the link is refused (403 REVIEW.LINK_INVALID)', async (_label, change) => {
    const svc = makeServices();
    const seed = await seedReference(ctx.prisma);
    const b = await makeBooking(seed);
    const token = svc.tokens.issue(b.id, b.endDatetime)!;
    // Fine while the account is a normal customer account.
    expect((await svc.reviews.openLink(b.ref, token, NOW)).canReview).toBe(true);

    await ctx.prisma.user.update({ where: { id: seed.customer.id }, data: change });
    await expectLinkRefused(svc.reviews, b.ref, token, 403, INVALID);
    await expectNothingWritten();
  });
});

describe('"Don\'t ask again" from the link', () => {
  test('after the first ask: no reminder and no pop-up for that booking any more', async () => {
    const svc = makeServices();
    const seed = await seedReference(ctx.prisma);
    const b = await makeBooking(seed);
    expect((await svc.reviewRequests.run(NOW)).firstAsks).toBe(1);
    const [mail] = await ctx.prisma.emailOutbox.findMany({ where: { bookingId: b.id } });
    const token = (mail.payload as any).reviewToken as string;
    expect((await svc.reviewRequests.nextPromptFor(seed.customer.id))?.bookingId).toBe(b.id);

    const at = new Date(NOW.getTime() + HOUR);
    expect(await svc.reviews.dismissLink(b.ref, token, at)).toEqual({ ok: true });
    const row = await ctx.prisma.reviewRequest.findUniqueOrThrow({ where: { bookingId: b.id } });
    expect(row.optedOutAt!.getTime()).toBe(at.getTime());
    expect(await svc.reviewRequests.nextPromptFor(seed.customer.id)).toBeNull();

    for (const days of [SECOND_ASK_AFTER_DAYS, SECOND_ASK_AFTER_DAYS + 1, 10]) {
      expect(await svc.reviewRequests.run(new Date(NOW.getTime() + days * DAY))).toEqual(expect.objectContaining({ firstAsks: 0, secondAsks: 0 }));
    }
    expect(await ctx.prisma.emailOutbox.count()).toBe(1);
    expect(svc.notifications.send).toHaveBeenCalledTimes(1);
    expect((await ctx.prisma.reviewRequest.findUniqueOrThrow({ where: { bookingId: b.id } })).secondAskedAt).toBeNull();
  });

  test('before any ask: that booking is never asked about; the customer\'s other booking still is', async () => {
    const svc = makeServices();
    const seed = await seedReference(ctx.prisma);
    const other = await secondActivity(seed);
    const b = await makeBooking(seed);
    const b2 = await makeBooking(seed, { activityId: other.id });

    // Half an hour after the end, before the first ask is due.
    const at = qatar('2026-12-10', '18:30');
    expect(await svc.reviews.dismissLink(b.ref, svc.tokens.issue(b.id, b.endDatetime), at)).toEqual({ ok: true });
    expect(await ctx.prisma.reviewRequest.findUniqueOrThrow({ where: { bookingId: b.id } })).toEqual(
      expect.objectContaining({ customerId: seed.customer.id, activityId: seed.activity.id, optedOutAt: at, firstAskedAt: null }),
    );

    expect((await svc.reviewRequests.run(NOW)).firstAsks).toBe(1);
    expect(await ctx.prisma.emailOutbox.count({ where: { bookingId: b.id } })).toBe(0);
    expect(await ctx.prisma.emailOutbox.count({ where: { bookingId: b2.id } })).toBe(1);
    expect(svc.notifications.send).toHaveBeenCalledTimes(1);
    expect(svc.notifications.send.mock.calls[0][0].link).toContain(`/review/${b2.ref}`);
    // Nothing later either.
    expect(await svc.reviewRequests.run(new Date(NOW.getTime() + SECOND_ASK_AFTER_DAYS * DAY))).toEqual(expect.objectContaining({ firstAsks: 0, secondAsks: 1 }));
    expect(await ctx.prisma.emailOutbox.count({ where: { bookingId: b.id } })).toBe(0);
  });

  test('it only stops the asks: the same link still rates the booking afterwards', async () => {
    const svc = makeServices();
    const seed = await seedReference(ctx.prisma);
    const b = await makeBooking(seed);
    const token = svc.tokens.issue(b.id, b.endDatetime)!;
    await svc.reviews.dismissLink(b.ref, token, NOW);

    expect(await svc.reviews.openLink(b.ref, token, NOW)).toEqual(expect.objectContaining({ canReview: true, alreadyReviewed: false }));
    expect(await svc.reviews.submitLink(b.ref, token, { rating: 5 }, NOW)).toEqual({ ok: true, rating: 5, commentStatus: null });
    expect(await ctx.prisma.review.count()).toBe(1);
  });
});

describe('without the signing secret', () => {
  test.each<[string, string | null]>([
    ['missing', null],
    ['empty', ''],
    ['shorter than 32 characters', 'x'.repeat(31)],
    ['31 characters with spaces around', ` ${'x'.repeat(31)} `],
  ])('UNSUBSCRIBE_TOKEN_SECRET %s: no token is issued and none is accepted', async (_label, secret) => {
    const on = makeServices();
    const off = makeServices(makeTokens(secret));
    const seed = await seedReference(ctx.prisma);
    const b = await makeBooking(seed);

    expect(off.tokens.issue(b.id, b.endDatetime)).toBeNull();
    // A token that is good where the secret is set.
    const token = on.tokens.issue(b.id, b.endDatetime)!;
    expect(off.tokens.verify(token)).toEqual({ ok: false, reason: 'disabled' });
    await expectLinkRefused(off.reviews, b.ref, token, 403, INVALID);
    await expectLinkRefused(off.reviews, b.ref, null, 403, INVALID);
    await expectNothingWritten();
    expect((await on.reviews.openLink(b.ref, token, NOW)).canReview).toBe(true);
  });

  test('32 characters is enough; a token is good only for the secret that signed it; nothing is signed for something that is not a booking id', () => {
    const a = makeTokens('a'.repeat(32));
    const z = makeTokens('z'.repeat(32));
    const bookingId = crypto.randomUUID();
    const token = a.issue(bookingId, ENDED)!;
    expect(a.verify(token)).toEqual({ ok: true, bookingId, expiresAt: new Date(ENDED.getTime() + REVIEW_LINK_VALID_DAYS * DAY) });
    expect(z.verify(token)).toEqual({ ok: false, reason: 'bad_signature' });
    expect(a.issue('not-a-booking-id', ENDED)).toBeNull();
  });
});

describe('over HTTP, with the guard and the pipes of production', () => {
  const server = () => request(app.getHttpServer());
  const post = (path: string, body: unknown) => server().post(path).send(body as object);
  /** These routes take the real clock: an activity that ended this many hours ago. */
  const endedHoursAgo = (hours: number) => new Date(taggedNow(new Date()).getTime() - hours * HOUR);
  const tokenOf = (b: { id: string; endDatetime: Date }) => http.tokens.issue(b.id, b.endDatetime)!;

  test('open, submit and dismiss answer with no session at all (200)', async () => {
    const seed = await seedReference(ctx.prisma);
    const other = await secondActivity(seed);
    const b = await makeBooking(seed, { endAt: endedHoursAgo(5) });
    const b2 = await makeBooking(seed, { endAt: endedHoursAgo(5), activityId: other.id });
    const token = tokenOf(b);

    const opened = await post('/reviews/link/open', { ref: b.ref, token });
    expect(opened.status).toBe(200);
    expect(opened.body).toEqual({
      prompt: {
        bookingId: b.id, bookingRef: b.ref, endDate: b.endDatetime.toISOString(),
        activity: { id: seed.activity.id, titleEn: 'Sample Tour', titleAr: 'جولة', slug: seed.activity.slug, coverImage: '/placeholder.webp' },
      },
      alreadyReviewed: false, canReview: true, googleReviewUrl: GOOGLE_REVIEW_URL,
    });
    // The link starts no session either.
    expect(opened.headers['set-cookie']).toBeUndefined();

    const sent = await post('/reviews/link/submit', { ref: b.ref, token, rating: 5, comment: 'Great day out.' });
    expect(sent.status).toBe(200);
    expect(sent.body).toEqual({ ok: true, rating: 5, commentStatus: 'PENDING' });
    expect(sent.headers['set-cookie']).toBeUndefined();
    expect(await ctx.prisma.review.findFirstOrThrow()).toEqual(expect.objectContaining({
      customerId: seed.customer.id, activityId: seed.activity.id, rating: 5, text: 'Great day out.', commentStatus: 'PENDING',
    }));
    const reopened = await post('/reviews/link/open', { ref: b.ref, token });
    expect(reopened.body).toEqual(expect.objectContaining({ alreadyReviewed: true, canReview: false }));

    const dismissed = await post('/reviews/link/dismiss', { ref: b2.ref, token: tokenOf(b2) });
    expect(dismissed.status).toBe(200);
    expect(dismissed.body).toEqual({ ok: true });
    expect((await ctx.prisma.reviewRequest.findUniqueOrThrow({ where: { bookingId: b2.id } })).optedOutAt).toBeInstanceOf(Date);
  });

  test('the DTO refuses a bad rating, a long comment and any field beyond ref, token, rating, comment (400); nothing is stored', async () => {
    const seed = await seedReference(ctx.prisma);
    const other = await secondActivity(seed);
    const stranger = await anotherCustomer('Khalid Hassan');
    const b = await makeBooking(seed, { endAt: endedHoursAgo(5) });
    const token = tokenOf(b);
    const ok = { ref: b.ref, token, rating: 5 };

    const bad: Array<Record<string, unknown>> = [
      { ...ok, rating: 0 }, { ...ok, rating: 6 }, { ...ok, rating: -1 }, { ...ok, rating: 4.5 },
      { ...ok, rating: '5' }, { ...ok, rating: null }, { ...ok, rating: [5] },
      { ref: b.ref, token },
      { ...ok, comment: 'a'.repeat(REVIEW_COMMENT_MAX + 1) },
      { ...ok, comment: 12345 },
      // A client cannot say who is reviewing, what is reviewed, or set the stored fields.
      { ...ok, customerId: stranger.id }, { ...ok, activityId: other.id }, { ...ok, bookingId: b.id },
      { ...ok, text: 'straight into the column' }, { ...ok, commentStatus: 'APPROVED' },
      // The reference and the token are strings of a bounded size.
      { ...ok, token: 12345 }, { ...ok, token: ['x'] }, { ...ok, token: 'A'.repeat(501) },
      { ...ok, ref: 12345 }, { ...ok, ref: 'R'.repeat(101) },
      { token, rating: 5 }, { ref: b.ref, rating: 5 },
      {},
    ];
    for (const body of bad) {
      const res = await post('/reviews/link/submit', body);
      expect({ body, status: res.status }).toEqual({ body, status: 400 });
    }
    // A malformed token or reference gets the same answer as a tampered one,
    // so the page shows one sentence for both: 403 REVIEW.LINK_INVALID.
    const malformed: Array<Record<string, unknown>> = [
      { ...ok, token: 'has spaces in it' }, { ...ok, token: `${token}?x=1` }, { ...ok, token: 'A'.repeat(129) },
      { ...ok, token: '' }, { ...ok, token: 'v1.only.three' },
      { ...ok, ref: 'R'.repeat(41) }, { ...ok, ref: 'not a reference' }, { ...ok, ref: '' },
    ];
    for (const body of malformed) {
      for (const path of ['open', 'submit', 'dismiss']) {
        const res = await post(`/reviews/link/${path}`, path === 'submit' ? body : { ref: body.ref, token: body.token });
        expect({ body, path, status: res.status, errorCode: res.body?.errorCode }).toEqual({ body, path, status: 403, errorCode: INVALID });
      }
    }
    // Open and dismiss take the reference and the token only.
    for (const path of ['/reviews/link/open', '/reviews/link/dismiss']) {
      expect((await post(path, { ref: b.ref })).status).toBe(400);
      expect((await post(path, { ref: b.ref, token, customerId: stranger.id })).status).toBe(400);
    }
    await expectNothingWritten();

    expect((await post('/reviews/link/submit', ok)).status).toBe(200);
  });

  test('the refusals keep their status, their code and a sentence to show: 403, 410, 400 and 409', async () => {
    const seed = await seedReference(ctx.prisma);
    const second = await secondActivity(seed);
    const third = await secondActivity(seed);
    const fresh = await makeBooking(seed, { endAt: endedHoursAgo(5) });
    const old = await makeBooking(seed, { endAt: endedHoursAgo(31 * 24), activityId: second.id });
    const cancelled = await makeBooking(seed, { endAt: endedHoursAgo(5), activityId: third.id, status: 'CANCELLED', paymentStatus: 'REFUNDED' });
    const refusal = (statusCode: number, errorCode: string) => ({ statusCode, message: expect.stringMatching(/\S+ \S+/), errorCode });

    // Made for another booking.
    for (const path of ['open', 'submit', 'dismiss']) {
      const res = await post(`/reviews/link/${path}`, { ref: fresh.ref, token: tokenOf(cancelled), ...(path === 'submit' ? { rating: 5 } : {}) });
      expect(res.status).toBe(403);
      expect(res.body).toEqual(refusal(403, INVALID));
    }
    // The activity ended 31 days ago.
    for (const path of ['open', 'submit', 'dismiss']) {
      const res = await post(`/reviews/link/${path}`, { ref: old.ref, token: tokenOf(old), ...(path === 'submit' ? { rating: 5 } : {}) });
      expect(res.status).toBe(410);
      expect(res.body).toEqual(refusal(410, EXPIRED));
    }
    // Cancelled and refunded.
    const notRateable = await post('/reviews/link/submit', { ref: cancelled.ref, token: tokenOf(cancelled), rating: 5 });
    expect(notRateable.status).toBe(400);
    expect(notRateable.body).toEqual(refusal(400, NOT_RATEABLE));
    await expectNothingWritten();

    // Sent twice.
    expect((await post('/reviews/link/submit', { ref: fresh.ref, token: tokenOf(fresh), rating: 4 })).status).toBe(200);
    const again = await post('/reviews/link/submit', { ref: fresh.ref, token: tokenOf(fresh), rating: 1 });
    expect(again.status).toBe(409);
    expect(again.body).toEqual(refusal(409, ALREADY_REVIEWED));
    expect((await ctx.prisma.review.findMany()).map((r) => r.rating)).toEqual([4]);
  });

  test('the routes without a token still need a signed-in customer: 401 with no session, and the link token is not a session', async () => {
    const seed = await seedReference(ctx.prisma);
    const b = await makeBooking(seed, { endAt: endedHoursAgo(5) });
    const token = tokenOf(b);
    const byRef = `/customer/review-prompts/by-ref/${b.ref}`;
    const review = { activityId: seed.activity.id, rating: 5 };

    const withoutSession: Array<[string, () => request.Test]> = [
      ['GET by-ref', () => server().get(byRef)],
      ['POST reviews', () => server().post('/customer/reviews').send(review)],
      ['GET review-status', () => server().get('/customer/review-status')],
      ['GET next', () => server().get('/customer/review-prompts/next')],
      ['POST dismiss', () => server().post(`/customer/review-prompts/${b.id}/dismiss`).send({ mode: 'never' })],
      // The link token in every place a session could travel.
      ['GET by-ref, token as the session cookie', () => server().get(byRef).set('Cookie', `Authentication=${token}`)],
      ['GET by-ref, token as a bearer', () => server().get(byRef).set('Authorization', `Bearer ${token}`)],
      ['GET by-ref, token in the query', () => server().get(`${byRef}?t=${token}`)],
      ['POST reviews, token as the session cookie', () => server().post('/customer/reviews').set('Cookie', `Authentication=${token}`).send(review)],
      ['POST reviews, token as a bearer', () => server().post('/customer/reviews').set('Authorization', `Bearer ${token}`).send(review)],
      ['GET review-status, token as the session cookie', () => server().get('/customer/review-status').set('Cookie', `Authentication=${token}`)],
    ];
    for (const [route, call] of withoutSession) {
      expect({ route, status: (await call()).status }).toEqual({ route, status: 401 });
    }
    await expectNothingWritten();

    // Signed in as the booking's customer they answer as before.
    const cookie = sessionOf(seed.customer);
    const prompt = await server().get(byRef).set('Cookie', cookie);
    expect(prompt.status).toBe(200);
    expect(prompt.body).toEqual(expect.objectContaining({ canReview: true, alreadyReviewed: false, googleReviewUrl: GOOGLE_REVIEW_URL }));
    expect(prompt.body.prompt.bookingId).toBe(b.id);

    // Another customer's session does not open this booking; a vendor is refused.
    const stranger = await anotherCustomer('Khalid Hassan');
    expect((await server().get(byRef).set('Cookie', sessionOf(stranger))).status).toBe(404);
    expect((await server().get(byRef).set('Cookie', sessionOf(seed.vendorUser))).status).toBe(403);
    expect((await server().post('/customer/reviews').set('Cookie', sessionOf(seed.vendorUser)).send(review)).status).toBe(403);
    expect((await server().post('/customer/reviews').set('Cookie', sessionOf(stranger)).send(review)).status).toBe(400); // no booking of their own
    expect(await ctx.prisma.review.count()).toBe(0);

    const created = await server().post('/customer/reviews').set('Cookie', cookie).send({ ...review, rating: 4, comment: 'Signed in.' });
    expect(created.status).toBe(201);
    expect(created.body).toEqual(expect.objectContaining({ rating: 4, text: 'Signed in.', commentStatus: 'PENDING' }));
    expect(await ctx.prisma.review.findFirstOrThrow()).toEqual(expect.objectContaining({ customerId: seed.customer.id, activityId: seed.activity.id, rating: 4 }));
  });

  test('only the review-link controller is public; every /customer route is behind the sign-in guard', () => {
    expect(Reflect.getMetadata(IS_PUBLIC_KEY, ReviewLinkController)).toBe(true);
    expect(Reflect.getMetadata(IS_PUBLIC_KEY, CustomerInteractionController)).toBeUndefined();
    expect(Reflect.getMetadata(GUARDS_METADATA, CustomerInteractionController)).toContain(JwtAuthGuard);

    const proto = CustomerInteractionController.prototype as unknown as Record<string, object>;
    const handlers = Object.getOwnPropertyNames(proto).filter((name) => name !== 'constructor');
    expect(handlers).toEqual(expect.arrayContaining(['createReview', 'reviewStatus', 'nextReviewPrompt', 'reviewPromptByRef', 'dismissReviewPrompt']));
    for (const name of handlers) {
      expect({ name, isPublic: Reflect.getMetadata(IS_PUBLIC_KEY, proto[name]) }).toEqual({ name, isPublic: undefined });
    }
  });

  test('submit is rate limited per IP: past the limit it answers 429, even with a good token; another visitor is not held back', async () => {
    const limit = RATE_LIMIT_AUTH.short.limit; // 5 a minute unless the environment sets another number
    expect(limit).toBeLessThanOrEqual(30);
    const seed = await seedReference(ctx.prisma);
    const b = await makeBooking(seed, { endAt: endedHoursAgo(5) });
    const token = tokenOf(b);
    const submit = (ip: string, body: object) => request(throttledApp.getHttpServer()).post('/reviews/link/submit').set('cf-connecting-ip', ip).send(body);
    const guess = { ref: b.ref, token: `v1.${'A'.repeat(22)}.zzzzzz.${'A'.repeat(43)}`, rating: 5 };

    // Someone trying tokens: each try is refused, and counted.
    for (let i = 0; i < limit; i++) {
      expect((await submit('203.0.113.10', guess)).status).toBe(403);
    }
    const blocked = await submit('203.0.113.10', guess);
    expect(blocked.status).toBe(429);
    expect(blocked.body).toEqual(expect.objectContaining({ statusCode: 429, message: expect.any(String) }));
    expect((await submit('203.0.113.10', { ref: b.ref, token, rating: 5 })).status).toBe(429);
    expect(await ctx.prisma.review.count()).toBe(0);

    // The customer, on another connection, rates as usual.
    const mine = await submit('203.0.113.20', { ref: b.ref, token, rating: 5 });
    expect(mine.status).toBe(200);
    expect(mine.body).toEqual({ ok: true, rating: 5, commentStatus: null });
  });
});

describe('My Bookings: the review status of finished bookings', () => {
  const status = (svc: ReturnType<typeof makeServices>, customerId: string) => svc.reviews.statusForCustomer(customerId);

  test('one item per COMPLETED booking, newest first: canRate and no rating before a review; the rating and canRate false after', async () => {
    const svc = makeServices();
    const seed = await seedReference(ctx.prisma);
    const other = await secondActivity(seed);
    const older = await makeBooking(seed, { endAt: tagged('2026-12-01', '18:00') });
    const newer = await makeBooking(seed, { endAt: tagged('2026-12-08', '18:00'), activityId: other.id });

    expect(await status(svc, seed.customer.id)).toEqual({
      items: [
        { bookingId: newer.id, canRate: true, rating: null },
        { bookingId: older.id, canRate: true, rating: null },
      ],
    });

    await svc.reviews.create(seed.customer.id, { activityId: seed.activity.id, rating: 4, comment: 'Good.' });
    expect(await status(svc, seed.customer.id)).toEqual({
      items: [
        { bookingId: newer.id, canRate: true, rating: null },
        { bookingId: older.id, canRate: false, rating: 4 },
      ],
    });
  });

  test('a review sent through the link shows the same way, and covers every finished booking of that listing', async () => {
    const svc = makeServices();
    const seed = await seedReference(ctx.prisma);
    const first = await makeBooking(seed, { endAt: tagged('2026-12-01', '18:00') });
    const second = await makeBooking(seed, { endAt: tagged('2026-12-08', '18:00') });
    await svc.reviews.submitLink(second.ref, svc.tokens.issue(second.id, second.endDatetime), { rating: 3 }, NOW);

    expect(await status(svc, seed.customer.id)).toEqual({
      items: [
        { bookingId: second.id, canRate: false, rating: 3 },
        { bookingId: first.id, canRate: false, rating: 3 },
      ],
    });
  });

  test.each<[string, Prisma.ActivityUpdateInput]>([
    ['switched off', { status: 'INACTIVE' }],
    ['blocked', { status: 'BLOCKED' }],
    ['deleted', { deletedAt: new Date('2026-12-11T00:00:00.000Z') }],
  ])('canRate is false when the listing is %s; a rating given before still shows', async (_label, change) => {
    const svc = makeServices();
    const seed = await seedReference(ctx.prisma);
    const other = await secondActivity(seed);
    const unrated = await makeBooking(seed, { endAt: tagged('2026-12-08', '18:00') });
    const rated = await makeBooking(seed, { endAt: tagged('2026-12-01', '18:00'), activityId: other.id });
    await svc.reviews.create(seed.customer.id, { activityId: other.id, rating: 5 });
    await ctx.prisma.activity.update({ where: { id: seed.activity.id }, data: change });
    await ctx.prisma.activity.update({ where: { id: other.id }, data: change });

    expect(await status(svc, seed.customer.id)).toEqual({
      items: [
        { bookingId: unrated.id, canRate: false, rating: null },
        { bookingId: rated.id, canRate: false, rating: 5 },
      ],
    });
  });

  test('nothing for bookings that are not completed', async () => {
    const svc = makeServices();
    const seed = await seedReference(ctx.prisma);
    await makeBooking(seed, { status: 'PENDING', paymentStatus: null });
    await makeBooking(seed, { status: 'CONFIRMED' });
    await makeBooking(seed, { status: 'CANCELLED', paymentStatus: 'REFUNDED' });
    expect(await status(svc, seed.customer.id)).toEqual({ items: [] });

    // Not even once the listing is rated: the list is about finished bookings only.
    await svc.reviews.create(seed.customer.id, { activityId: seed.activity.id, rating: 5 });
    expect(await status(svc, seed.customer.id)).toEqual({ items: [] });
    const done = await makeBooking(seed);
    expect(await status(svc, seed.customer.id)).toEqual({ items: [{ bookingId: done.id, canRate: false, rating: 5 }] });
  });

  test('nothing for another customer\'s bookings, and their review is not mine', async () => {
    const svc = makeServices();
    const seed = await seedReference(ctx.prisma);
    const stranger = await anotherCustomer('Khalid Hassan');
    const newcomer = await anotherCustomer('Noura Ali');
    const mine = await makeBooking(seed);
    const theirs = await makeBooking(seed, { customerId: stranger.id });
    await svc.reviews.create(stranger.id, { activityId: seed.activity.id, rating: 1 });

    expect(await status(svc, seed.customer.id)).toEqual({ items: [{ bookingId: mine.id, canRate: true, rating: null }] });
    expect(await status(svc, stranger.id)).toEqual({ items: [{ bookingId: theirs.id, canRate: false, rating: 1 }] });
    expect(await status(svc, newcomer.id)).toEqual({ items: [] });
  });

  test('GET /customer/review-status: the signed-in customer\'s own items; no items for a vendor; 401 with no session', async () => {
    const seed = await seedReference(ctx.prisma);
    const stranger = await anotherCustomer('Khalid Hassan');
    const mine = await makeBooking(seed);
    const theirs = await makeBooking(seed, { customerId: stranger.id });
    await makeBooking(seed, { status: 'CONFIRMED' });
    const get = (cookie?: string) => {
      const req = request(app.getHttpServer()).get('/customer/review-status');
      return cookie ? req.set('Cookie', cookie) : req;
    };

    expect((await get()).status).toBe(401);

    const before = await get(sessionOf(seed.customer));
    expect(before.status).toBe(200);
    expect(before.body).toEqual({ items: [{ bookingId: mine.id, canRate: true, rating: null }] });

    await http.reviews.create(seed.customer.id, { activityId: seed.activity.id, rating: 4 });
    expect((await get(sessionOf(seed.customer))).body).toEqual({ items: [{ bookingId: mine.id, canRate: false, rating: 4 }] });
    expect((await get(sessionOf(stranger))).body).toEqual({ items: [{ bookingId: theirs.id, canRate: true, rating: null }] });

    const vendor = await get(sessionOf(seed.vendorUser));
    expect(vendor.status).toBe(200);
    expect(vendor.body).toEqual({ items: [] });
  });
});
