import {
  ArrayMaxSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsPositive,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { ACTIVITY_TITLE_MESSAGE, ACTIVITY_TITLE_REGEX } from '../../common/validators/name-allowlist';
import { HOTEL_AMENITIES, HOTEL_LIMITS } from '../hotel-constants';
import { DropRepeats, HH_MM_PATTERN, IsHotelImageUrl, IsOptionalNotNull, IsTwoDecimalNumber } from './validators';

/**
 * PATCH /vendor/hotels/:id. Every field may be left out.
 *
 * NO starRating AND NO commissionPct ON PURPOSE. Only an admin sets them. The
 * global ValidationPipe refuses unknown fields, so a vendor who sends one
 * gets a 400. The admin body is AdminUpdateHotelDetailsDto below.
 */
export class UpdateHotelDetailsDto {
  @IsOptionalNotNull()
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  @Matches(ACTIVITY_TITLE_REGEX, { message: ACTIVITY_TITLE_MESSAGE })
  titleEn?: string;

  @IsOptionalNotNull()
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  @Matches(ACTIVITY_TITLE_REGEX, { message: ACTIVITY_TITLE_MESSAGE })
  titleAr?: string;

  // A new hotel starts with empty descriptions and address, so empty text is
  // allowed here. The hotel cannot go live until they are filled in.
  @IsOptionalNotNull()
  @IsString()
  @MaxLength(5000)
  descriptionEn?: string;

  @IsOptionalNotNull()
  @IsString()
  @MaxLength(5000)
  descriptionAr?: string;

  @IsOptionalNotNull()
  @IsUUID()
  cityId?: string;

  /** null takes the hotel out of its area. */
  @IsOptional()
  @IsUUID()
  areaId?: string | null;

  @IsOptionalNotNull()
  @IsString()
  @MaxLength(500)
  locationAddress?: string;

  @IsOptionalNotNull()
  @IsNumber()
  @Min(-90)
  @Max(90)
  locationLat?: number;

  @IsOptionalNotNull()
  @IsNumber()
  @Min(-180)
  @Max(180)
  locationLng?: number;

  /** null removes the cover photo. */
  @IsOptional()
  @IsHotelImageUrl()
  coverImage?: string | null;

  // The real limit (cover + gallery) is checked in the service so the answer
  // carries HOTEL.TOO_MANY_PHOTOS. This cap only keeps the request small.
  // The service also takes the cover photo out of the gallery.
  @DropRepeats()
  @IsOptionalNotNull()
  @IsArray()
  @ArrayMaxSize(50)
  @IsHotelImageUrl({ each: true })
  gallery?: string[];

  @IsOptionalNotNull()
  @IsString()
  @Matches(HH_MM_PATTERN, { message: 'checkInTime must be a valid time (HH:MM)' })
  checkInTime?: string;

  @IsOptionalNotNull()
  @IsString()
  @Matches(HH_MM_PATTERN, { message: 'checkOutTime must be a valid time (HH:MM)' })
  checkOutTime?: string;

  @IsOptionalNotNull()
  @IsArray()
  @ArrayUnique()
  @IsIn(HOTEL_AMENITIES as readonly string[], { each: true })
  amenities?: string[];

  /** 0 = no free children; N = children under N stay free. */
  @IsOptionalNotNull()
  @IsInt()
  @Min(0)
  @Max(HOTEL_LIMITS.kidsFreeUnderAgeMax)
  kidsFreeUnderAge?: number;

  @IsOptionalNotNull()
  @IsBoolean()
  freeKidsDontCount?: boolean;

  /** Per extra bed per night. null = the hotel offers no extra beds. */
  @IsOptional()
  @IsTwoDecimalNumber()
  @IsPositive()
  @Max(HOTEL_LIMITS.maxPricePerNight)
  extraBedPrice?: number | null;

  /** Per room per night. null = no breakfast offered. */
  @IsOptional()
  @IsTwoDecimalNumber()
  @IsPositive()
  @Max(HOTEL_LIMITS.maxPricePerNight)
  breakfastPrice?: number | null;

  /** Free cancellation ends this many hours before check-in. */
  @IsOptionalNotNull()
  @IsInt()
  @Min(0)
  @Max(HOTEL_LIMITS.freeCancelHoursMax)
  freeCancelHours?: number;
}

/** PATCH /admin/hotels/:id: the vendor's fields plus the star class. */
export class AdminUpdateHotelDetailsDto extends UpdateHotelDetailsDto {
  /** null removes the star class. */
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(5)
  starRating?: number | null;
}
