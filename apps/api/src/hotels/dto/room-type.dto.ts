import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsObject,
  IsOptional,
  IsPositive,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';
import { HOTEL_BED_TYPES, HOTEL_LIMITS } from '../hotel-constants';
import { DropRepeats, IsHotelImageUrl, IsOptionalNotNull, IsTwoDecimalNumber } from './validators';

const BED_TYPES = HOTEL_BED_TYPES as readonly string[];

/** One rate of a room type: its nightly price and whether it is on sale. */
export class RoomRateDto {
  @IsTwoDecimalNumber()
  @IsPositive()
  @Max(HOTEL_LIMITS.maxPricePerNight)
  pricePerNight!: number;

  @IsBoolean()
  isActive!: boolean;
}

/**
 * A rate left out is not touched. A rate that was saved once is never
 * removed: send isActive false to take it off sale.
 *
 * @IsObject() is needed next to @ValidateNested(): a list passes the nested
 * check item by item, and a list in place of a rate has no price to save.
 */
export class RoomRatesDto {
  @IsOptionalNotNull()
  @IsObject()
  @ValidateNested()
  @Type(() => RoomRateDto)
  refundable?: RoomRateDto;

  @IsOptionalNotNull()
  @IsObject()
  @ValidateNested()
  @Type(() => RoomRateDto)
  nonRefundable?: RoomRateDto;
}

/** POST .../room-types */
export class CreateRoomTypeDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(HOTEL_LIMITS.nameMax)
  nameEn!: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(HOTEL_LIMITS.nameMax)
  nameAr!: string;

  @IsOptionalNotNull()
  @IsString()
  @MaxLength(HOTEL_LIMITS.roomDescriptionMax)
  descriptionEn?: string;

  @IsOptionalNotNull()
  @IsString()
  @MaxLength(HOTEL_LIMITS.roomDescriptionMax)
  descriptionAr?: string;

  @DropRepeats()
  @IsOptionalNotNull()
  @IsArray()
  @ArrayMaxSize(HOTEL_LIMITS.maxPhotos)
  @IsHotelImageUrl({ each: true })
  photos?: string[];

  @IsIn(BED_TYPES)
  bedType!: string;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(10000)
  sizeSqm?: number | null;

  /** The nightly price covers this many adults. */
  @IsInt()
  @Min(1)
  @Max(HOTEL_LIMITS.maxAdultsPerRoom)
  baseAdults!: number;

  @IsInt()
  @Min(1)
  @Max(HOTEL_LIMITS.maxAdultsPerRoom)
  maxAdults!: number;

  @IsOptionalNotNull()
  @IsInt()
  @Min(0)
  @Max(HOTEL_LIMITS.maxKidsPerRoom)
  maxKids?: number;

  @IsOptionalNotNull()
  @IsInt()
  @Min(0)
  @Max(HOTEL_LIMITS.maxExtraBedsPerRoom)
  maxExtraBeds?: number;

  /** How many rooms of this type the hotel has. */
  @IsInt()
  @Min(1)
  @Max(HOTEL_LIMITS.maxRoomsPerType)
  totalRooms!: number;

  @IsOptionalNotNull()
  @IsInt()
  @Min(1)
  @Max(HOTEL_LIMITS.maxMinNights)
  minNights?: number;

  @IsOptionalNotNull()
  @IsObject()
  @ValidateNested()
  @Type(() => RoomRatesDto)
  rates?: RoomRatesDto;
}

/** PATCH .../room-types/:roomTypeId. The same fields, each one optional. */
export class UpdateRoomTypeDto {
  @IsOptionalNotNull()
  @IsString()
  @IsNotEmpty()
  @MaxLength(HOTEL_LIMITS.nameMax)
  nameEn?: string;

  @IsOptionalNotNull()
  @IsString()
  @IsNotEmpty()
  @MaxLength(HOTEL_LIMITS.nameMax)
  nameAr?: string;

  @IsOptionalNotNull()
  @IsString()
  @MaxLength(HOTEL_LIMITS.roomDescriptionMax)
  descriptionEn?: string;

  @IsOptionalNotNull()
  @IsString()
  @MaxLength(HOTEL_LIMITS.roomDescriptionMax)
  descriptionAr?: string;

  @DropRepeats()
  @IsOptionalNotNull()
  @IsArray()
  @ArrayMaxSize(HOTEL_LIMITS.maxPhotos)
  @IsHotelImageUrl({ each: true })
  photos?: string[];

  @IsOptionalNotNull()
  @IsIn(BED_TYPES)
  bedType?: string;

  /** null removes the size. */
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(10000)
  sizeSqm?: number | null;

  @IsOptionalNotNull()
  @IsInt()
  @Min(1)
  @Max(HOTEL_LIMITS.maxAdultsPerRoom)
  baseAdults?: number;

  @IsOptionalNotNull()
  @IsInt()
  @Min(1)
  @Max(HOTEL_LIMITS.maxAdultsPerRoom)
  maxAdults?: number;

  @IsOptionalNotNull()
  @IsInt()
  @Min(0)
  @Max(HOTEL_LIMITS.maxKidsPerRoom)
  maxKids?: number;

  @IsOptionalNotNull()
  @IsInt()
  @Min(0)
  @Max(HOTEL_LIMITS.maxExtraBedsPerRoom)
  maxExtraBeds?: number;

  @IsOptionalNotNull()
  @IsInt()
  @Min(1)
  @Max(HOTEL_LIMITS.maxRoomsPerType)
  totalRooms?: number;

  @IsOptionalNotNull()
  @IsInt()
  @Min(1)
  @Max(HOTEL_LIMITS.maxMinNights)
  minNights?: number;

  @IsOptionalNotNull()
  @IsObject()
  @ValidateNested()
  @Type(() => RoomRatesDto)
  rates?: RoomRatesDto;
}

/**
 * PUT .../room-types/order: every room type of the hotel, first on the page
 * first. The service checks the list against the hotel (HOTEL.ORDER_MISMATCH),
 * so a repeated or missing id gets that answer too.
 */
export class RoomTypeOrderDto {
  @IsArray()
  @ArrayMaxSize(200)
  @IsUUID('all', { each: true })
  ids!: string[];
}

/**
 * PATCH /vendor/hotels/:id/room-types/:roomTypeId/status. A hotel may only
 * pause and resume a room type; approving and refusing is the admin's.
 */
export class VendorRoomTypeStatusDto {
  @IsIn(['ACTIVE', 'INACTIVE'])
  status!: 'ACTIVE' | 'INACTIVE';
}
