import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { PaymentStatus, Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { RedisLockService } from '../redis/redis-lock.service';
import { NotificationService } from '../common/services/notification.service';
import { GOOGLE_REVIEW_URL } from '../common/google-review';
import { REVIEW_LINK_VALID_DAYS, ReviewLinkTokenService, reviewLinkExpiry } from './review-link-token.service';

/** Ask times are counted in this zone. */
export const REVIEW_ASK_TIMEZONE = 'Asia/Qatar';
/** The first ask goes out this many hours after the activity ends. */
export const FIRST_ASK_AFTER_HOURS = 3;
/** Asks are sent only between these local hours (09:00 to 22:00, both included). */
export const ASK_FROM_MINUTE = 9 * 60;
export const ASK_UNTIL_MINUTE = 22 * 60;
/** Launch backlog: bookings that ended up to this many days before the FIRST run are asked too. */
export const REVIEW_ASK_BACKLOG_DAYS = 30;
/** The second (and last) ask follows the first after this many days. */
export const SECOND_ASK_AFTER_DAYS = 3;
/** How many pages of completed bookings one run reads while looking for first asks. */
const FIRST_ASK_MAX_PAGES = 10;
const DAY_MS = 24 * 60 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;

/** Calendar date (YYYY-MM-DD) of `now` in `tz`. */
export function localDateIn(now: Date, tz: string): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}

/**
 * `now` the way the schema stores booking times: the local wall-clock time in
 * `tz`, tagged as UTC. The only correct thing to compare an endDatetime with.
 */
export function taggedNow(now: Date, tz: string = REVIEW_ASK_TIMEZONE): Date {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: tz, hourCycle: 'h23',
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit',
  }).formatToParts(now);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '00';
  return new Date(`${get('year')}-${get('month')}-${get('day')}T${get('hour')}:${get('minute')}:${get('second')}.000Z`);
}

/** `taggedNow` for a listing's own zone; the ask zone when the country has none that can be read. */
function taggedNowOrDefault(now: Date, tz: string | null | undefined): Date {
  if (!tz) return taggedNow(now);
  try {
    return taggedNow(now, tz);
  } catch {
    return taggedNow(now);
  }
}

/** Minutes since local midnight of a wall-clock (tagged) time. */
function minuteOfDay(tagged: Date): number {
  return tagged.getUTCHours() * 60 + tagged.getUTCMinutes();
}

/** Asks are sent only between 09:00 and 22:00 local time. */
export function isAskHour(now: Date, tz: string = REVIEW_ASK_TIMEZONE): boolean {
  const m = minuteOfDay(taggedNow(now, tz));
  return m >= ASK_FROM_MINUTE && m <= ASK_UNTIL_MINUTE;
}

/**
 * When the first ask for an activity that ended at `endDatetime` is due, in
 * the same wall-clock frame: three hours after the end, or 09:00 when that
 * falls outside 09:00-22:00 (the same morning before 09:00, the next morning
 * after 22:00).
 */
export function firstAskDueAt(endDatetime: Date): Date {
  const due = new Date(endDatetime.getTime() + FIRST_ASK_AFTER_HOURS * HOUR_MS);
  const m = minuteOfDay(due);
  const afterTen = m > ASK_UNTIL_MINUTE || (m === ASK_UNTIL_MINUTE && (due.getUTCSeconds() > 0 || due.getUTCMilliseconds() > 0));
  if (m >= ASK_FROM_MINUTE && !afterTen) return due;
  const nineThatDay = new Date(Date.UTC(due.getUTCFullYear(), due.getUTCMonth(), due.getUTCDate(), 9, 0, 0, 0));
  return m < ASK_FROM_MINUTE ? nineThatDay : new Date(nineThatDay.getTime() + DAY_MS);
}

/** The one stable link that opens the review form for a booking (the WhatsApp agent sends it too). */
export function reviewPath(bookingRef: string, lang: 'EN' | 'AR' = 'EN'): string {
  return `${lang === 'AR' ? '/ar' : ''}/review/${bookingRef}`;
}

/** A booking reference as it appears in a link, in any letter case. */
export const BOOKING_REF_PATTERN = /^JDWL-[A-Za-z0-9-]{3,24}$/i;

/** Payment states that mean the money went back: such a booking is never asked about or rated from a link. */
export const REFUNDED_PAYMENT_STATES: PaymentStatus[] = ['REFUNDED', 'REFUND_PENDING'];

type AskBooking = {
  id: string;
  ref: string;
  customerId: string;
  activityId: string;
  endDatetime: Date;
  customer: { email: string; fullName: string; preferredLanguage: string };
  activity: { titleEn: string; titleAr: string; country?: { defaultTimezone: string } | null };
};

export interface ReviewPrompt {
  bookingId: string;
  bookingRef: string;
  endDate: string;
  activity: { id: string; titleEn: string; titleAr: string; slug: string; coverImage: string | null };
}

/**
 * Review asks. Customers who finished an activity are asked to rate it, at
 * most twice per booking:
 *   1. about three hours after the activity ends: email + in-app notification;
 *   2. three days after the first ask, if there is still no review: email only.
 * Asks go out only between 09:00 and 22:00 Asia/Qatar; one that falls outside
 * waits for 09:00. The job runs every 15 minutes, so "about three hours" is
 * three hours to three hours and a quarter. Then nothing more for that booking. One sequence per customer and activity:
 * a second completed booking for an activity the customer was already asked
 * about is not asked again, and a review by the customer stops every open ask
 * for that activity.
 *
 * Sent once even if the job runs twice: the ledger row (unique per booking)
 * claims the booking, and each ask is claimed with a conditional update
 * before anything is sent. The email goes through the outbox (durable,
 * retried, suppression and quota in the shared send path).
 *
 * The link in the email and in the notification carries a signed token for
 * that one booking, so the customer can rate it without signing in (see
 * ReviewLinkTokenService). An activity that ended more than 30 days ago is
 * not asked about: its link would already be expired.
 *
 * Launch backlog: the first run after deploy stores `now − 30 days` as
 * `platform_settings.reviewAskFloor`, once; bookings that ended before the
 * floor are never asked, and the floor is never moved, so the backlog cannot
 * widen later.
 */
@Injectable()
export class ReviewRequestService {
  private readonly logger = new Logger(ReviewRequestService.name);

  constructor(
    private prisma: PrismaService,
    private lock: RedisLockService,
    private notifications: NotificationService,
    private tokens: ReviewLinkTokenService,
  ) {}

  /**
   * Every 15 minutes. With several API instances only one runs each tick (the
   * Redis leader lock); the lock outlives a crashed run by 10 minutes at most,
   * so the next tick is never blocked. The ledger claims below are what make
   * an ask go out once even if two runs do overlap.
   */
  @Cron('*/15 * * * *', { timeZone: REVIEW_ASK_TIMEZONE })
  async askDue() {
    await this.lock.withLeaderLock('cron:review-requests', 10 * 60_000, async () => {
      await this.run();
    });
  }

  async run(now: Date = new Date()): Promise<{ firstAsks: number; secondAsks: number; floor: Date }> {
    const floor = await this.ensureFloor(now);
    // Outside 09:00-22:00 nothing is sent; whatever is due waits for 09:00.
    if (!isAskHour(now)) return { firstAsks: 0, secondAsks: 0, floor };
    const firstAsks = await this.sendFirstAsks(now, floor);
    const secondAsks = await this.sendSecondAsks(now);
    this.logger.log({ event: 'REVIEW_ASKS_SENT', firstAsks, secondAsks, floor: floor.toISOString() });
    return { firstAsks, secondAsks, floor };
  }

  /** The launch floor, set once by the first run (first run wins; never moved). */
  async ensureFloor(now: Date): Promise<Date> {
    const db = this.prisma.client;
    const existing = await db.platformSettings.findUnique({ where: { id: 'default' }, select: { reviewAskFloor: true } });
    if (existing?.reviewAskFloor) return existing.reviewAskFloor;
    const floor = new Date(now.getTime() - REVIEW_ASK_BACKLOG_DAYS * DAY_MS);
    if (!existing) {
      await db.platformSettings.upsert({ where: { id: 'default' }, create: { id: 'default' }, update: {} });
    }
    // Conditional: only a still-null floor is written, so two first runs agree.
    await db.platformSettings.updateMany({ where: { id: 'default', reviewAskFloor: null }, data: { reviewAskFloor: floor } });
    const after = await db.platformSettings.findUniqueOrThrow({ where: { id: 'default' }, select: { reviewAskFloor: true } });
    return after.reviewAskFloor ?? floor;
  }

  /**
   * Completed bookings that ended at least three hours ago, on/after the floor
   * and within the last 30 days, not refunded, customer and listing still
   * live, no review by this customer for this activity, and no ask yet for
   * this customer and activity.
   *
   * "Three hours ago" is judged on the listing's own clock: a booking's end is
   * the wall-clock time of its listing's country, so it is compared with the
   * time in that country (the same for every listing in Qatar). The query
   * takes a wide upper bound and each row is then checked in its own zone.
   * These are hours on that clock: in a country that changes its clocks the
   * ask is one hour early or late on the two nights of the change.
   */
  async findFirstAskCandidates(now: Date, floor: Date, take = 500): Promise<AskBooking[]> {
    const db = this.prisma.client;
    const nowTagged = taggedNow(now).getTime();
    const oldest = new Date(Math.max(floor.getTime(), nowTagged - REVIEW_LINK_VALID_DAYS * DAY_MS));
    const out: AskBooking[] = [];
    // The latest end that could be three hours old somewhere: the furthest zone ahead is UTC+14.
    const widestCutoff = new Date(now.getTime() + 14 * HOUR_MS - FIRST_ASK_AFTER_HOURS * HOUR_MS);
    const zoneNow = new Map<string, number>();
    const endedThreeHoursAgo = (r: AskBooking): boolean => {
      const tz = r.activity.country?.defaultTimezone ?? REVIEW_ASK_TIMEZONE;
      let local = zoneNow.get(tz);
      if (local === undefined) {
        local = taggedNowOrDefault(now, tz).getTime();
        zoneNow.set(tz, local);
      }
      return r.endDatetime.getTime() + FIRST_ASK_AFTER_HOURS * HOUR_MS <= local;
    };
    // One sequence per customer and activity, even within one run.
    const taken = new Set<string>();
    let after: string | undefined;
    // A booking skipped by the one-ask rule gets no ledger row, so it comes
    // back on every run. A full page of such bookings must not hide the newer
    // ones behind it: read on, page by page, until `take` real candidates are
    // found or the rows run out.
    for (let page = 0; page < FIRST_ASK_MAX_PAGES && out.length < take; page++) {
      const rows = await db.booking.findMany({
        where: {
          status: 'COMPLETED',
          endDatetime: { gte: oldest, lte: widestCutoff },
          reviewRequest: null,
          customer: { deletedAt: null, isDeactivated: false },
          activity: { status: 'ACTIVE', deletedAt: null },
          OR: [{ payment: null }, { payment: { status: { notIn: REFUNDED_PAYMENT_STATES } } }],
        },
        select: {
          id: true, ref: true, customerId: true, activityId: true, endDatetime: true,
          customer: { select: { email: true, fullName: true, preferredLanguage: true } },
          activity: { select: { titleEn: true, titleAr: true, country: { select: { defaultTimezone: true } } } },
        },
        orderBy: [{ endDatetime: 'asc' }, { id: 'asc' }],
        take,
        ...(after ? { cursor: { id: after }, skip: 1 } : {}),
      });
      if (rows.length === 0) break;
      const pairs = rows.map((r) => ({ activityId: r.activityId, customerId: r.customerId }));
      const [reviews, asked] = await Promise.all([
        db.review.findMany({ where: { OR: pairs }, select: { activityId: true, customerId: true } }),
        db.reviewRequest.findMany({ where: { OR: pairs }, select: { activityId: true, customerId: true } }),
      ]);
      const skip = new Set([...reviews, ...asked].map((r) => `${r.activityId}:${r.customerId}`));
      for (const r of rows) {
        if (out.length >= take) break;
        if (!endedThreeHoursAgo(r)) continue; // not due yet on its own clock
        const key = `${r.activityId}:${r.customerId}`;
        if (skip.has(key) || taken.has(key)) continue;
        taken.add(key);
        out.push(r);
      }
      if (rows.length < take) break;
      after = rows[rows.length - 1].id;
    }
    return out;
  }

  private async sendFirstAsks(now: Date, floor: Date): Promise<number> {
    const db = this.prisma.client;
    const candidates = await this.findFirstAskCandidates(now, floor);
    let sent = 0;
    for (const b of candidates) {
      try {
        await db.reviewRequest.create({ data: { bookingId: b.id, customerId: b.customerId, activityId: b.activityId } });
      } catch (err) {
        // Another run claimed this booking first.
        if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') continue;
        throw err;
      }
      const claim = await db.reviewRequest.updateMany({ where: { bookingId: b.id, firstAskedAt: null }, data: { firstAskedAt: now } });
      if (claim.count === 0) continue;
      await this.deliverAsk(b, 'first', now);
      sent += 1;
    }
    return sent;
  }

  private async sendSecondAsks(now: Date): Promise<number> {
    const db = this.prisma.client;
    const due = await db.reviewRequest.findMany({
      where: {
        firstAskedAt: { lte: new Date(now.getTime() - SECOND_ASK_AFTER_DAYS * DAY_MS) },
        secondAskedAt: null, optedOutAt: null, reviewedAt: null,
      },
      select: {
        id: true, bookingId: true, customerId: true, activityId: true,
        booking: {
          select: {
            ref: true, endDatetime: true, status: true,
            payment: { select: { status: true } },
            customer: { select: { email: true, fullName: true, preferredLanguage: true, deletedAt: true, isDeactivated: true } },
            activity: { select: { titleEn: true, titleAr: true, status: true, deletedAt: true } },
          },
        },
      },
      orderBy: { firstAskedAt: 'asc' },
      take: 500,
    });
    let sent = 0;
    for (const r of due) {
      const b = r.booking;
      const reviewed = await db.review.findFirst({ where: { activityId: r.activityId, customerId: r.customerId }, select: { id: true } });
      if (reviewed) {
        await db.reviewRequest.updateMany({ where: { id: r.id, reviewedAt: null }, data: { reviewedAt: now } });
        continue;
      }
      // Same rules as the first ask, checked again: the booking may have been
      // cancelled or refunded, or the listing or the customer removed, since then.
      const askable =
        b.status === 'COMPLETED' && !(b.payment && REFUNDED_PAYMENT_STATES.includes(b.payment.status)) &&
        b.activity.status === 'ACTIVE' && !b.activity.deletedAt && !b.customer.deletedAt && !b.customer.isDeactivated;
      const claim = await db.reviewRequest.updateMany({ where: { id: r.id, secondAskedAt: null }, data: { secondAskedAt: now } });
      if (claim.count === 0) continue;
      if (!askable) {
        // Closed without a send: there is nothing to rate any more.
        this.logger.log({ event: 'REVIEW_ASK_CLOSED_UNASKABLE', bookingId: r.bookingId });
        continue;
      }
      await this.deliverAsk({ id: r.bookingId, ref: b.ref, customerId: r.customerId, activityId: r.activityId, endDatetime: b.endDatetime, customer: b.customer, activity: b.activity }, 'second', now);
      sent += 1;
    }
    return sent;
  }

  /**
   * Email via the outbox (both asks) and the in-app notification (first ask
   * only), in the customer's language. Both links carry the booking's signed
   * token, so they open the stars straight away. The browser push that goes
   * with the notification never carries it (NotificationService takes the
   * token out of every push): it opens the same page with sign-in.
   */
  private async deliverAsk(b: AskBooking, stage: 'first' | 'second', now: Date): Promise<void> {
    const db = this.prisma.client;
    const lang: 'EN' | 'AR' = b.customer.preferredLanguage === 'AR' ? 'AR' : 'EN';
    const title = lang === 'AR' ? (b.activity.titleAr || b.activity.titleEn) : b.activity.titleEn;
    // A reminder can fall after the link's 30 days (first ask near day 30):
    // then the link goes out without a token and opens with sign-in.
    const linkStillValid = reviewLinkExpiry(b.endDatetime).getTime() > taggedNow(now).getTime();
    const token = linkStillValid ? this.tokens.issue(b.id, b.endDatetime) : null;
    if (!b.customer.email.endsWith('@deleted.local')) {
      try {
        await db.emailOutbox.create({
          data: {
            emailType: 'REVIEW_REQUEST',
            recipient: b.customer.email,
            bookingId: b.id,
            payload: {
              customerName: b.customer.fullName,
              activityTitle: b.activity.titleEn,
              activityTitleAr: b.activity.titleAr,
              endDate: b.endDatetime.toISOString(),
              bookingRef: b.ref,
              reminder: stage === 'second',
              ...(token ? { reviewToken: token } : {}),
            },
          },
        });
      } catch (err: unknown) {
        const kind = err instanceof Error ? err.name : 'UnknownError';
        this.logger.error({ event: 'EMAIL_OUTBOX_ENQUEUE_FAILED', bookingId: b.id, kind, emailType: 'REVIEW_REQUEST' });
      }
    }
    if (stage === 'first') {
      await this.notifications.send({
        userId: b.customerId,
        type: 'REVIEW_REQUEST',
        title: lang === 'AR' ? 'كيف كانت تجربتك؟' : 'How was your experience?',
        message: lang === 'AR'
          ? `قيّم ${title} (الحجز ${b.ref}) — يستغرق ذلك ثوانٍ قليلة.`
          : `Rate ${title} (booking ${b.ref}) — it takes a few seconds.`,
        link: token ? `${reviewPath(b.ref)}?t=${token}` : reviewPath(b.ref),
      });
    }
  }

  // ─── The pop-up and the review page ────────────────────────────────────

  private toPrompt(booking: { id: string; ref: string; endDatetime: Date; activity: ReviewPrompt['activity'] }): ReviewPrompt {
    return {
      bookingId: booking.id,
      bookingRef: booking.ref,
      endDate: booking.endDatetime.toISOString(),
      activity: booking.activity,
    };
  }

  /**
   * The next ask to show the signed-in customer, oldest first: asked at least
   * once, not opted out, not reviewed, and not snoozed since the latest ask
   * ("Later" hides it until the next ask; after the second ask, for good).
   */
  async nextPromptFor(customerId: string): Promise<ReviewPrompt | null> {
    const db = this.prisma.client;
    const rows = await db.reviewRequest.findMany({
      where: { customerId, firstAskedAt: { not: null }, optedOutAt: null, reviewedAt: null },
      orderBy: { firstAskedAt: 'asc' },
      take: 10,
      select: {
        id: true, firstAskedAt: true, secondAskedAt: true, snoozedAt: true, activityId: true,
        booking: {
          select: {
            id: true, ref: true, endDatetime: true, status: true,
            payment: { select: { status: true } },
            activity: { select: { id: true, titleEn: true, titleAr: true, slug: true, coverImage: true, status: true, deletedAt: true } },
          },
        },
      },
    });
    for (const r of rows) {
      const latestAsk = r.secondAskedAt ?? r.firstAskedAt!;
      if (r.snoozedAt && r.snoozedAt.getTime() >= latestAsk.getTime()) continue;
      if (r.booking.activity.status !== 'ACTIVE' || r.booking.activity.deletedAt) continue;
      // Cancelled or refunded after the ask went out: nothing to rate.
      if (r.booking.status !== 'COMPLETED' && r.booking.status !== 'CONFIRMED') continue;
      if (r.booking.payment && REFUNDED_PAYMENT_STATES.includes(r.booking.payment.status)) continue;
      const reviewed = await db.review.findFirst({ where: { activityId: r.activityId, customerId }, select: { id: true } });
      if (reviewed) {
        await db.reviewRequest.updateMany({ where: { id: r.id, reviewedAt: null }, data: { reviewedAt: new Date() } });
        continue;
      }
      const { status: _s, deletedAt: _d, ...activity } = r.booking.activity;
      void _s; void _d;
      return this.toPrompt({ id: r.booking.id, ref: r.booking.ref, endDatetime: r.booking.endDatetime, activity });
    }
    return null;
  }

  /**
   * The review page (/review/<ref>): the customer's own completed or confirmed
   * booking by reference, whether or not it was asked yet (the WhatsApp agent
   * may send the link first). 404 for another customer's reference.
   */
  async promptByRef(
    customerId: string,
    ref: string,
  ): Promise<{ prompt: ReviewPrompt; alreadyReviewed: boolean; canReview: boolean; googleReviewUrl: string }> {
    const db = this.prisma.client;
    const booking = await db.booking.findFirst({
      where: { ref: { equals: ref, mode: 'insensitive' }, customerId },
      select: {
        id: true, ref: true, endDatetime: true, status: true, activityId: true,
        activity: { select: { id: true, titleEn: true, titleAr: true, slug: true, coverImage: true, status: true, deletedAt: true } },
      },
    });
    if (!booking) throw new NotFoundException('Booking not found');
    const reviewed = await db.review.findFirst({ where: { activityId: booking.activityId, customerId }, select: { id: true } });
    const { status, deletedAt, ...activity } = booking.activity;
    const canReview =
      !reviewed && status === 'ACTIVE' && !deletedAt && (booking.status === 'CONFIRMED' || booking.status === 'COMPLETED');
    // The page shows the Google review link after the stars, whatever the rating.
    return { prompt: this.toPrompt({ ...booking, activity }), alreadyReviewed: !!reviewed, canReview, googleReviewUrl: GOOGLE_REVIEW_URL };
  }

  /** "Later" (snooze until the next ask) or "Don't ask again for this booking". */
  async dismiss(customerId: string, bookingId: string, mode: 'later' | 'never', now: Date = new Date()): Promise<{ ok: true }> {
    const db = this.prisma.client;
    const booking = await db.booking.findFirst({ where: { id: bookingId, customerId }, select: { id: true, activityId: true } });
    if (!booking) throw new NotFoundException('Booking not found');
    const data = mode === 'never' ? { optedOutAt: now } : { snoozedAt: now };
    await db.reviewRequest.upsert({
      where: { bookingId },
      create: { bookingId, customerId, activityId: booking.activityId, ...data },
      update: data,
    });
    return { ok: true };
  }

  /** A review was created: close every open ask for this customer and activity. */
  async markReviewed(customerId: string, activityId: string, now: Date = new Date()): Promise<void> {
    await this.prisma.client.reviewRequest.updateMany({
      where: { customerId, activityId, reviewedAt: null },
      data: { reviewedAt: now },
    }).catch((err: unknown) => {
      const kind = err instanceof Error ? err.name : 'UnknownError';
      this.logger.error({ event: 'REVIEW_REQUEST_MARK_REVIEWED_FAILED', kind });
    });
  }
}
