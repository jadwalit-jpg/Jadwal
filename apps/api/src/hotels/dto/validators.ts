import { Transform } from 'class-transformer';
import { isURL, registerDecorator, ValidateIf, ValidationOptions } from 'class-validator';

/**
 * "May be left out, but not null." class-validator's own @IsOptional() also
 * lets null through, and null would then reach a column that cannot hold it.
 * Use @IsOptional() only on fields where null has a meaning (clear the value).
 */
export function IsOptionalNotNull() {
  return ValidateIf((_object, value) => value !== undefined);
}

/**
 * For a list of photos: a photo named twice is kept once, the first time it
 * appears. The repeat is dropped before the list is checked, so it is not
 * counted against the limit and the request is not refused for it.
 */
export function DropRepeats() {
  return Transform(({ value }: { value: unknown }) => (Array.isArray(value) ? [...new Set(value)] : value));
}

const IMAGE_URL_MAX = 2000;

/**
 * A photo is the address the upload endpoint returned: an http(s) URL, or a
 * path on this site that starts with one slash. The activity forms only ask
 * for a string; hotels also refuse text that is not an address at all.
 */
export function isHotelImageUrl(value: unknown): boolean {
  if (typeof value !== 'string' || value.length === 0 || value.length > IMAGE_URL_MAX) return false;
  if (value.startsWith('/')) return !value.startsWith('//') && !/[\s\\]/.test(value);
  return isURL(value, { protocols: ['http', 'https'], require_protocol: true, require_tld: false });
}

export function IsHotelImageUrl(validationOptions?: ValidationOptions) {
  return function (object: object, propertyName: string) {
    registerDecorator({
      name: 'isHotelImageUrl',
      target: object.constructor,
      propertyName,
      options: { message: `${propertyName} must hold photo addresses`, ...validationOptions },
      validator: { validate: (value: unknown) => isHotelImageUrl(value) },
    });
  };
}

/**
 * A number with at most two decimals: a price or a percentage.
 *
 * Use this instead of @IsNumber({ maxDecimalPlaces: 2 }). That check reads the
 * decimals from the number's text, JavaScript writes a very small number as
 * "1e-7", and the check then throws: the request ends in a 500, not a 400.
 * Here a number passes when rounding it to two decimals changes nothing.
 */
export function isTwoDecimalNumber(value: unknown): boolean {
  return typeof value === 'number' && Number.isFinite(value) && Number(value.toFixed(2)) === value;
}

export function IsTwoDecimalNumber(validationOptions?: ValidationOptions) {
  return function (object: object, propertyName: string) {
    registerDecorator({
      name: 'isTwoDecimalNumber',
      target: object.constructor,
      propertyName,
      options: { message: `${propertyName} must be a number with at most 2 decimals`, ...validationOptions },
      validator: { validate: (value: unknown) => isTwoDecimalNumber(value) },
    });
  };
}

/** HH:mm, the same check the activity forms use for check-in and check-out. */
export const HH_MM_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;
