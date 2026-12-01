import {
  IsString,
  IsNotEmpty,
  IsInt,
  IsNumber,
  IsOptional,
  IsUUID,
  IsArray,
  Min,
  Max,
  MinLength,
  Matches,
  ValidatorConstraint,
  ValidatorConstraintInterface,
  Validate,
  ValidationArguments,
  MaxLength,
  ArrayMaxSize,
} from 'class-validator';

@ValidatorConstraint({ name: 'isValidGuestBreakdown', async: false })
class IsValidGuestBreakdown implements ValidatorConstraintInterface {
  validate(value: unknown, _args: ValidationArguments) {
    if (value === undefined || value === null) return true;
    if (typeof value !== 'object' || Array.isArray(value)) return false;
    const obj = value as Record<string, unknown>;
    if (Object.keys(obj).length > 10) return false; // cap key count
    const KEY_RE = /^[a-zA-Z0-9_]{1,30}$/; // safe alphanumeric + underscore only
    for (const [key, val] of Object.entries(obj)) {
      if (!KEY_RE.test(key)) return false;
      if (typeof val !== 'number' || !Number.isInteger(val) || val < 0) return false;
    }
    return true;
  }

  defaultMessage() {
    return 'guestBreakdown must be an object with string keys and non-negative integer values';
  }
}

/**
 * selectedExtrasQty: add-on NAME → quantity. Names are whatever the vendor
 * typed for the add-on ("Vip cabin", "وجبة غداء", "Photo-shoot"), so keys get
 * the same limits selectedExtras already has (1–200 characters) rather than
 * guestBreakdown's identifier rule, which rejected any name with a space.
 * Prototype keys are refused outright; the service only ever reads own keys
 * that match an add-on the listing offers.
 */
const EXTRAS_QTY_MAX_KEYS = 50;
const EXTRAS_QTY_MAX_KEY_LENGTH = 200;
const EXTRAS_QTY_MAX_VALUE = 500;
const EXTRAS_QTY_FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

@ValidatorConstraint({ name: 'isValidExtrasQty', async: false })
export class IsValidExtrasQty implements ValidatorConstraintInterface {
  validate(value: unknown, _args: ValidationArguments) {
    if (value === undefined || value === null) return true;
    if (typeof value !== 'object' || Array.isArray(value)) return false;
    const entries = Object.entries(value as Record<string, unknown>);
    if (entries.length > EXTRAS_QTY_MAX_KEYS) return false;
    for (const [key, val] of entries) {
      if (typeof key !== 'string' || key.length < 1 || key.length > EXTRAS_QTY_MAX_KEY_LENGTH) return false;
      if (EXTRAS_QTY_FORBIDDEN_KEYS.has(key)) return false;
      if (typeof val !== 'number' || !Number.isInteger(val) || val < 1 || val > EXTRAS_QTY_MAX_VALUE) return false;
    }
    return true;
  }

  defaultMessage() {
    return `selectedExtrasQty must map add-on names (1–${EXTRAS_QTY_MAX_KEY_LENGTH} characters, at most ${EXTRAS_QTY_MAX_KEYS}) to whole quantities from 1 to ${EXTRAS_QTY_MAX_VALUE}`;
  }
}

export class CreateBookingDto {
  @IsUUID('4')
  activityId!: string;

  /**
   * HOURLY: the date to book (YYYY-MM-DD)
   * DAILY:  the check-in date (YYYY-MM-DD)
   */
  @IsString()
  @IsNotEmpty()
  @Matches(/^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/, { message: 'checkInDate must be a valid YYYY-MM-DD date' })
  checkInDate!: string;

  /**
   * HOURLY: the slot start time — on the hour OR half-hour (HH:00 or HH:30).
   * Flex-start booking: any :00/:30 slot within the activity's operating window
   * is valid, subject to end ≤ checkOutTime. Server re-validates regardless.
   * DAILY: omit (not used)
   */
  @IsString()
  @IsOptional()
  @Matches(/^([01]\d|2[0-3]):(00|30)$/, { message: 'slotTime must be on the hour or half-hour (HH:00 or HH:30)' })
  slotTime?: string;

  /**
   * HOURLY only, optional: custom end time for an extended booking.
   * When omitted, endDatetime = slotTime + durationValue hours (single slot,
   * unchanged legacy behaviour). When provided, the customer is requesting a
   * range longer than one slot — the server re-validates that:
   *   (end − start) is a positive integer multiple of durationValue hours,
   *   slotTime ≥ checkInTime, slotEndTime ≤ checkOutTime,
   *   multiplier ≤ MAX_SLOT_UNITS (price/DoS bound).
   * Pricing scales linearly: totalPrice = basePrice × multiplier (× guests for
   * PER_PERSON pricing).
   */
  @IsString()
  @IsOptional()
  @Matches(/^([01]\d|2[0-3]):(00|30)$/, { message: 'slotEndTime must be on the hour or half-hour (HH:00 or HH:30)' })
  slotEndTime?: string;

  /**
   * DAILY only: check-out date (YYYY-MM-DD)
   * HOURLY: omit
   */
  @IsString()
  @IsOptional()
  @Matches(/^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/, { message: 'checkOutDate must be a valid YYYY-MM-DD date' })
  checkOutDate?: string;

  /** Number of guests/seats being booked */
  @IsInt()
  @Min(1)
  @Max(500)
  guests!: number;

  /**
   * Customer-provided phone number for THIS specific booking.
   *
   * Required. May differ from User.phone (the account-level phone) —
   * e.g. customer wants to use their work number for a corporate trip.
   * Vendor uses this to reach the customer about this booking; surfaces
   * in admin + vendor + customer booking views.
   *
   * E.164 format expected: `+<country><digits>`, no spaces / dashes.
   * The frontend `validatePhone()` utility normalises before send. The
   * regex below is intentionally lax (7–15 digits) — strict GCC-length
   * checks are FE-only for UX; backend trusts the regex for safety.
   * 20-char cap matches the DB column size and prevents over-long writes.
   */
  @IsString()
  @IsNotEmpty({ message: 'Booking phone is required' })
  @MaxLength(20, { message: 'Phone is too long' })
  @Matches(/^\+?[0-9]{7,15}$/, { message: 'Phone must be 7–15 digits, optionally starting with +' })
  bookingPhone!: string;

  /** Optional guest age breakdown (e.g. { adults: 2, children: 1 }) */
  @IsOptional()
  @Validate(IsValidGuestBreakdown)
  guestBreakdown?: Record<string, number>;

  /**
   * Client-generated UUID v4 for idempotency.
   * If the same key is submitted twice (network retry, double-click), the second
   * request returns the existing booking instead of creating a duplicate.
   * The frontend should generate this once when the booking form loads.
   */
  /** Names of paid extras the customer selected (must match activity.extraServices names with price > 0) */
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  @MinLength(1, { each: true })
  @MaxLength(200, { each: true })
  @ArrayMaxSize(50)
  selectedExtras?: string[];

  /** Quantity per extra: { "Food": 3, "VIP Upgrade": 1 }. Per-person extras can be 1..guests, per-booking always 1. */
  @IsOptional()
  @Validate(IsValidExtrasQty)
  selectedExtrasQty?: Record<string, number>;

  /** Vendor coupon code to apply (optional — typed manually by customer) */
  @IsOptional()
  @IsString()
  @MaxLength(50)
  @Matches(/^[A-Z0-9_-]+$/i, { message: 'Invalid coupon code format' })
  couponCode?: string;

  /** Claimed platform voucher ID to apply (optional — selected from claimed vouchers) */
  @IsOptional()
  @IsUUID('4')
  voucherId?: string;

  /**
   * Loyalty points to redeem for a discount on this booking. Points are
   * QAR-denominated (1 point = 1 QAR), so fractional amounts (2 dp) are valid.
   */
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(10000000)
  redeemPoints?: number;

  @IsOptional()
  @IsUUID('4')
  @MaxLength(64)
  idempotencyKey?: string;
}
