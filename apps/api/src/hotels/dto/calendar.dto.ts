import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsInt,
  IsOptional,
  IsPositive,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { HOTEL_LIMITS } from '../hotel-constants';
import { YMD_MESSAGE, YMD_PATTERN } from '../hotel-dates';
import { IsOptionalNotNull, IsTwoDecimalNumber } from './validators';

/** GET .../date-prices?from&to. Both dates are needed. */
export class DatePricesQueryDto {
  @IsString()
  @Matches(YMD_PATTERN, { message: YMD_MESSAGE })
  from!: string;

  @IsString()
  @Matches(YMD_PATTERN, { message: YMD_MESSAGE })
  to!: string;
}

/**
 * PUT .../date-prices: set the same values on every date in `dates`.
 * A value left out is not touched. null clears it, so the night goes back to
 * the rate's usual price or the room type's usual minimum stay.
 */
export class SetDatePricesDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(HOTEL_LIMITS.maxDatesPerRequest)
  @ArrayUnique()
  @IsString({ each: true })
  @Matches(YMD_PATTERN, { each: true, message: YMD_MESSAGE })
  dates!: string[];

  @IsOptional()
  @IsTwoDecimalNumber()
  @IsPositive()
  @Max(HOTEL_LIMITS.maxPricePerNight)
  refundablePrice?: number | null;

  @IsOptional()
  @IsTwoDecimalNumber()
  @IsPositive()
  @Max(HOTEL_LIMITS.maxPricePerNight)
  nonRefundablePrice?: number | null;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(HOTEL_LIMITS.maxMinNights)
  minNights?: number | null;
}

/** GET .../blocks?from&to. Send both dates, or neither for the blocks still ahead. */
export class RoomBlocksQueryDto {
  @IsOptional()
  @IsString()
  @Matches(YMD_PATTERN, { message: YMD_MESSAGE })
  from?: string;

  @IsOptional()
  @IsString()
  @Matches(YMD_PATTERN, { message: YMD_MESSAGE })
  to?: string;
}

/** POST .../blocks: close the nights startDate..endDate, both included. */
export class CreateRoomBlockDto {
  @IsString()
  @Matches(YMD_PATTERN, { message: YMD_MESSAGE })
  startDate!: string;

  @IsString()
  @Matches(YMD_PATTERN, { message: YMD_MESSAGE })
  endDate!: string;

  /** How many rooms to close. null or left out = all rooms of this type. */
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(HOTEL_LIMITS.maxRoomsPerType)
  rooms?: number | null;

  @IsOptionalNotNull()
  @IsString()
  @MaxLength(200)
  note?: string;
}
