import { Body, Controller, HttpCode, Post } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { Public } from '../auth/decorators/public.decorator';
import { RATE_LIMIT_AUTH, RATE_LIMIT_INTERACTION, RATE_LIMIT_WRITE } from '../common/throttle-config';
import { ReviewLinkDto, ReviewLinkSubmitDto } from './dto/review-link.dto';
import { ReviewsService } from './reviews.service';

/**
 * The review page opened from the link in the review-ask email or
 * notification: no sign-in, the signed token in the link stands in for it.
 * The token rates one booking and nothing else; these routes read and write
 * nothing about the account. Every route is rate limited per IP.
 * Base URL: /reviews/link
 */
@Controller('reviews/link')
@Public()
export class ReviewLinkController {
  constructor(private reviews: ReviewsService) {}

  /** The booking behind the link, and whether it can still be rated. */
  @Post('open')
  @HttpCode(200)
  @Throttle(RATE_LIMIT_INTERACTION)
  open(@Body() dto: ReviewLinkDto) {
    return this.reviews.openLink(dto.ref, dto.token);
  }

  /** Stars and an optional comment for the link's booking. */
  @Post('submit')
  @HttpCode(200)
  @Throttle(RATE_LIMIT_AUTH)
  submit(@Body() dto: ReviewLinkSubmitDto) {
    return this.reviews.submitLink(dto.ref, dto.token, { rating: dto.rating, comment: dto.comment });
  }

  /** "Don't ask again for this booking". */
  @Post('dismiss')
  @HttpCode(200)
  @Throttle(RATE_LIMIT_WRITE)
  dismiss(@Body() dto: ReviewLinkDto) {
    return this.reviews.dismissLink(dto.ref, dto.token);
  }
}
