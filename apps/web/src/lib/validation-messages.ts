/**
 * Arabic for the form checks in lib/validation.ts.
 *
 * The checks return a plain English sentence ("Full name is required"). An
 * Arabic page showed that sentence as it was. This table gives each sentence a
 * key under `validation.*` in the locale files, the same way
 * lib/api-error-messages.ts does for the API's sentences.
 *
 * WHY A TABLE AND NOT A `key` ON EACH RESULT
 * -----------------------------------------
 * lib/validation.ts is imported by 25 pages (admin and vendor screens use its
 * `sanitize`), and the build puts a full copy of it in each page's bundle. A
 * key on every result added about 1 KB to each of those 25 copies. This file
 * is re-exported by lib/api-error.ts, which every page already loads once, so
 * the table is shipped one time and lib/validation.ts stays as it was.
 */
import type { ValidationResult } from '@/lib/validation';

/** Exact sentence -> key under `validation.`. */
const EXACT: Record<string, string> = {
  'Email is required': 'emailRequired',
  'Invalid email address': 'emailInvalid',
  'Email is too long': 'emailTooLong',
  'Password is required': 'passwordRequired',
  'Password must be at least 8 characters': 'passwordMin',
  'Password is too long': 'passwordTooLong',
  'Password must contain at least one lowercase letter': 'passwordLowercase',
  'Password must contain at least one uppercase letter': 'passwordUppercase',
  'Password must contain at least one number': 'passwordNumber',
  'Full name is required': 'nameRequired',
  'Name is too short': 'nameTooShort',
  'Name is too long': 'nameTooLong',
  'Name cannot contain numbers': 'nameNoNumbers',
  'Name contains invalid characters': 'nameInvalidChars',
  'Business name (English) is required': 'businessNameEnRequired',
  'Business name (Arabic) is required': 'businessNameArRequired',
  'Business name is too long': 'businessNameTooLong',
  'English business name must use English letters — enter Arabic in the Arabic name field.':
    'businessNameEnLatinOnly',
  'English business name contains invalid characters': 'businessNameEnInvalid',
  'Arabic business name must include Arabic text — enter English in the English name field.':
    'businessNameArArabicOnly',
  'Arabic business name contains invalid characters': 'businessNameArInvalid',
  'Phone number must contain only digits': 'phoneDigitsOnly',
  'Invalid phone number': 'phoneInvalid',
  'Slug is required': 'slugRequired',
  'Slug must be lowercase letters, numbers, and hyphens only': 'slugInvalid',
  'Slug is too long': 'slugTooLong',
};

/**
 * "Expected 8 digits for Qatar (+974 XXXXXXXX)": the count, the country label
 * (English text) and the dialling pattern (Arabic text) become parameters.
 */
const PHONE_LENGTH = /^Expected (\d{1,2}) digits for ([^()]{1,40}\((\+\d{1,4} X{1,15})\))$/;

export interface KnownValidationMessage {
  /** Full locale key, e.g. `validation.nameRequired`. */
  key: string;
  params?: Record<string, string | number>;
}

/** The locale key for one of the form checks' English sentences, if it is a known one. */
export function knownValidationMessage(error: string): KnownValidationMessage | null {
  if (Object.prototype.hasOwnProperty.call(EXACT, error)) {
    return { key: `validation.${EXACT[error]}` };
  }
  const phone = PHONE_LENGTH.exec(error);
  if (phone) {
    return {
      key: 'validation.phoneExpectedDigits',
      params: { digits: Number(phone[1]), label: phone[2], example: phone[3] },
    };
  }
  return null;
}

type Translate = (key: string, options: Record<string, unknown>) => string;

/**
 * The message for a failed check in the page's language; '' when it passed.
 * The English locale text of each key is the check's own sentence, so English
 * pages read exactly as before (test/lib/validation-messages.test.ts holds
 * the two together). A sentence that is not in the table is shown as it is.
 */
export function validationMessage(result: ValidationResult, t: Translate): string {
  if (result.valid) return '';
  const known = knownValidationMessage(result.error);
  if (!known) return result.error;
  return t(known.key, { defaultValue: result.error, ...(known.params ?? {}) });
}

/** Every key the table can return (for the locale-file test). */
export const KNOWN_VALIDATION_KEYS: string[] = [
  ...Array.from(new Set(Object.values(EXACT))).map((k) => `validation.${k}`),
  'validation.phoneExpectedDigits',
];
