import { Transform } from 'class-transformer';
import { IsInt, IsNotEmpty, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min } from 'class-validator';
import { COUNTRY_NAME_MESSAGE, COUNTRY_NAME_REGEX } from '../../common/validators/name-allowlist';
import { HOTEL_LIMITS } from '../hotel-constants';
import { IsOptionalNotNull } from './validators';

/**
 * An area name is saved with single spaces: "West  Bay" becomes "West Bay".
 * Without this the two would count as different names and a city could hold
 * the same area twice.
 */
const SingleSpaces = () =>
  Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : value,
  );

/** GET /admin/areas and GET /vendor/hotel-areas */
export class AreasQueryDto {
  @IsOptional()
  @IsUUID()
  cityId?: string;
}

/** POST /admin/areas. Names follow the same rules as city names. */
export class CreateAreaDto {
  @IsUUID()
  cityId!: string;

  @SingleSpaces()
  @IsString()
  @IsNotEmpty()
  @MaxLength(HOTEL_LIMITS.areaNameMax)
  @Matches(COUNTRY_NAME_REGEX, { message: COUNTRY_NAME_MESSAGE })
  nameEn!: string;

  @SingleSpaces()
  @IsString()
  @IsNotEmpty()
  @MaxLength(HOTEL_LIMITS.areaNameMax)
  @Matches(COUNTRY_NAME_REGEX, { message: COUNTRY_NAME_MESSAGE })
  nameAr!: string;

  /** Lower comes first. Areas with the same number are listed by name. */
  @IsOptionalNotNull()
  @IsInt()
  @Min(0)
  @Max(10000)
  sortOrder?: number;
}

/** PATCH /admin/areas/:id */
export class UpdateAreaDto {
  @SingleSpaces()
  @IsOptionalNotNull()
  @IsString()
  @IsNotEmpty()
  @MaxLength(HOTEL_LIMITS.areaNameMax)
  @Matches(COUNTRY_NAME_REGEX, { message: COUNTRY_NAME_MESSAGE })
  nameEn?: string;

  @SingleSpaces()
  @IsOptionalNotNull()
  @IsString()
  @IsNotEmpty()
  @MaxLength(HOTEL_LIMITS.areaNameMax)
  @Matches(COUNTRY_NAME_REGEX, { message: COUNTRY_NAME_MESSAGE })
  nameAr?: string;

  @IsOptionalNotNull()
  @IsInt()
  @Min(0)
  @Max(10000)
  sortOrder?: number;
}
