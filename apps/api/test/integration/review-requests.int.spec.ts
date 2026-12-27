/**
 * Review asks against a real DB — ReviewRequestService.
 *
 *   - the launch floor is stored once (first run − 30 days) and never moved
 *   - first ask: completed, ended at least three hours ago, on/after the floor
 *     and within 30 days, not refunded, listing and customer live, no review,
 *     one per customer+activity
 *   - asks go out only 09:00-22:00 Asia/Qatar; one that falls outside waits
 *     for 09:00
 *   - running the job twice, or on two servers at once, sends once
 *   - second ask three days after the first, email only, never after a review / opt-out / refund
 *   - the email and the notification link carry the booking's signed token
 *   - a review closes the asks; the pop-up "next", snooze, opt-out, by-ref
 */
import { NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as crypto from 'crypto';
import { getTestContext, seedReference } from './_setup';
import {
  ReviewRequestService, REVIEW_ASK_BACKLOG_DAYS, SECOND_ASK_AFTER_DAYS, FIRST_ASK_AFTER_HOURS,
  firstAskDueAt, isAskHour, taggedNow, localDateIn,
} from '../../src/catalog/review-request.service';
import { ReviewLinkTokenService, REVIEW_LINK_VALID_DAYS } from '../../src/catalog/review-link-token.service';
import { RedisLockService } from '../../src/redis/redis-lock.service';
import { reviewRequestTemplate } from '../../src/email/templates/review-request';
import { GOOGLE_REVIEW_URL } from '../../src/common/google-review';

const ctx = getTestContext();
beforeAll(async () => { await ctx.start(); }, 30_000);
beforeEach(async () => { await ctx.reset(); });
afterAll(async () => { await ctx.stop(); });

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
// A fixed "now": 09:00 Qatar (06:00 UTC) on 20 Dec 2026 — in the future, so
// snoozes stamped with the real clock (dismiss) sort before the cron's asks.
const NOW = new Date('2026-12-20T06:00:00.000Z');

/** A real instant, given as Qatar wall-clock time (UTC+3, no daylight saving). */
const qatar = (date: string, time: string) => new Date(`${date}T${time}:00.000+03:00`);
/** A booking time: the Qatar wall clock tagged as UTC, the way the schema stores it. */
const tagged = (date: string, time: string) => new Date(`${date}T${time}:00.000Z`);

// Stands in for UNSUBSCRIBE_TOKEN_SECRET (32 characters or more). Not written
// out in full: the secret scanners read any such text as a real key.
const LINK_SECRET = 'l'.repeat(48);

/** `null` = the secret is not set at all. */
function makeTokens(secret: string | null = LINK_SECRET) {
  return new ReviewLinkTokenService({ get: (k: string) => (k === 'UNSUBSCRIBE_TOKEN_SECRET' ? secret ?? undefined : undefined) } as unknown as ConfigService);
}

function makeSvc(opts: { lock?: RedisLockService; tokens?: ReviewLinkTokenService } = {}) {
  const notifications = { send: jest.fn().mockResolvedValue(undefined), notifyAdmins: jest.fn() } as any;
  const lock = opts.lock ?? ({ withLeaderLock: jest.fn(async (_k: string, _t: number, fn: () => Promise<unknown>) => fn()) } as any);
  const tokens = opts.tokens ?? makeTokens();
  const svc = new ReviewRequestService({ client: ctx.prisma } as any, lock, notifications, tokens);
  return { svc, notifications, tokens };
}

type Seed = Awaited<ReturnType<typeof seedReference>>;

/**
 * A COMPLETED booking whose activity ended `endedDaysAgo` days before NOW at
 * 18:00, or exactly at `endAt` (both wall-clock tagged UTC).
 */
async function completedBooking(seed: Seed, opts: { endedDaysAgo?: number; endAt?: Date; activityId?: string; customerId?: string; paymentStatus?: 'SUCCESS' | 'REFUNDED' | 'REFUND_PENDING' | null; status?: 'COMPLETED' | 'CONFIRMED' | 'CANCELLED' }) {
  const end = opts.endAt ?? new Date(`${localDateIn(new Date(NOW.getTime() - (opts.endedDaysAgo ?? 0) * DAY), 'Asia/Qatar')}T18:00:00.000Z`);
  const start = new Date(end.getTime() - 2 * 60 * 60 * 1000);
  const payment = opts.paymentStatus === null ? null : await ctx.prisma.payment.create({
    data: { amount: 200, currency: 'QAR', status: opts.paymentStatus ?? 'SUCCESS', method: 'PAY2M', gatewayBasketId: `B-${crypto.randomUUID().slice(0, 8)}`, paidAt: start },
  });
  const booking = await ctx.prisma.booking.create({
    data: {
      ref: `JDWL-${crypto.randomUUID().slice(0, 8).toUpperCase()}`, currencyCode: 'QAR', guests: 2, bookingPhone: '+97455123456',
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

async function anotherCustomer(n: number) {
  return ctx.prisma.user.create({
    data: { fullName: `Customer ${n}`, email: `c${n}-${crypto.randomUUID().slice(0, 8)}@test.com`, password: 'x', role: 'CUSTOMER', emailVerified: true },
  });
}

/** Nothing was sent or claimed for anyone. */
async function expectNothingSent(notifications: { send: jest.Mock }) {
  expect(await ctx.prisma.reviewRequest.count()).toBe(0);
  expect(await ctx.prisma.emailOutbox.count()).toBe(0);
  expect(notifications.send).not.toHaveBeenCalled();
}

describe('the launch floor', () => {
  it('is stored once as first run − 30 days and not moved by later runs', async () => {
    const { svc } = makeSvc();
    await seedReference(ctx.prisma);
    const first = await svc.run(NOW);
    expect(first.floor.getTime()).toBe(NOW.getTime() - REVIEW_ASK_BACKLOG_DAYS * DAY);
    const stored = await ctx.prisma.platformSettings.findUniqueOrThrow({ where: { id: 'default' } });
    expect(stored.reviewAskFloor!.getTime()).toBe(first.floor.getTime());
    const later = await svc.run(new Date(NOW.getTime() + 40 * DAY));
    expect(later.floor.getTime()).toBe(first.floor.getTime());
  });

  it('is stored by a first run outside the ask hours too, although that run sends nothing', async () => {
    const { svc, notifications } = makeSvc();
    const seed = await seedReference(ctx.prisma);
    await completedBooking(seed, { endedDaysAgo: 1 });
    const night = qatar('2026-12-20', '02:00');
    const res = await svc.run(night);
    expect(res).toEqual({ firstAsks: 0, secondAsks: 0, floor: new Date(night.getTime() - REVIEW_ASK_BACKLOG_DAYS * DAY) });
    const stored = await ctx.prisma.platformSettings.findUniqueOrThrow({ where: { id: 'default' } });
    expect(stored.reviewAskFloor!.getTime()).toBe(res.floor.getTime());
    await expectNothingSent(notifications);
  });

  it('taggedNow is the Qatar wall clock tagged as UTC, the frame booking times are stored in', () => {
    expect(taggedNow(new Date('2026-11-20T22:30:00.000Z'), 'Asia/Qatar').toISOString()).toBe('2026-11-21T01:30:00.000Z'); // 01:30 Qatar next day
    expect(taggedNow(new Date('2026-11-20T06:00:00.000Z'), 'Asia/Qatar').toISOString()).toBe('2026-11-20T09:00:00.000Z');
    expect(taggedNow(new Date('2026-11-20T21:00:00.000Z')).toISOString()).toBe('2026-11-21T00:00:00.000Z'); // midnight is 00:00, not 24:00
  });
});

describe('first ask', () => {
  it('asks a completed booking that ended yesterday: ledger row, one email, one notification, in the customer language', async () => {
    const { svc, notifications } = makeSvc();
    const seed = await seedReference(ctx.prisma);
    await ctx.prisma.user.update({ where: { id: seed.customer.id }, data: { preferredLanguage: 'AR' } });
    const b = await completedBooking(seed, { endedDaysAgo: 1 });

    const res = await svc.run(NOW);
    expect(res.firstAsks).toBe(1);
    const row = await ctx.prisma.reviewRequest.findUniqueOrThrow({ where: { bookingId: b.id } });
    expect(row.firstAskedAt!.getTime()).toBe(NOW.getTime());
    expect(row.secondAskedAt).toBeNull();
    const outbox = await ctx.prisma.emailOutbox.findMany({ where: { bookingId: b.id } });
    expect(outbox).toHaveLength(1);
    expect(outbox[0].emailType).toBe('REVIEW_REQUEST');
    expect(outbox[0].recipient).toBe('customer@test.com');
    expect(outbox[0].payload).toEqual(expect.objectContaining({ bookingRef: b.ref, activityTitle: 'Sample Tour', activityTitleAr: 'جولة', reminder: false }));
    // The link now carries the booking's signed token (see "the signed link" below).
    const token = (outbox[0].payload as any).reviewToken as string;
    expect(token).toEqual(expect.any(String));
    expect(notifications.send).toHaveBeenCalledTimes(1);
    expect(notifications.send).toHaveBeenCalledWith(expect.objectContaining({
      userId: seed.customer.id, type: 'REVIEW_REQUEST', link: `/review/${b.ref}?t=${token}`, title: 'كيف كانت تجربتك؟',
    }));
    expect(notifications.send.mock.calls[0][0].message).toContain('جولة');
  });

  it('bookings skipped by the one-ask rule do not hide the newer bookings behind them', async () => {
    const { svc } = makeSvc();
    const seed = await seedReference(ctx.prisma);
    // The customer already rated this listing, then came back three times.
    await ctx.prisma.review.create({ data: { activityId: seed.activity.id, customerId: seed.customer.id, rating: 5 } });
    for (const daysAgo of [9, 8, 7]) await completedBooking(seed, { endedDaysAgo: daysAgo });
    // Two first-time customers finished after those visits.
    const c1 = await anotherCustomer(1);
    const c2 = await anotherCustomer(2);
    const first = await completedBooking(seed, { endedDaysAgo: 3, customerId: c1.id });
    const second = await completedBooking(seed, { endedDaysAgo: 2, customerId: c2.id });

    // Pages of two: the first page is all repeat visits, the second is half.
    const floor = new Date(NOW.getTime() - REVIEW_ASK_BACKLOG_DAYS * DAY);
    const found = await svc.findFirstAskCandidates(NOW, floor, 2);
    expect(found.map((b) => b.id)).toEqual([first.id, second.id]);
    // A page size that takes everything at once gives the same answer.
    expect((await svc.findFirstAskCandidates(NOW, floor)).map((b) => b.id)).toEqual([first.id, second.id]);
    // And never more than asked for.
    expect((await svc.findFirstAskCandidates(NOW, floor, 1)).map((b) => b.id)).toEqual([first.id]);
  });

  it('running the job twice sends once', async () => {
    const { svc, notifications } = makeSvc();
    const seed = await seedReference(ctx.prisma);
    const b = await completedBooking(seed, { endedDaysAgo: 2 });
    await svc.run(NOW);
    const again = await svc.run(new Date(NOW.getTime() + 60_000));
    expect(again.firstAsks).toBe(0);
    expect(await ctx.prisma.emailOutbox.count({ where: { bookingId: b.id } })).toBe(1);
    expect(notifications.send).toHaveBeenCalledTimes(1);
  });

  it('does not ask: not ended yet, ended less than three hours ago, ended before the floor, refunded, refund pending, not completed, reviewed, inactive listing, deleted or deactivated customer', async () => {
    const { svc, notifications } = makeSvc();
    const seed = await seedReference(ctx.prisma);
    const other = await secondActivity(seed);
    const third = await secondActivity(seed);
    await completedBooking(seed, { endedDaysAgo: 0 });                                    // ends 18:00 today, after this 09:00 run
    await completedBooking(seed, { endAt: tagged('2026-12-20', '07:00') });               // ended two hours ago → due at 10:00
    await completedBooking(seed, { endedDaysAgo: REVIEW_ASK_BACKLOG_DAYS + 2 });          // before the floor
    await completedBooking(seed, { endedDaysAgo: 1, paymentStatus: 'REFUNDED', activityId: other.id });
    await completedBooking(seed, { endedDaysAgo: 1, paymentStatus: 'REFUND_PENDING', activityId: third.id });
    await completedBooking(seed, { endedDaysAgo: 1, status: 'CONFIRMED' });
    await completedBooking(seed, { endedDaysAgo: 1, status: 'CANCELLED' });
    // reviewed already (same activity as the "ends today" row, different one below)
    const reviewedAct = await secondActivity(seed);
    await ctx.prisma.review.create({ data: { activityId: reviewedAct.id, customerId: seed.customer.id, rating: 5 } });
    await completedBooking(seed, { endedDaysAgo: 1, activityId: reviewedAct.id });
    // inactive listing
    const inactive = await secondActivity(seed);
    await ctx.prisma.activity.update({ where: { id: inactive.id }, data: { status: 'INACTIVE' } });
    await completedBooking(seed, { endedDaysAgo: 1, activityId: inactive.id });
    // deleted listing
    const removed = await secondActivity(seed);
    await ctx.prisma.activity.update({ where: { id: removed.id }, data: { deletedAt: new Date() } });
    await completedBooking(seed, { endedDaysAgo: 1, activityId: removed.id });
    // deleted customer
    const gone = await ctx.prisma.user.create({ data: { fullName: 'Gone', email: `${crypto.randomUUID()}@deleted.local`, password: 'x', role: 'CUSTOMER', deletedAt: new Date() } });
    await completedBooking(seed, { endedDaysAgo: 1, customerId: gone.id, activityId: other.id });
    const off = await ctx.prisma.user.create({ data: { fullName: 'Off', email: `${crypto.randomUUID()}@test.com`, password: 'x', role: 'CUSTOMER', isDeactivated: true } });
    await completedBooking(seed, { endedDaysAgo: 1, customerId: off.id, activityId: third.id });

    const res = await svc.run(NOW);
    expect(res.firstAsks).toBe(0);
    expect(await ctx.prisma.reviewRequest.count()).toBe(0);
    expect(await ctx.prisma.emailOutbox.count()).toBe(0);
    expect(notifications.send).not.toHaveBeenCalled();
  });

  it('asks the backlog that ended within 30 days before the first run, and one sequence per customer and activity', async () => {
    const { svc } = makeSvc();
    const seed = await seedReference(ctx.prisma);
    const old = await completedBooking(seed, { endedDaysAgo: 20 });
    const newer = await completedBooking(seed, { endedDaysAgo: 3 }); // same customer + activity → one sequence
    const otherAct = await secondActivity(seed);
    const otherBooking = await completedBooking(seed, { endedDaysAgo: 5, activityId: otherAct.id });
    const res = await svc.run(NOW);
    expect(res.firstAsks).toBe(2);
    const rows = await ctx.prisma.reviewRequest.findMany();
    expect(rows.map((r) => r.bookingId).sort()).toEqual([old.id, otherBooking.id].sort());
    expect(rows.find((r) => r.bookingId === newer.id)).toBeUndefined();
  });

  it('a later booking of an activity the customer was already asked about is not asked again', async () => {
    const { svc, notifications } = makeSvc();
    const seed = await seedReference(ctx.prisma);
    await completedBooking(seed, { endedDaysAgo: 10 });
    expect((await svc.run(NOW)).firstAsks).toBe(1);
    // Comes back and finishes the same activity again a week later.
    const again = await completedBooking(seed, { endAt: tagged('2026-12-27', '14:00') });
    const res = await svc.run(qatar('2026-12-27', '18:00'));
    expect(res.firstAsks).toBe(0);
    expect(await ctx.prisma.reviewRequest.count({ where: { bookingId: again.id } })).toBe(0);
    expect(await ctx.prisma.emailOutbox.count({ where: { bookingId: again.id } })).toBe(0);
    expect(notifications.send).toHaveBeenCalledTimes(1);
  });

  it('a booking that ends today at 6 PM is not asked in the morning and is asked from 9 PM the same day', async () => {
    const { svc } = makeSvc();
    const seed = await seedReference(ctx.prisma);
    const b = await completedBooking(seed, { endedDaysAgo: 0 });
    expect((await svc.run(NOW)).firstAsks).toBe(0);
    expect((await svc.run(qatar('2026-12-20', '20:59'))).firstAsks).toBe(0);
    expect((await svc.run(qatar('2026-12-20', '21:00'))).firstAsks).toBe(1);
    expect(await ctx.prisma.reviewRequest.count({ where: { bookingId: b.id } })).toBe(1);
  });

  it('an activity that ended more than 30 days ago is not asked even when it is after the floor (its link would be expired)', async () => {
    const { svc } = makeSvc();
    const seed = await seedReference(ctx.prisma);
    // The floor was set by a first run two months earlier.
    const firstRun = new Date(NOW.getTime() - 60 * DAY);
    const { floor } = await svc.run(firstRun);
    const tooOld = await completedBooking(seed, { endedDaysAgo: REVIEW_LINK_VALID_DAYS + 1 });
    const otherAct = await secondActivity(seed);
    const recent = await completedBooking(seed, { endedDaysAgo: REVIEW_LINK_VALID_DAYS - 1, activityId: otherAct.id });
    expect(tooOld.endDatetime.getTime()).toBeGreaterThan(floor.getTime());

    const res = await svc.run(NOW);
    expect(res.firstAsks).toBe(1);
    const rows = await ctx.prisma.reviewRequest.findMany();
    expect(rows.map((r) => r.bookingId)).toEqual([recent.id]);
  });
});

describe('first ask timing: three hours after the end, 09:00-22:00 Qatar time only', () => {
  it('ends 2 PM: not asked at 4:59 PM, asked by the first run at 5 PM', async () => {
    const { svc, notifications } = makeSvc();
    const seed = await seedReference(ctx.prisma);
    const b = await completedBooking(seed, { endAt: tagged('2026-12-20', '14:00') });

    for (const time of ['14:00', '15:30', '16:45', '16:59']) {
      expect((await svc.run(qatar('2026-12-20', time))).firstAsks).toBe(0);
    }
    await expectNothingSent(notifications);

    const fivePm = qatar('2026-12-20', '17:00');
    expect(fivePm.toISOString()).toBe('2026-12-20T14:00:00.000Z'); // 5 PM Qatar is 14:00 UTC
    expect((await svc.run(fivePm)).firstAsks).toBe(1);
    const row = await ctx.prisma.reviewRequest.findUniqueOrThrow({ where: { bookingId: b.id } });
    expect(row.firstAskedAt!.getTime()).toBe(fivePm.getTime());
    expect(await ctx.prisma.emailOutbox.count({ where: { bookingId: b.id } })).toBe(1);
    expect(notifications.send).toHaveBeenCalledTimes(1);

    // The next quarter-hour runs send nothing more.
    expect((await svc.run(qatar('2026-12-20', '17:15'))).firstAsks).toBe(0);
    expect(await ctx.prisma.emailOutbox.count({ where: { bookingId: b.id } })).toBe(1);
  });

  it('three hours are counted on the listing\'s own clock: a Dubai listing that ends 2 PM there is asked at 4 PM Qatar time', async () => {
    const { svc, notifications } = makeSvc();
    const seed = await seedReference(ctx.prisma);
    // The seeded listing moves to a country on Dubai time (one hour ahead of Qatar).
    await ctx.prisma.country.update({ where: { id: seed.country.id }, data: { defaultTimezone: 'Asia/Dubai' } });
    const b = await completedBooking(seed, { endAt: tagged('2026-12-20', '14:00') }); // 2 PM on the Dubai wall clock

    // 3:59 PM in Qatar is 4:59 PM in Dubai: two hours and 59 minutes after the end.
    expect((await svc.run(qatar('2026-12-20', '15:59'))).firstAsks).toBe(0);
    await expectNothingSent(notifications);
    // 4 PM in Qatar is 5 PM in Dubai.
    expect((await svc.run(qatar('2026-12-20', '16:00'))).firstAsks).toBe(1);
    expect(await ctx.prisma.emailOutbox.count({ where: { bookingId: b.id } })).toBe(1);
    // Asked once only.
    expect((await svc.run(qatar('2026-12-20', '17:00'))).firstAsks).toBe(0);
    expect(await ctx.prisma.emailOutbox.count({ where: { bookingId: b.id } })).toBe(1);
  });

  it('a listing one hour behind Qatar (Cairo in December) that ends 2 PM there is asked at 6 PM Qatar time, not at 5 PM', async () => {
    const { svc, notifications } = makeSvc();
    const seed = await seedReference(ctx.prisma);
    await ctx.prisma.country.update({ where: { id: seed.country.id }, data: { defaultTimezone: 'Africa/Cairo' } });
    const b = await completedBooking(seed, { endAt: tagged('2026-12-20', '14:00') });

    expect((await svc.run(qatar('2026-12-20', '17:00'))).firstAsks).toBe(0);
    expect((await svc.run(qatar('2026-12-20', '17:59'))).firstAsks).toBe(0);
    await expectNothingSent(notifications);
    expect((await svc.run(qatar('2026-12-20', '18:00'))).firstAsks).toBe(1);
    expect(await ctx.prisma.emailOutbox.count({ where: { bookingId: b.id } })).toBe(1);
  });

  it('a listing on the clock furthest ahead (Kiritimati, UTC+14) that ends 5:15 PM there is asked at 9:15 AM Qatar time', async () => {
    const { svc, notifications } = makeSvc();
    const seed = await seedReference(ctx.prisma);
    await ctx.prisma.country.update({ where: { id: seed.country.id }, data: { defaultTimezone: 'Pacific/Kiritimati' } });
    const b = await completedBooking(seed, { endAt: tagged('2026-12-20', '17:15') });
    // 9 AM in Qatar is 8 PM in Kiritimati: two hours and 45 minutes after the end.
    expect((await svc.run(qatar('2026-12-20', '09:00'))).firstAsks).toBe(0);
    await expectNothingSent(notifications);
    // 9:15 AM in Qatar is 8:15 PM in Kiritimati. The end sits exactly on the widest bound of the search.
    expect((await svc.run(qatar('2026-12-20', '09:15'))).firstAsks).toBe(1);
    expect(await ctx.prisma.emailOutbox.count({ where: { bookingId: b.id } })).toBe(1);
  });

  it('ends 2 PM: when the 5 PM run is missed, the first run after it asks', async () => {
    const { svc } = makeSvc();
    const seed = await seedReference(ctx.prisma);
    const b = await completedBooking(seed, { endAt: tagged('2026-12-20', '14:00') });
    expect((await svc.run(qatar('2026-12-20', '16:59'))).firstAsks).toBe(0);
    const late = qatar('2026-12-20', '17:15');
    expect((await svc.run(late)).firstAsks).toBe(1);
    const row = await ctx.prisma.reviewRequest.findUniqueOrThrow({ where: { bookingId: b.id } });
    expect(row.firstAskedAt!.getTime()).toBe(late.getTime());
  });

  it('ends 9 PM: not asked that night, asked by the first run at 9 AM the next day', async () => {
    const { svc, notifications } = makeSvc();
    const seed = await seedReference(ctx.prisma);
    const b = await completedBooking(seed, { endAt: tagged('2026-12-20', '21:00') });

    // 9:15 PM and 10 PM are inside the ask hours but less than three hours after
    // the end; midnight (three hours after) and the night are outside them.
    const night: Array<[string, string]> = [
      ['2026-12-20', '21:15'], ['2026-12-20', '22:00'], ['2026-12-20', '22:15'], ['2026-12-20', '23:59'],
      ['2026-12-21', '00:00'], ['2026-12-21', '00:15'], ['2026-12-21', '03:00'], ['2026-12-21', '08:45'], ['2026-12-21', '08:59'],
    ];
    for (const [date, time] of night) {
      expect(await svc.run(qatar(date, time))).toEqual(expect.objectContaining({ firstAsks: 0, secondAsks: 0 }));
    }
    await expectNothingSent(notifications);

    const nineAm = qatar('2026-12-21', '09:00');
    expect((await svc.run(nineAm)).firstAsks).toBe(1);
    const row = await ctx.prisma.reviewRequest.findUniqueOrThrow({ where: { bookingId: b.id } });
    expect(row.firstAskedAt!.getTime()).toBe(nineAm.getTime());
    expect(await ctx.prisma.emailOutbox.count({ where: { bookingId: b.id } })).toBe(1);
    expect(notifications.send).toHaveBeenCalledTimes(1);
  });

  it('ends 9 PM: when the 9 AM run is missed, the first run after it asks', async () => {
    const { svc } = makeSvc();
    const seed = await seedReference(ctx.prisma);
    await completedBooking(seed, { endAt: tagged('2026-12-20', '21:00') });
    expect((await svc.run(qatar('2026-12-21', '08:59'))).firstAsks).toBe(0);
    expect((await svc.run(qatar('2026-12-21', '09:15'))).firstAsks).toBe(1);
  });

  it('an ask that is already due is not sent outside 09:00-22:00: it waits for 9 AM', async () => {
    const { svc, notifications } = makeSvc();
    const seed = await seedReference(ctx.prisma);
    // Ended 6:30 PM → due 9:30 PM, but no run happened before 10 PM.
    await completedBooking(seed, { endAt: tagged('2026-12-20', '18:30') });

    const outside: Array<[string, string]> = [
      ['2026-12-20', '22:01'], ['2026-12-20', '22:15'], ['2026-12-20', '23:30'],
      ['2026-12-21', '00:00'], ['2026-12-21', '04:00'], ['2026-12-21', '08:59'],
    ];
    for (const [date, time] of outside) {
      expect(await svc.run(qatar(date, time))).toEqual(expect.objectContaining({ firstAsks: 0, secondAsks: 0 }));
    }
    await expectNothingSent(notifications);

    expect((await svc.run(qatar('2026-12-21', '09:00'))).firstAsks).toBe(1);
    expect(notifications.send).toHaveBeenCalledTimes(1);
  });

  it('10 PM itself is still inside the ask hours; a minute later is not', async () => {
    const { svc } = makeSvc();
    const seed = await seedReference(ctx.prisma);
    const other = await secondActivity(seed);
    const sevenPm = await completedBooking(seed, { endAt: tagged('2026-12-20', '19:00') });               // due 10:00 PM
    const oneMinuteLater = await completedBooking(seed, { endAt: tagged('2026-12-20', '19:01'), activityId: other.id }); // due 10:01 PM

    expect((await svc.run(qatar('2026-12-20', '21:59'))).firstAsks).toBe(0);
    expect((await svc.run(qatar('2026-12-20', '22:00'))).firstAsks).toBe(1);
    expect(await ctx.prisma.reviewRequest.count({ where: { bookingId: sevenPm.id } })).toBe(1);
    expect((await svc.run(qatar('2026-12-20', '22:01'))).firstAsks).toBe(0);
    expect(await ctx.prisma.reviewRequest.count({ where: { bookingId: oneMinuteLater.id } })).toBe(0);
    expect((await svc.run(qatar('2026-12-21', '09:00'))).firstAsks).toBe(1);
    expect(await ctx.prisma.reviewRequest.count({ where: { bookingId: oneMinuteLater.id } })).toBe(1);
  });

  it('ends 5 AM (overnight stay): due at 8 AM, so it waits for 9 AM the same morning', async () => {
    const { svc, notifications } = makeSvc();
    const seed = await seedReference(ctx.prisma);
    await completedBooking(seed, { endAt: tagged('2026-12-20', '05:00') });
    for (const time of ['05:00', '08:00', '08:59']) {
      expect((await svc.run(qatar('2026-12-20', time))).firstAsks).toBe(0);
    }
    await expectNothingSent(notifications);
    expect((await svc.run(qatar('2026-12-20', '09:00'))).firstAsks).toBe(1);
  });

  it('the first run of the morning asks everything that became due overnight, once each', async () => {
    const { svc, notifications } = makeSvc();
    const seed = await seedReference(ctx.prisma);
    const c2 = await anotherCustomer(2);
    const c3 = await anotherCustomer(3);
    const evening = await completedBooking(seed, { endAt: tagged('2026-12-20', '20:00') });
    const lateNight = await completedBooking(seed, { endAt: tagged('2026-12-20', '23:30'), customerId: c2.id });
    const notYet = await completedBooking(seed, { endAt: tagged('2026-12-21', '06:30'), customerId: c3.id }); // due 9:30 AM
    expect((await svc.run(qatar('2026-12-21', '02:00'))).firstAsks).toBe(0);

    expect((await svc.run(qatar('2026-12-21', '09:00'))).firstAsks).toBe(2);
    const asked = (await ctx.prisma.reviewRequest.findMany()).map((r) => r.bookingId).sort();
    expect(asked).toEqual([evening.id, lateNight.id].sort());
    expect((await svc.run(qatar('2026-12-21', '09:15'))).firstAsks).toBe(0);
    expect((await svc.run(qatar('2026-12-21', '09:30'))).firstAsks).toBe(1);
    expect(await ctx.prisma.reviewRequest.count({ where: { bookingId: notYet.id } })).toBe(1);
    expect(notifications.send).toHaveBeenCalledTimes(3);
  });

  it('isAskHour and firstAskDueAt follow the same rule', () => {
    expect(FIRST_ASK_AFTER_HOURS).toBe(3);
    expect(isAskHour(qatar('2026-12-20', '08:59'))).toBe(false);
    expect(isAskHour(qatar('2026-12-20', '09:00'))).toBe(true);
    expect(isAskHour(qatar('2026-12-20', '22:00'))).toBe(true);
    expect(isAskHour(qatar('2026-12-20', '22:01'))).toBe(false);
    expect(isAskHour(qatar('2026-12-21', '00:00'))).toBe(false);
    // Booking times in, due times out, both wall clock tagged as UTC.
    expect(firstAskDueAt(tagged('2026-12-20', '14:00')).toISOString()).toBe('2026-12-20T17:00:00.000Z');
    expect(firstAskDueAt(tagged('2026-12-20', '19:00')).toISOString()).toBe('2026-12-20T22:00:00.000Z');
    expect(firstAskDueAt(tagged('2026-12-20', '19:01')).toISOString()).toBe('2026-12-21T09:00:00.000Z');
    expect(firstAskDueAt(tagged('2026-12-20', '21:00')).toISOString()).toBe('2026-12-21T09:00:00.000Z');
    expect(firstAskDueAt(tagged('2026-12-20', '05:00')).toISOString()).toBe('2026-12-20T09:00:00.000Z');
    expect(firstAskDueAt(tagged('2026-12-20', '06:00')).toISOString()).toBe('2026-12-20T09:00:00.000Z');
  });
});

describe('two servers at the same moment', () => {
  it('two instances running run() together send each first ask once', async () => {
    const a = makeSvc();
    const b = makeSvc();
    const seed = await seedReference(ctx.prisma);
    const bookings = [await completedBooking(seed, { endedDaysAgo: 1 })];
    for (let n = 2; n <= 6; n++) {
      bookings.push(await completedBooking(seed, { endedDaysAgo: 1, customerId: (await anotherCustomer(n)).id }));
    }

    const [ra, rb] = await Promise.all([a.svc.run(NOW), b.svc.run(NOW)]);
    expect(ra.firstAsks + rb.firstAsks).toBe(bookings.length);
    expect(ra.floor.getTime()).toBe(rb.floor.getTime());
    for (const booking of bookings) {
      expect(await ctx.prisma.reviewRequest.count({ where: { bookingId: booking.id, firstAskedAt: { not: null } } })).toBe(1);
      expect(await ctx.prisma.emailOutbox.count({ where: { bookingId: booking.id } })).toBe(1);
    }
    expect(await ctx.prisma.emailOutbox.count()).toBe(bookings.length);
    const notified = [...a.notifications.send.mock.calls, ...b.notifications.send.mock.calls].map((c) => c[0].userId).sort();
    expect(notified).toEqual(bookings.map((x) => x.customerId).sort());
  });

  it('two instances together still ask once per customer and activity', async () => {
    const a = makeSvc();
    const b = makeSvc();
    const seed = await seedReference(ctx.prisma);
    const older = await completedBooking(seed, { endedDaysAgo: 5 });
    await completedBooking(seed, { endedDaysAgo: 2 }); // same customer, same activity

    const [ra, rb] = await Promise.all([a.svc.run(NOW), b.svc.run(NOW)]);
    expect(ra.firstAsks + rb.firstAsks).toBe(1);
    const rows = await ctx.prisma.reviewRequest.findMany();
    expect(rows.map((r) => r.bookingId)).toEqual([older.id]);
    expect(await ctx.prisma.emailOutbox.count()).toBe(1);
    expect(a.notifications.send.mock.calls.length + b.notifications.send.mock.calls.length).toBe(1);
  });

  it('two instances firing the cron together, sharing the real Redis leader lock, send the first ask once', async () => {
    // Each "server" has its own lock service and its own Redis connection.
    const secondConnection = ctx.redis.duplicate();
    try {
      const realLock = (client: typeof ctx.redis) => {
        const lock = new RedisLockService({ getClient: () => client } as any);
        lock.onModuleInit();
        return lock;
      };
      const a = makeSvc({ lock: realLock(ctx.redis) });
      const b = makeSvc({ lock: realLock(secondConnection) });
      // The cron passes no time; pin it so the run is inside the ask hours.
      for (const { svc } of [a, b]) {
        const run = svc.run.bind(svc);
        jest.spyOn(svc, 'run').mockImplementation((now?: Date) => run(now ?? NOW));
      }
      const seed = await seedReference(ctx.prisma);
      const booking = await completedBooking(seed, { endedDaysAgo: 1 });

      await Promise.all([a.svc.askDue(), b.svc.askDue()]);

      const ran = (a.svc.run as jest.Mock).mock.calls.length + (b.svc.run as jest.Mock).mock.calls.length;
      expect(ran).toBeGreaterThanOrEqual(1);
      expect(await ctx.prisma.reviewRequest.count({ where: { bookingId: booking.id } })).toBe(1);
      expect(await ctx.prisma.emailOutbox.count({ where: { bookingId: booking.id } })).toBe(1);
      expect(a.notifications.send.mock.calls.length + b.notifications.send.mock.calls.length).toBe(1);
      // The lock is released once the run is over, so the next tick is not blocked.
      expect(await ctx.redis.get('cron:review-requests')).toBeNull();
    } finally {
      secondConnection.disconnect();
    }
  });

  it('while one server holds the leader lock, the other one skips the tick', async () => {
    const lock = new RedisLockService({ getClient: () => ctx.redis } as any);
    lock.onModuleInit();
    const { svc, notifications } = makeSvc({ lock });
    const run = jest.spyOn(svc, 'run');
    const seed = await seedReference(ctx.prisma);
    await completedBooking(seed, { endedDaysAgo: 1 });
    await ctx.redis.set('cron:review-requests', 'held-by-another-server', 'PX', 60_000);

    await svc.askDue();
    expect(run).not.toHaveBeenCalled();
    await expectNothingSent(notifications);
    // The other server's lock is left alone.
    expect(await ctx.redis.get('cron:review-requests')).toBe('held-by-another-server');
  });
});

describe('second ask', () => {
  it('goes out three days after the first, email only, then nothing more', async () => {
    const { svc, notifications } = makeSvc();
    const seed = await seedReference(ctx.prisma);
    const b = await completedBooking(seed, { endedDaysAgo: 1 });
    await svc.run(NOW);
    expect((await svc.run(new Date(NOW.getTime() + 2 * DAY))).secondAsks).toBe(0);
    const third = await svc.run(new Date(NOW.getTime() + SECOND_ASK_AFTER_DAYS * DAY));
    expect(third.secondAsks).toBe(1);
    const outbox = await ctx.prisma.emailOutbox.findMany({ where: { bookingId: b.id }, orderBy: { createdAt: 'asc' } });
    expect(outbox).toHaveLength(2);
    expect((outbox[1].payload as any).reminder).toBe(true);
    expect(notifications.send).toHaveBeenCalledTimes(1); // the in-app notification is first-ask only
    const row = await ctx.prisma.reviewRequest.findUniqueOrThrow({ where: { bookingId: b.id } });
    expect(row.secondAskedAt).toBeTruthy();
    const fourth = await svc.run(new Date(NOW.getTime() + 10 * DAY));
    expect(fourth.secondAsks).toBe(0);
    expect(fourth.firstAsks).toBe(0);
    expect(await ctx.prisma.emailOutbox.count({ where: { bookingId: b.id } })).toBe(2);
  });

  it('not before three full days: first ask at 5 PM, second at 5 PM three days later and not at 4:59 PM', async () => {
    const { svc, notifications } = makeSvc();
    const seed = await seedReference(ctx.prisma);
    const b = await completedBooking(seed, { endAt: tagged('2026-12-20', '14:00') });
    expect((await svc.run(qatar('2026-12-20', '17:00'))).firstAsks).toBe(1);

    for (const [date, time] of [['2026-12-21', '17:00'], ['2026-12-22', '17:00'], ['2026-12-23', '09:00'], ['2026-12-23', '16:45'], ['2026-12-23', '16:59']]) {
      expect(await svc.run(qatar(date, time))).toEqual(expect.objectContaining({ firstAsks: 0, secondAsks: 0 }));
    }
    expect(await ctx.prisma.emailOutbox.count({ where: { bookingId: b.id } })).toBe(1);

    const due = qatar('2026-12-23', '17:00');
    expect((await svc.run(due)).secondAsks).toBe(1);
    const row = await ctx.prisma.reviewRequest.findUniqueOrThrow({ where: { bookingId: b.id } });
    expect(row.secondAskedAt!.getTime()).toBe(due.getTime());
    expect(row.secondAskedAt!.getTime() - row.firstAskedAt!.getTime()).toBe(SECOND_ASK_AFTER_DAYS * DAY);
    const outbox = await ctx.prisma.emailOutbox.findMany({ where: { bookingId: b.id }, orderBy: { createdAt: 'asc' } });
    expect(outbox.map((o) => (o.payload as any).reminder)).toEqual([false, true]);
    expect(outbox.every((o) => o.emailType === 'REVIEW_REQUEST')).toBe(true);
    // Email only: the one notification is the first ask's.
    expect(notifications.send).toHaveBeenCalledTimes(1);
    expect((await svc.run(qatar('2026-12-23', '17:15'))).secondAsks).toBe(0);
    expect(await ctx.prisma.emailOutbox.count({ where: { bookingId: b.id } })).toBe(2);
  });

  it('a second ask that is due is not sent outside 09:00-22:00: it waits for 9 AM', async () => {
    const { svc, notifications } = makeSvc();
    const seed = await seedReference(ctx.prisma);
    const b = await completedBooking(seed, { endAt: tagged('2026-12-20', '18:00') });
    // First ask at 9:50 PM, so the second is due at 9:50 PM three days later.
    expect((await svc.run(qatar('2026-12-20', '21:50'))).firstAsks).toBe(1);

    expect((await svc.run(qatar('2026-12-23', '21:45'))).secondAsks).toBe(0); // five minutes early
    for (const [date, time] of [['2026-12-23', '22:01'], ['2026-12-23', '23:00'], ['2026-12-24', '00:00'], ['2026-12-24', '03:30'], ['2026-12-24', '08:59']]) {
      expect(await svc.run(qatar(date, time))).toEqual(expect.objectContaining({ firstAsks: 0, secondAsks: 0 }));
    }
    expect(await ctx.prisma.emailOutbox.count({ where: { bookingId: b.id } })).toBe(1);
    expect((await ctx.prisma.reviewRequest.findUniqueOrThrow({ where: { bookingId: b.id } })).secondAskedAt).toBeNull();

    const nineAm = qatar('2026-12-24', '09:00');
    expect((await svc.run(nineAm)).secondAsks).toBe(1);
    expect((await ctx.prisma.reviewRequest.findUniqueOrThrow({ where: { bookingId: b.id } })).secondAskedAt!.getTime()).toBe(nineAm.getTime());
    expect(await ctx.prisma.emailOutbox.count({ where: { bookingId: b.id } })).toBe(2);
    expect(notifications.send).toHaveBeenCalledTimes(1);
  });

  it('two instances running together send the second ask once', async () => {
    const a = makeSvc();
    const b = makeSvc();
    const seed = await seedReference(ctx.prisma);
    const booking = await completedBooking(seed, { endedDaysAgo: 1 });
    await a.svc.run(NOW);
    const later = new Date(NOW.getTime() + SECOND_ASK_AFTER_DAYS * DAY);
    const [ra, rb] = await Promise.all([a.svc.run(later), b.svc.run(later)]);
    expect(ra.secondAsks + rb.secondAsks).toBe(1);
    expect(await ctx.prisma.emailOutbox.count({ where: { bookingId: booking.id } })).toBe(2);
  });

  it('is skipped after a review or an opt-out', async () => {
    const { svc } = makeSvc();
    const seed = await seedReference(ctx.prisma);
    const reviewedB = await completedBooking(seed, { endedDaysAgo: 1 });
    const otherAct = await secondActivity(seed);
    const optedB = await completedBooking(seed, { endedDaysAgo: 1, activityId: otherAct.id });
    await svc.run(NOW);
    await ctx.prisma.review.create({ data: { activityId: seed.activity.id, customerId: seed.customer.id, rating: 4 } });
    await svc.dismiss(seed.customer.id, optedB.id, 'never', new Date(NOW.getTime() + 60 * 60_000));
    const res = await svc.run(new Date(NOW.getTime() + SECOND_ASK_AFTER_DAYS * DAY));
    expect(res.secondAsks).toBe(0);
    expect(await ctx.prisma.emailOutbox.count({ where: { bookingId: reviewedB.id } })).toBe(1);
    expect(await ctx.prisma.emailOutbox.count({ where: { bookingId: optedB.id } })).toBe(1);
    expect((await ctx.prisma.reviewRequest.findUniqueOrThrow({ where: { bookingId: reviewedB.id } })).reviewedAt).toBeTruthy();
  });

  it('is not sent when the booking was cancelled and refunded after the first ask', async () => {
    const { svc, notifications } = makeSvc();
    const seed = await seedReference(ctx.prisma);
    const b = await completedBooking(seed, { endedDaysAgo: 1 });
    expect((await svc.run(NOW)).firstAsks).toBe(1);
    expect((await svc.nextPromptFor(seed.customer.id))?.bookingId).toBe(b.id);
    // The next day the admin cancels the finished booking and refunds it.
    await ctx.prisma.booking.update({ where: { id: b.id }, data: { status: 'CANCELLED', cancelledAt: new Date(NOW.getTime() + DAY), cancelledBy: 'ADMIN' } });
    await ctx.prisma.payment.update({ where: { bookingId: b.id }, data: { status: 'REFUNDED', refundAmount: 200, refundedAt: new Date(NOW.getTime() + DAY) } });
    // The rating pop-up no longer offers it either.
    expect(await svc.nextPromptFor(seed.customer.id)).toBeNull();

    const res = await svc.run(new Date(NOW.getTime() + SECOND_ASK_AFTER_DAYS * DAY));
    expect(res.secondAsks).toBe(0);
    expect(await ctx.prisma.emailOutbox.count({ where: { bookingId: b.id } })).toBe(1);
    expect(notifications.send).toHaveBeenCalledTimes(1);
    // Nor on any later run.
    expect((await svc.run(new Date(NOW.getTime() + 10 * DAY))).secondAsks).toBe(0);
    expect(await ctx.prisma.emailOutbox.count({ where: { bookingId: b.id } })).toBe(1);
  });

  it('a refund that is still on its way stops the reminder and the pop-up too', async () => {
    const { svc } = makeSvc();
    const seed = await seedReference(ctx.prisma);
    const b = await completedBooking(seed, { endedDaysAgo: 1 });
    expect((await svc.run(NOW)).firstAsks).toBe(1);
    expect((await svc.nextPromptFor(seed.customer.id))?.bookingId).toBe(b.id);
    // The refund was started; the booking itself still reads completed.
    await ctx.prisma.payment.update({ where: { bookingId: b.id }, data: { status: 'REFUND_PENDING' } });

    expect(await svc.nextPromptFor(seed.customer.id)).toBeNull();
    expect((await svc.run(new Date(NOW.getTime() + SECOND_ASK_AFTER_DAYS * DAY))).secondAsks).toBe(0);
    expect(await ctx.prisma.emailOutbox.count({ where: { bookingId: b.id } })).toBe(1);
  });

  it('is closed without a send when the listing went offline after the first ask', async () => {
    const { svc } = makeSvc();
    const seed = await seedReference(ctx.prisma);
    const b = await completedBooking(seed, { endedDaysAgo: 1 });
    await svc.run(NOW);
    await ctx.prisma.activity.update({ where: { id: seed.activity.id }, data: { status: 'INACTIVE' } });
    const res = await svc.run(new Date(NOW.getTime() + SECOND_ASK_AFTER_DAYS * DAY));
    expect(res.secondAsks).toBe(0);
    expect(await ctx.prisma.emailOutbox.count({ where: { bookingId: b.id } })).toBe(1);
  });
});

describe('the signed link in the ask', () => {
  it('the email payload carries reviewToken and the notification link is /review/<ref>?t=<token>; the token verifies for that booking', async () => {
    const { svc, notifications, tokens } = makeSvc();
    const seed = await seedReference(ctx.prisma);
    const b = await completedBooking(seed, { endAt: tagged('2026-12-19', '18:00') });
    await svc.run(NOW);

    const [mail] = await ctx.prisma.emailOutbox.findMany({ where: { bookingId: b.id } });
    const token = (mail.payload as any).reviewToken as string;
    expect(token).toMatch(/^[A-Za-z0-9._-]+$/); // no colon: notification links refuse one
    expect(token.length).toBeLessThanOrEqual(128);
    expect(notifications.send.mock.calls[0][0].link).toBe(`/review/${b.ref}?t=${token}`);

    // Signed for this booking, good until 30 days after the activity ended.
    expect(tokens.verify(token)).toEqual({
      ok: true, bookingId: b.id, expiresAt: new Date(b.endDatetime.getTime() + REVIEW_LINK_VALID_DAYS * DAY),
    });
    // A service with another secret does not accept it.
    expect(makeTokens('another-secret-of-at-least-32-characters!').verify(token).ok).toBe(false);

    // The email that is rendered from this payload links to the same place.
    const payload = mail.payload as any;
    expect(reviewRequestTemplate(payload, 'EN').html).toContain(`/review/${b.ref}?t=${token}`);
    expect(reviewRequestTemplate(payload, 'AR').html).toContain(`/ar/review/${b.ref}?t=${token}`);
  });

  it('every booking gets its own token, and the reminder email carries the same token as the first ask', async () => {
    const { svc, tokens } = makeSvc();
    const seed = await seedReference(ctx.prisma);
    const other = await secondActivity(seed);
    const b1 = await completedBooking(seed, { endedDaysAgo: 1 });
    const b2 = await completedBooking(seed, { endedDaysAgo: 1, activityId: other.id });
    await svc.run(NOW);
    await svc.run(new Date(NOW.getTime() + SECOND_ASK_AFTER_DAYS * DAY));

    const mails1 = await ctx.prisma.emailOutbox.findMany({ where: { bookingId: b1.id }, orderBy: { createdAt: 'asc' } });
    const mails2 = await ctx.prisma.emailOutbox.findMany({ where: { bookingId: b2.id }, orderBy: { createdAt: 'asc' } });
    const t1 = mails1.map((m) => (m.payload as any).reviewToken);
    const t2 = mails2.map((m) => (m.payload as any).reviewToken);
    expect(t1).toHaveLength(2);
    expect(t1[0]).toBe(t1[1]);
    expect(t2[0]).toBe(t2[1]);
    expect(t1[0]).not.toBe(t2[0]);
    expect(tokens.verify(t1[0])).toEqual(expect.objectContaining({ ok: true, bookingId: b1.id }));
    expect(tokens.verify(t2[0])).toEqual(expect.objectContaining({ ok: true, bookingId: b2.id }));
  });

  it.each([
    ['missing', null],
    ['shorter than 32 characters', 'x'.repeat(31)],
  ])('with the signing secret %s the ask still goes out, with the plain link that needs sign-in', async (_label, secret) => {
    const { svc, notifications } = makeSvc({ tokens: makeTokens(secret) });
    const seed = await seedReference(ctx.prisma);
    const b = await completedBooking(seed, { endedDaysAgo: 1 });
    expect((await svc.run(NOW)).firstAsks).toBe(1);
    const [mail] = await ctx.prisma.emailOutbox.findMany({ where: { bookingId: b.id } });
    expect(mail.payload).not.toHaveProperty('reviewToken');
    expect(notifications.send.mock.calls[0][0].link).toBe(`/review/${b.ref}`);
    const html = reviewRequestTemplate(mail.payload as any, 'EN').html;
    expect(html).toContain(`/review/${b.ref}`);
    expect(html).not.toContain('?t=');
  });
});

describe('the pop-up and the review page', () => {
  it('next: the oldest open ask; Later hides it until the next ask; Never hides it for good; a review closes it', async () => {
    const { svc } = makeSvc();
    const seed = await seedReference(ctx.prisma);
    const b = await completedBooking(seed, { endedDaysAgo: 1 });
    expect(await svc.nextPromptFor(seed.customer.id)).toBeNull(); // not asked yet
    await svc.run(NOW);
    const prompt = await svc.nextPromptFor(seed.customer.id);
    expect(prompt).toEqual(expect.objectContaining({ bookingId: b.id, bookingRef: b.ref }));
    expect(prompt!.activity).toEqual(expect.objectContaining({ id: seed.activity.id, titleEn: 'Sample Tour', coverImage: '/placeholder.webp' }));

    await svc.dismiss(seed.customer.id, b.id, 'later', new Date(NOW.getTime() + 60_000));
    expect(await svc.nextPromptFor(seed.customer.id)).toBeNull();
    await svc.run(new Date(NOW.getTime() + SECOND_ASK_AFTER_DAYS * DAY)); // the second ask re-opens it
    expect((await svc.nextPromptFor(seed.customer.id))?.bookingId).toBe(b.id);

    await svc.dismiss(seed.customer.id, b.id, 'never', new Date(NOW.getTime() + SECOND_ASK_AFTER_DAYS * DAY + 60_000));
    expect(await svc.nextPromptFor(seed.customer.id)).toBeNull();

    const otherAct = await secondActivity(seed);
    const b2 = await completedBooking(seed, { endedDaysAgo: 1, activityId: otherAct.id });
    await svc.run(new Date(NOW.getTime() + 4 * DAY));
    expect((await svc.nextPromptFor(seed.customer.id))?.bookingId).toBe(b2.id);
    await svc.markReviewed(seed.customer.id, otherAct.id);
    expect(await svc.nextPromptFor(seed.customer.id)).toBeNull();
  });

  it('by-ref: the customer\'s own booking (any case), 404 for another customer; canReview and alreadyReviewed', async () => {
    const { svc } = makeSvc();
    const seed = await seedReference(ctx.prisma);
    const b = await completedBooking(seed, { endedDaysAgo: 1 });
    const res = await svc.promptByRef(seed.customer.id, b.ref.toLowerCase());
    expect(res.prompt.bookingId).toBe(b.id);
    expect(res.canReview).toBe(true);
    expect(res.alreadyReviewed).toBe(false);
    // The page shows the Google review link after any rating; it comes from the one constant.
    expect(res.googleReviewUrl).toBe(GOOGLE_REVIEW_URL);
    await expect(svc.promptByRef(seed.vendorUser.id, b.ref)).rejects.toBeInstanceOf(NotFoundException);
    await expect(svc.dismiss(seed.vendorUser.id, b.id, 'later')).rejects.toBeInstanceOf(NotFoundException);
    await ctx.prisma.review.create({ data: { activityId: seed.activity.id, customerId: seed.customer.id, rating: 3 } });
    const after = await svc.promptByRef(seed.customer.id, b.ref);
    expect(after.alreadyReviewed).toBe(true);
    expect(after.canReview).toBe(false);
    expect(after.googleReviewUrl).toBe(GOOGLE_REVIEW_URL);
  });
});
