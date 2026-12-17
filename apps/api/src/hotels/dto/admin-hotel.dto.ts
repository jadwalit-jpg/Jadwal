import {
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateIf,
} from 'class-validator';
import { Type } from 'class-transformer';
import { ACTIVITY_TITLE_MESSAGE, ACTIVITY_TITLE_REGEX } from '../../common/validators/name-allowlist';
import { IsTwoDecimalNumber } from './validators';

const HOTEL_STATUSES = ['PENDING', 'ACTIVE', 'INACTIVE', 'BLOCKED'] as const;

/** GET /admin/hotels */
export class AdminHotelsQueryDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number = 1;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number = 20;

  /** Matches the hotel name (either language) or the vendor's business name. */
  @IsOptional()
  @IsString()
  @MaxLength(200)
  search?: string;

  @IsOptional()
  @IsIn(HOTEL_STATUSES as readonly string[])
  status?: (typeof HOTEL_STATUSES)[number];

  @IsOptional()
  @IsUUID()
  vendorId?: string;
}

/** POST /admin/hotels: an admin adds a hotel to a signed vendor's account. */
export class CreateHotelDto {
  @IsUUID()
  vendorId!: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  @Matches(ACTIVITY_TITLE_REGEX, { message: ACTIVITY_TITLE_MESSAGE })
  titleEn!: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  @Matches(ACTIVITY_TITLE_REGEX, { message: ACTIVITY_TITLE_MESSAGE })
  titleAr!: string;

  @IsUUID()
  cityId!: string;

  @IsOptional()
  @IsUUID()
  areaId?: string | null;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(5)
  starRating?: number | null;

  /** null or left out = the vendor's usual commission. */
  @IsOptional()
  @IsTwoDecimalNumber()
  @Min(0)
  @Max(100)
  commissionPct?: number | null;
}

/** PATCH /admin/hotels/:id/commission. The key must be sent; null = the vendor's usual commission. */
export class UpdateHotelCommissionDto {
  @ValidateIf((_object, value) => value !== null)
  @IsTwoDecimalNumber()
  @Min(0)
  @Max(100)
  commissionPct!: number | null;
}

/**
 * PATCH /admin/hotels/:id/status and
 * PATCH /admin/hotels/:id/room-types/:roomTypeId/status.
 * PENDING is not accepted: only a new or re-sent item is PENDING.
 */
export class AdminStatusDto {
  @IsIn(['ACTIVE', 'INACTIVE', 'BLOCKED'])
  status!: 'ACTIVE' | 'INACTIVE' | 'BLOCKED';

  /** Needed for BLOCKED. The vendor reads it. */
  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;
}
