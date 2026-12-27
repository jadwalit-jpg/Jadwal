import { IsInt, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';
import { REVIEW_COMMENT_MAX } from '../review-comment';

/**
 * The booking reference and the signed token from a review-ask link. Only the
 * size is bounded here: whether the two are well formed is for the service,
 * which gives a malformed link the same answer as a tampered one
 * (403 REVIEW.LINK_INVALID), so the page can show one sentence for both.
 */
export class ReviewLinkDto {
  @IsString()
  @MaxLength(100)
  ref!: string;

  @IsString()
  @MaxLength(500)
  token!: string;
}

export class ReviewLinkSubmitDto extends ReviewLinkDto {
  @IsInt()
  @Min(1)
  @Max(5)
  rating!: number;

  @IsOptional()
  @IsString()
  @MaxLength(REVIEW_COMMENT_MAX)
  comment?: string;
}
