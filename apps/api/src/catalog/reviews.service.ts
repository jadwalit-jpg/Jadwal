import { BadRequestException, GoneException, Injectable, NotFoundException } from '@nestjs/common';
import { PaymentStatus, Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { NotificationService } from '../common/services/notification.service';
import {
  BusinessBadRequestException,
  BusinessConflictException,
  BusinessForbiddenException,
} from '../common/exceptions/business-exception';
import {
  BOOKING_REF_PATTERN,
  REFUNDED_PAYMENT_STATES,
  REVIEW_ASK_TIMEZONE,
  ReviewRequestService,
  taggedNow,
} from './review-request.service';
import { ReviewLinkTokenService, reviewLinkExpiry } from './review-link-token.service';
import {
  COMMENT_PENDING,
  REVIEW_COMMENT_MAX,
  cleanReviewComment,
  commentLength,
} from './review-comment';

/** A review link that is malformed, tampered with, or made for another booking. One answer for all three. */
function invalidLink(): BusinessForbiddenException {
  return new BusinessForbiddenException('REVIEW.LINK_INVALID', 'This review link is not valid. Sign in to rate your booking.');
}

/**
 * Reviews: the one place a review is created, whether the customer is signed
 * in or came through the signed link in the review-ask email or notification.
 *
 * A review is the stars (1 to 5) and an optional comment. The stars count
 * straight away. The comment is stored as PENDING and is shown publicly only
 * after an admin approves it.
 */
@Injectable()
export class ReviewsService {
  constructor(
    private prisma: PrismaService,
    private notifications: NotificationService,
    private reviewRequests: ReviewRequestService,
    private tokens: ReviewLinkTokenService,
  ) {}

  /**
   * Create the customer's review of an activity they booked. Same rules as
   * before comments existed: active listing, a confirmed or completed booking,
   * one review per customer and activity.
   */
  async create(customerId: string, input: { activityId: string; rating: number; comment?: string | null }) {
    const db = this.prisma.client;

    // §B9 — exclude soft-deleted activities (a deleted activity can't
    // accept new reviews even if the customer's old completed booking
    // would otherwise authorise it).
    const activity = await db.activity.findFirst({
      where: { id: input.activityId, deletedAt: null },
      select: { id: true, status: true },
    });
    if (!activity || activity.status !== 'ACTIVE') throw new NotFoundException('Activity not found');

    const hasBooking = await db.booking.findFirst({
      where: { customerId, activityId: input.activityId, status: { in: ['CONFIRMED', 'COMPLETED'] } },
      select: { id: true },
    });
    if (!hasBooking) throw new BadRequestException('You can only review activities you have booked');

    // Fast path / friendly message; the @@unique([activityId, customerId]) DB
    // constraint is the real backstop — two near-simultaneous submits both
    // pass this read, so the constraint (caught below) is what actually
    // prevents the duplicate row.
    const existing = await db.review.findFirst({ where: { customerId, activityId: input.activityId }, select: { id: true } });
    if (existing) throw new BadRequestException('You have already reviewed this activity');

    const comment = cleanReviewComment(input.comment);
    if (comment && commentLength(comment) > REVIEW_COMMENT_MAX) {
      throw new BusinessBadRequestException('REVIEW.COMMENT_TOO_LONG', `A comment can be up to ${REVIEW_COMMENT_MAX} characters.`);
    }

    let review;
    try {
      review = await db.review.create({
        data: {
          activityId: input.activityId,
          customerId,
          rating: input.rating,
          // The comment waits for an admin; the stars count now.
          ...(comment ? { text: comment, commentStatus: COMMENT_PENDING } : {}),
        },
        include: {
          customer: { select: { fullName: true } },
          activity: { select: { titleEn: true, vendor: { select: { userId: true } } } },
        },
      });
    } catch (err) {
      // P2002 = unique-constraint violation → a concurrent request won the
      // race and created the review first. Same response as the pre-check.
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        throw new BadRequestException('You have already reviewed this activity');
      }
      throw err;
    }

    // Close every open review ask for this customer and activity.
    await this.reviewRequests.markReviewed(customerId, input.activityId);

    if (review.activity?.vendor) {
      this.notifications.send({
        userId: review.activity.vendor.userId,
        type: 'REVIEW_RECEIVED',
        title: 'New Review',
        message: `${input.rating}-star review on "${review.activity.titleEn}"`,
      });
    }

    return review;
  }

  /**
   * My Bookings: for each finished booking, whether the customer can still
   * rate it and the stars they gave. One review covers every booking of the
   * same activity.
   */
  async statusForCustomer(customerId: string): Promise<{ items: Array<{ bookingId: string; canRate: boolean; rating: number | null }> }> {
    const db = this.prisma.client;
    const bookings = await db.booking.findMany({
      where: { customerId, status: 'COMPLETED' },
      orderBy: { endDatetime: 'desc' },
      take: 200,
      select: { id: true, activityId: true, activity: { select: { status: true, deletedAt: true } } },
    });
    if (bookings.length === 0) return { items: [] };
    const reviews = await db.review.findMany({
      where: { customerId, activityId: { in: [...new Set(bookings.map((b) => b.activityId))] } },
      select: { activityId: true, rating: true },
    });
    const ratingByActivity = new Map(reviews.map((r) => [r.activityId, r.rating]));
    return {
      items: bookings.map((b) => {
        const rating = ratingByActivity.get(b.activityId) ?? null;
        return {
          bookingId: b.id,
          rating,
          canRate: rating === null && b.activity.status === 'ACTIVE' && !b.activity.deletedAt,
        };
      }),
    };
  }

  // ─── The signed link (no sign-in) ─────────────────────────────────────

  /**
   * The booking a review link points at. Refused when the token is malformed
   * or tampered with, was made for another booking than the reference in the
   * link, belongs to a closed account, or is older than 30 days after the
   * activity ended.
   */
  private async resolveLink(ref: unknown, token: unknown, now: Date) {
    if (typeof ref !== 'string' || !BOOKING_REF_PATTERN.test(ref)) throw invalidLink();
    const verified = this.tokens.verify(token);
    if (!verified.ok) throw invalidLink();

    const booking = await this.prisma.client.booking.findUnique({
      where: { id: verified.bookingId },
      select: {
        id: true, ref: true, customerId: true, activityId: true, status: true, endDatetime: true,
        payment: { select: { status: true } },
        reviewRequest: { select: { reviewedAt: true } },
        customer: { select: { role: true, deletedAt: true, isDeactivated: true } },
      },
    });
    if (!booking || booking.ref.toLowerCase() !== ref.toLowerCase()) throw invalidLink();
    if (booking.customer.role !== 'CUSTOMER' || booking.customer.deletedAt || booking.customer.isDeactivated) throw invalidLink();

    // Booking times are local wall-clock tagged as UTC, so "now" is taken the same way.
    const nowTagged = taggedNow(now, REVIEW_ASK_TIMEZONE).getTime();
    if (nowTagged > verified.expiresAt.getTime() || nowTagged > reviewLinkExpiry(booking.endDatetime).getTime()) {
      throw new GoneException({
        statusCode: 410,
        message: 'This review link has expired. Sign in to rate your booking.',
        errorCode: 'REVIEW.LINK_EXPIRED',
      });
    }
    return booking;
  }

  /** The link rates its own booking only, and only one that was confirmed or completed and not refunded. */
  private static linkBookingRateable(booking: { status: string; payment: { status: PaymentStatus } | null }): boolean {
    if (booking.status !== 'CONFIRMED' && booking.status !== 'COMPLETED') return false;
    return !(booking.payment && REFUNDED_PAYMENT_STATES.includes(booking.payment.status));
  }

  /**
   * The link works until a review is submitted, and not again after that: the
   * ask for this booking stays marked as reviewed even if an admin later
   * deletes the review. (Rating again then needs sign-in.)
   */
  private static linkSpent(booking: { reviewRequest: { reviewedAt: Date | null } | null }): boolean {
    return !!booking.reviewRequest?.reviewedAt;
  }

  /** The review page opened from the link: the booking and whether it can be rated. Nothing about the account. */
  async openLink(ref: unknown, token: unknown, now: Date = new Date()) {
    const booking = await this.resolveLink(ref, token, now);
    const page = await this.reviewRequests.promptByRef(booking.customerId, booking.ref);
    const spent = ReviewsService.linkSpent(booking);
    return {
      ...page,
      alreadyReviewed: page.alreadyReviewed || spent,
      canReview: page.canReview && !spent && ReviewsService.linkBookingRateable(booking),
    };
  }

  /** Rate the link's booking (stars, optional comment). Works once: a second submit is refused. */
  async submitLink(
    ref: unknown,
    token: unknown,
    input: { rating: number; comment?: string | null },
    now: Date = new Date(),
  ): Promise<{ ok: true; rating: number; commentStatus: string | null }> {
    const booking = await this.resolveLink(ref, token, now);
    const db = this.prisma.client;

    const alreadyReviewed = () =>
      new BusinessConflictException('REVIEW.ALREADY_REVIEWED', 'You have already rated this activity.');
    const reviewed = await db.review.findFirst({
      where: { customerId: booking.customerId, activityId: booking.activityId },
      select: { id: true },
    });
    if (reviewed || ReviewsService.linkSpent(booking)) throw alreadyReviewed();

    // The link rates THIS booking only: it has to be one that can be rated.
    const notRateable = () => new BusinessBadRequestException('REVIEW.NOT_RATEABLE', 'This booking cannot be rated.');
    if (!ReviewsService.linkBookingRateable(booking)) throw notRateable();

    try {
      const review = await this.create(booking.customerId, {
        activityId: booking.activityId,
        rating: input.rating,
        comment: input.comment,
      });
      return { ok: true, rating: review.rating, commentStatus: review.commentStatus };
    } catch (err) {
      if (err instanceof NotFoundException) throw notRateable(); // the listing is no longer live
      if (err instanceof BadRequestException && !(err instanceof BusinessBadRequestException)) {
        // A concurrent submit won the race (or the booking stopped being rateable in between).
        const now2 = await db.review.findFirst({
          where: { customerId: booking.customerId, activityId: booking.activityId },
          select: { id: true },
        });
        throw now2 ? alreadyReviewed() : notRateable();
      }
      throw err;
    }
  }

  /** "Don't ask again for this booking", from the link. */
  async dismissLink(ref: unknown, token: unknown, now: Date = new Date()): Promise<{ ok: true }> {
    const booking = await this.resolveLink(ref, token, now);
    return this.reviewRequests.dismiss(booking.customerId, booking.id, 'never', now);
  }
}
