import {
  Controller, Post, Get, Param, Body, ParseUUIDPipe,
  UseGuards, ForbiddenException, NotFoundException,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { RATE_LIMIT_INTERACTION, RATE_LIMIT_VENDOR, RATE_LIMIT_AUTH } from '../common/throttle-config';
import { PrismaService } from '../prisma/prisma.service';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { RequestUser } from '../auth/interfaces/request-user.interface';
import { CreateReviewDto } from './dto/create-review.dto';
import { ToggleLikeDto } from './dto/toggle-like.dto';
import { DismissReviewPromptDto } from './dto/dismiss-review-prompt.dto';
import { BOOKING_REF_PATTERN, ReviewRequestService } from './review-request.service';
import { ReviewsService } from './reviews.service';

/**
 * Customer interactions — authenticated endpoints for likes, reviews.
 * Base URL: /customer
 */
@Controller('customer')
@UseGuards(JwtAuthGuard)
export class CustomerInteractionController {
  constructor(
    private prisma: PrismaService,
    private reviewRequests: ReviewRequestService,
    private reviews: ReviewsService,
  ) {}

  // ─── Likes ─────────────────────────────────────────────────

  /** Toggle like on an activity — creates if not exists, deletes if exists */
  @Post('likes/toggle')
  @Throttle(RATE_LIMIT_INTERACTION)
  async toggleLike(
    @CurrentUser() user: RequestUser,
    @Body() dto: ToggleLikeDto,
  ) {
    if (user.role !== 'CUSTOMER') throw new ForbiddenException('Only customers can like activities');

    // Verify activity exists, is active, and not soft-deleted (§B9).
    // A hotel id answers 404 here, like an id that does not exist.
    const activity = await this.prisma.client.activity.findFirst({
      where: { id: dto.activityId, deletedAt: null, listingType: 'ACTIVITY' },
      select: { id: true, status: true },
    });
    if (!activity || activity.status !== 'ACTIVE') throw new NotFoundException('Activity not found');

    const existing = await this.prisma.client.like.findUnique({
      where: { activityId_userId: { activityId: dto.activityId, userId: user.id } },
    });

    if (existing) {
      await this.prisma.client.like.delete({ where: { id: existing.id } });
      return { liked: false };
    }

    await this.prisma.client.like.create({
      data: { activityId: dto.activityId, userId: user.id },
    });
    return { liked: true };
  }

  /** Get like status + count for a specific activity */
  @Get('likes/:activityId')
  @Throttle(RATE_LIMIT_VENDOR)
  async getLikeStatus(
    @CurrentUser() user: RequestUser,
    @Param('activityId') activityId: string,
  ) {
    const [count, myLike] = await Promise.all([
      this.prisma.client.like.count({ where: { activityId } }),
      this.prisma.client.like.findUnique({
        where: { activityId_userId: { activityId, userId: user.id } },
        select: { id: true },
      }),
    ]);
    return { count, liked: !!myLike };
  }

  /** Get all activities the current user has liked */
  @Get('likes')
  @Throttle(RATE_LIMIT_INTERACTION)
  async getMyLikes(@CurrentUser() user: RequestUser) {
    const likes = await this.prisma.client.like.findMany({
      // The cards link to /activity/<slug>, which a hotel does not have.
      where: { userId: user.id, activity: { listingType: 'ACTIVITY' } },
      select: {
        activityId: true,
        activity: {
          select: {
            id: true,
            titleEn: true,
            titleAr: true,
            slug: true,
            coverImage: true,
            pricePerPerson: true,
            pricingModel: true,
            city: { select: { nameEn: true, nameAr: true } },
            country: { select: { currencyCode: true, nameEn: true, nameAr: true } },
            _count: { select: { reviews: true } },
          },
        },
      },
      orderBy: { createdAt: 'desc' },
    });
    return likes.map((l) => l.activity);
  }

  // ─── Reviews ───────────────────────────────────────────────

  /**
   * Submit a review (stars, optional comment) — the customer must have a
   * confirmed or completed booking for this activity. Rate limited.
   */
  @Post('reviews')
  @Throttle(RATE_LIMIT_AUTH)
  async createReview(
    @CurrentUser() user: RequestUser,
    @Body() dto: CreateReviewDto,
  ) {
    if (user.role !== 'CUSTOMER') throw new ForbiddenException('Only customers can write reviews');
    return this.reviews.create(user.id, { activityId: dto.activityId, rating: dto.rating, comment: dto.comment });
  }

  /** My Bookings: which finished bookings can still be rated, and the stars already given. */
  @Get('review-status')
  @Throttle(RATE_LIMIT_INTERACTION)
  async reviewStatus(@CurrentUser() user: RequestUser) {
    if (user.role !== 'CUSTOMER') return { items: [] };
    return this.reviews.statusForCustomer(user.id);
  }

  // ─── Review asks (pop-up + /review/<ref> page) ───────────────────

  /** The next review ask to show the signed-in customer, or null. */
  @Get('review-prompts/next')
  @Throttle(RATE_LIMIT_INTERACTION)
  async nextReviewPrompt(@CurrentUser() user: RequestUser) {
    if (user.role !== 'CUSTOMER') return { prompt: null };
    return { prompt: await this.reviewRequests.nextPromptFor(user.id) };
  }

  /** The review page: the customer's own booking by reference (404 otherwise). */
  @Get('review-prompts/by-ref/:ref')
  @Throttle(RATE_LIMIT_INTERACTION)
  async reviewPromptByRef(@CurrentUser() user: RequestUser, @Param('ref') ref: string) {
    if (user.role !== 'CUSTOMER') throw new ForbiddenException('Only customers can review');
    if (!BOOKING_REF_PATTERN.test(ref)) throw new NotFoundException('Booking not found');
    return this.reviewRequests.promptByRef(user.id, ref);
  }

  /** "Later" (hidden until the next ask) or "Don't ask again for this booking". */
  @Post('review-prompts/:bookingId/dismiss')
  @Throttle(RATE_LIMIT_INTERACTION)
  async dismissReviewPrompt(
    @CurrentUser() user: RequestUser,
    @Param('bookingId', ParseUUIDPipe) bookingId: string,
    @Body() dto: DismissReviewPromptDto,
  ) {
    if (user.role !== 'CUSTOMER') throw new ForbiddenException('Only customers can review');
    return this.reviewRequests.dismiss(user.id, bookingId, dto.mode);
  }
}
