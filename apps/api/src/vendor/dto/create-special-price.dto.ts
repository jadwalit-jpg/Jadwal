import {
  IsString, IsNotEmpty, Matches, IsNumber, IsPositive, Max, IsOptional, Validate,
  ValidatorConstraint, ValidatorConstraintInterface, ValidationArguments,
} from 'class-validator';

// YYYY-MM-DD — same shape as the block + booking DTOs (rejects 2026-13-45 at the
// regex level; full calendar validity is re-checked with isValidDate in the core).
const DATE_RE = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;

/**
 * Set a per-date special price on one activity (vendor or admin flow).
 *
 * The activity's effective price on `date` becomes `price` instead of
 * `pricePerPerson`. Format-only validation here; domain rules (real calendar
 * date, not-in-the-past, within the booking horizon, price bounds) are enforced
 * in the shared core where they can't drift between vendor and admin.
 */
/**
 * Optional special price per guest type on this date: { [guestTypeId]: price }
 * (kids prices). Keys are guest type ids (gt_…), never names; a guest type not
 * listed pays its normal price that day. Price 0 = free.
 */
@ValidatorConstraint({ name: 'isValidGuestTypePrices', async: false })
export class IsValidGuestTypePrices implements ValidatorConstraintInterface {
  validate(value: unknown, _args: ValidationArguments) {
    if (value === undefined || value === null) return true;
    if (typeof value !== 'object' || Array.isArray(value)) return false;
    const entries = Object.entries(value as Record<string, unknown>);
    if (entries.length > 10) return false;
    for (const [key, v] of entries) {
      if (!/^gt_[a-z0-9]{4,24}$/.test(key)) return false;
      if (typeof v !== 'number' || !Number.isFinite(v) || v < 0 || v > 1_000_000) return false;
      if (Math.round(v * 100) !== v * 100) return false; // at most 2 decimals
    }
    return true;
  }

  defaultMessage() {
    return 'guestTypePrices must map guest type ids to prices from 0 to 1,000,000 with at most 2 decimals';
  }
}

export class CreateSpecialPriceDto {
  @IsString()
  @IsNotEmpty()
  @Matches(DATE_RE, { message: 'date must be a valid YYYY-MM-DD date' })
  date!: string;

  // Positive, ≤ 2 decimals, with a sane upper bound so a fat-finger / abuse
  // can't store an absurd Decimal. Matches the Decimal(10,2) column.
  @IsNumber({ maxDecimalPlaces: 2 }, { message: 'price must be a number with at most 2 decimal places' })
  @IsPositive({ message: 'price must be greater than 0' })
  @Max(1_000_000, { message: 'price is unreasonably high' })
  price!: number;

  @IsOptional()
  @Validate(IsValidGuestTypePrices)
  guestTypePrices?: Record<string, number>;
}
