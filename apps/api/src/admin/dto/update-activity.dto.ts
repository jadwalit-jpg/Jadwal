import {
  IsString,
  IsNotEmpty,
  IsNumber,
  IsInt,
  IsEnum,
  IsOptional,
  IsArray,
  IsBoolean,
  Min,
  Max,
  MaxLength,
  Matches,
  ValidateNested,
  ArrayMaxSize,
} from 'class-validator';
import { Type } from 'class-transformer';
import { ACTIVITY_TITLE_REGEX, ACTIVITY_TITLE_MESSAGE } from '../../common/validators/name-allowlist';
import { IsNotReservedSlug } from '../../common/validators/reserved-slug';
import { SLUG_PATTERN, SLUG_MESSAGE } from '../../common/validators/slug-pattern';
import { GuestTypeItem } from '../../vendor/dto/create-activity.dto';

enum BookingType {
  HOURLY = 'HOURLY',
  DAILY = 'DAILY',
}

enum PricingModel {
  PER_PERSON = 'PER_PERSON',
  PER_UNIT = 'PER_UNIT',
}

enum ActivityStatus {
  PENDING = 'PENDING',
  ACTIVE = 'ACTIVE',
  BLOCKED = 'BLOCKED',
}

class ExtraServiceItem {
  @IsString()
  @IsNotEmpty()
  name!: string;

  /**
   * Arabic name — optional, mirrors the vendor-side
   * ExtraServiceItem.nameAr. Pre-bilingual rows have this missing and
   * fall back to `name` for the Arabic locale. MaxLength matches the
   * vendor DTO so PATCH and POST stay symmetric.
   */
  @IsString()
  @IsOptional()
  @MaxLength(200)
  nameAr?: string;

  @IsNumber()
  @Min(0)
  price!: number;

  @IsBoolean()
  perPerson!: boolean;

  /** Charge a per-person add-on for every guest in the booking (see vendor ExtraServiceItem.wholeGroup). */
  @IsBoolean()
  @IsOptional()
  wholeGroup?: boolean;
}

export class UpdateActivityDto {
  @IsString() @IsNotEmpty() @MaxLength(200) @Matches(ACTIVITY_TITLE_REGEX, { message: ACTIVITY_TITLE_MESSAGE }) @IsOptional()
  titleEn?: string;

  @IsString() @IsNotEmpty() @MaxLength(200) @Matches(ACTIVITY_TITLE_REGEX, { message: ACTIVITY_TITLE_MESSAGE }) @IsOptional()
  titleAr?: string;

  // Same slug contract as vendor create/update: a-z/0-9/hyphen, not reserved.
  @IsString() @IsNotEmpty() @MaxLength(120) @Matches(SLUG_PATTERN, { message: SLUG_MESSAGE }) @IsNotReservedSlug() @IsOptional()
  slug?: string;

  @IsString() @IsNotEmpty() @MaxLength(5000) @IsOptional()
  descriptionEn?: string;

  @IsString() @IsNotEmpty() @MaxLength(5000) @IsOptional()
  descriptionAr?: string;

  @IsString() @IsNotEmpty() @IsOptional()
  categoryId?: string;

  @IsString() @IsOptional()
  subCategoryId?: string;

  @IsNumber() @Min(0) @IsOptional()
  pricePerPerson?: number;

  @IsEnum(BookingType) @IsOptional()
  bookingType?: BookingType;

  @IsInt() @Min(1) @IsOptional()
  durationValue?: number;

  @IsEnum(PricingModel) @IsOptional()
  pricingModel?: PricingModel;

  // Minimum guests charged on a PER_PERSON listing (see vendor DTO).
  @IsInt() @Min(1) @Max(500) @IsOptional()
  minGuests?: number;

  // Format only (any valid HH:MM). The 30-min-grid rule for HOURLY is enforced in
  // assertHourlyTimesConsistent so DAILY check-in/out isn't over-restricted.
  @IsString() @IsOptional()
  @Matches(/^([01]\d|2[0-3]):[0-5]\d$/, { message: 'checkInTime must be a valid time (HH:MM)' })
  checkInTime?: string;

  @IsString() @IsOptional()
  @Matches(/^([01]\d|2[0-3]):[0-5]\d$/, { message: 'checkOutTime must be a valid time (HH:MM)' })
  checkOutTime?: string;

  @IsInt() @Min(1) @Max(10000) @IsOptional()
  capacity?: number;

  @IsNumber() @IsOptional()
  locationLat?: number;

  @IsNumber() @IsOptional()
  locationLng?: number;

  @IsString() @IsNotEmpty() @MaxLength(500) @IsOptional()
  locationAddress?: string;

  @IsString() @IsNotEmpty() @IsOptional()
  cityId?: string;

  @IsString() @IsOptional()
  coverImage?: string;

  @IsArray() @IsString({ each: true }) @IsOptional()
  gallery?: string[];

  @IsString() @MaxLength(2000) @IsOptional()
  cancellationPolicy?: string;

  @IsOptional() @IsArray() @ValidateNested({ each: true }) @Type(() => ExtraServiceItem) @ArrayMaxSize(50)
  extraServices?: ExtraServiceItem[];

  /** Guest types priced apart from adults (kids prices). Empty list = none. */
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => GuestTypeItem)
  @ArrayMaxSize(10)
  guestTypes?: GuestTypeItem[];

  /** Label of the adults picker when the listing has guest types, e.g. "Adults (11+)". */
  @IsOptional()
  @IsString()
  @MaxLength(60)
  adultLabel?: string;

  @IsOptional()
  @IsString()
  @MaxLength(60)
  adultLabelAr?: string;

  @IsArray() @IsString({ each: true }) @IsOptional()
  activeDays?: string[];

  @IsBoolean() @IsOptional()
  hasUnits?: boolean;

  @IsInt() @Min(0) @IsOptional()
  unitCount?: number;

  @IsInt() @Min(1) @IsOptional()
  unitCapacity?: number;

  @IsEnum(ActivityStatus) @IsOptional()
  status?: ActivityStatus;
}
