import { IsUUID, IsInt, Min, Max, IsOptional, IsString, MaxLength } from 'class-validator';
import { REVIEW_COMMENT_MAX } from '../review-comment';

// A review is the stars plus an optional plain-text comment (500 characters at
// most). The comment is stored as PENDING and shown publicly only after an
// admin approves it. The global ValidationPipe (forbidNonWhitelisted) rejects
// any other field, so a client cannot set `text` or the moderation state.
export class CreateReviewDto {
  @IsUUID('4')
  activityId!: string;

  @IsInt()
  @Min(1)
  @Max(5)
  rating!: number;

  @IsOptional()
  @IsString()
  @MaxLength(REVIEW_COMMENT_MAX)
  comment?: string;
}
