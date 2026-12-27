import { IsIn, IsOptional } from 'class-validator';
import { PaginationDto } from './query-params.dto';

/** Admin → Reviews list. `comment=pending` keeps only comments waiting for a decision. */
export class AdminReviewsQueryDto extends PaginationDto {
  @IsOptional()
  @IsIn(['pending'])
  comment?: 'pending';
}

/** Approve (show on the listing) or hide (never show) a review's comment. */
export class ModerateReviewCommentDto {
  @IsIn(['approve', 'hide'])
  action!: 'approve' | 'hide';
}
