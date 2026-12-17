import { IsString, IsOptional, IsNumber, IsBoolean, Min, Max, MaxLength, MinLength, IsEmail, ValidateIf } from 'class-validator';
import { Type } from 'class-transformer';

export class UpdatePlatformSettingsDto {
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  @Max(100)
  defaultCommissionPct?: number;

  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(100)
  platformName?: string;

  @IsOptional()
  @IsString()
  @IsEmail()
  @MaxLength(255)
  supportEmail?: string;

  @IsOptional()
  @IsString()
  @MaxLength(30)
  supportPhone?: string;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  aboutText?: string;

  /**
   * The one switch for hotels on the customer side ("Stays"). It may be left
   * out, but null is refused: @IsOptional() would let null through to a
   * column that cannot hold it, and the answer would be a 500.
   */
  @ValidateIf((_object, value) => value !== undefined)
  @IsBoolean()
  staysEnabled?: boolean;
}
