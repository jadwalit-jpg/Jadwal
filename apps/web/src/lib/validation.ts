/**
 * Frontend validation & sanitization utilities.
 * Used across all forms to validate before sending to the API.
 */

// ── Sanitization ──

/**
 * Strip bidirectional text override characters (U+202A–U+202E, U+2066–U+2069)
 * that can be used to disguise malicious URLs or flip displayed text direction.
 */
function stripBidiOverrides(str: string): string {
  // eslint-disable-next-line no-control-regex
  return str.replace(/[\u202A-\u202E\u2066-\u2069\u200F\u200E]/g, '');
}

/** Strip HTML tags, JS protocols, event handlers, bidi overrides, and trim */
export function sanitize(input: string): string {
  return stripBidiOverrides(input)
    .replace(/[<>]/g, '')
    .replace(/javascript:/gi, '')
    .replace(/on\w+\s*=/gi, '')
    .replace(/data\s*:\s*text\/html/gi, '')
    .trim();
}

/** Sanitize all string values in an object (shallow + nested) */
export function sanitizeObject<T extends Record<string, unknown>>(obj: T): T {
  const sanitized = { ...obj };
  for (const key of Object.keys(sanitized)) {
    const val = sanitized[key];
    if (typeof val === 'string') {
      (sanitized as Record<string, unknown>)[key] = sanitize(val);
    } else if (Array.isArray(val)) {
      (sanitized as Record<string, unknown>)[key] = val.map((item) =>
        typeof item === 'string' ? sanitize(item) : item,
      );
    }
  }
  return sanitized;
}

// ── Validators ──

/**
 * A failed check carries the English sentence (`error`, kept for the screens
 * that print it as it is) and a locale `key`, with `params` when the sentence
 * has numbers in it, so customer pages can show the message in Arabic:
 * `validationMessage(result, t)`. The checks themselves, and so which input
 * passes, are unchanged.
 */
export type ValidationResult =
  | { valid: true }
  | { valid: false; error: string; key: string; params?: Record<string, string | number> };

type Translate = (key: string, options: Record<string, unknown>) => string;

/** The message for a failed check in the page's language; '' when it passed. */
export function validationMessage(result: ValidationResult, t: Translate): string {
  if (result.valid) return '';
  return t(result.key, { defaultValue: result.error, ...(result.params ?? {}) });
}

export function validateEmail(email: string): ValidationResult {
  const trimmed = email.trim();
  if (!trimmed) return { valid: false, error: 'Email is required', key: 'validation.emailRequired' };
  const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
  if (!emailRegex.test(trimmed)) return { valid: false, error: 'Invalid email address', key: 'validation.emailInvalid' };
  if (trimmed.length > 254) return { valid: false, error: 'Email is too long', key: 'validation.emailTooLong' };
  return { valid: true };
}

export function validatePassword(password: string): ValidationResult {
  if (!password) return { valid: false, error: 'Password is required', key: 'validation.passwordRequired' };
  if (password.length < 8) return { valid: false, error: 'Password must be at least 8 characters', key: 'validation.passwordMin' };
  if (password.length > 128) return { valid: false, error: 'Password is too long', key: 'validation.passwordTooLong' };
  if (!/[a-z]/.test(password)) return { valid: false, error: 'Password must contain at least one lowercase letter', key: 'validation.passwordLowercase' };
  if (!/[A-Z]/.test(password)) return { valid: false, error: 'Password must contain at least one uppercase letter', key: 'validation.passwordUppercase' };
  if (!/\d/.test(password)) return { valid: false, error: 'Password must contain at least one number', key: 'validation.passwordNumber' };
  return { valid: true };
}

export function validateFullName(name: string): ValidationResult {
  const trimmed = name.trim();
  if (!trimmed) return { valid: false, error: 'Full name is required', key: 'validation.nameRequired' };
  if (trimmed.length < 2) return { valid: false, error: 'Name is too short', key: 'validation.nameTooShort' };
  if (trimmed.length > 100) return { valid: false, error: 'Name is too long', key: 'validation.nameTooLong' };
  // `\p{Nd}` matches decimal digits across all scripts — ASCII 0-9 AND
  // Arabic-Indic ٠-٩. Real personal names don't contain digits; checked
  // first so digit input gets a specific, friendly message.
  if (/\p{Nd}/u.test(trimmed)) return { valid: false, error: 'Name cannot contain numbers', key: 'validation.nameNoNumbers' };
  // Positive whitelist: letters of any script (\p{L} — Arabic + accented
  // Latin), combining marks (\p{M}), spaces, hyphen, apostrophe (straight +
  // curly) and period; first char must be a letter. Rejects symbols like
  // @$#$ and the old unsafe set. Mirrors the server-side @Matches on the DTOs.
  if (!/^[\p{L}\p{M}][\p{L}\p{M}\s'’.\-]*$/u.test(trimmed))
    return { valid: false, error: 'Name contains invalid characters', key: 'validation.nameInvalidChars' };
  return { valid: true };
}

// ── Business names (language-specific) — mirror the server @Matches so the
// user gets a clear inline message before submit. The English field must be
// Latin script (Arabic here also breaks the auto-generated URL slug); the
// Arabic field must contain Arabic text. ──
export function validateBusinessNameEn(name: string): ValidationResult {
  const trimmed = name.trim();
  if (!trimmed) return { valid: false, error: 'Business name (English) is required', key: 'validation.businessNameEnRequired' };
  if (trimmed.length > 200) return { valid: false, error: 'Business name is too long', key: 'validation.businessNameTooLong' };
  // Arabic-script anywhere → specific, friendly message (the common mistake).
  if (/[؀-ۿݐ-ݿࢠ-ࣿﭐ-﷿ﹰ-﻿]/.test(trimmed))
    return { valid: false, error: 'English business name must use English letters — enter Arabic in the Arabic name field.', key: 'validation.businessNameEnLatinOnly' };
  if (!/^(?=.*[\p{Script=Latin}0-9])[\p{Script=Latin}\p{M}0-9 \-'(),.+&:]+$/u.test(trimmed))
    return { valid: false, error: 'English business name contains invalid characters', key: 'validation.businessNameEnInvalid' };
  return { valid: true };
}

export function validateBusinessNameAr(name: string): ValidationResult {
  const trimmed = name.trim();
  if (!trimmed) return { valid: false, error: 'Business name (Arabic) is required', key: 'validation.businessNameArRequired' };
  if (trimmed.length > 200) return { valid: false, error: 'Business name is too long', key: 'validation.businessNameTooLong' };
  if (!/\p{Script=Arabic}/u.test(trimmed))
    return { valid: false, error: 'Arabic business name must include Arabic text — enter English in the English name field.', key: 'validation.businessNameArArabicOnly' };
  if (!/^[\p{L}\p{M}0-9 \-'(),.+&:]+$/u.test(trimmed))
    return { valid: false, error: 'Arabic business name contains invalid characters', key: 'validation.businessNameArInvalid' };
  return { valid: true };
}

// ── GCC Phone Validation ──

const GCC_PHONE_FORMATS: Record<string, { code: string; digits: number; label: string }> = {
  QA: { code: '+974', digits: 8, label: 'Qatar (+974 XXXXXXXX)' },
  SA: { code: '+966', digits: 9, label: 'Saudi Arabia (+966 XXXXXXXXX)' },
  AE: { code: '+971', digits: 9, label: 'UAE (+971 XXXXXXXXX)' },
  KW: { code: '+965', digits: 8, label: 'Kuwait (+965 XXXXXXXX)' },
  BH: { code: '+973', digits: 8, label: 'Bahrain (+973 XXXXXXXX)' },
  OM: { code: '+968', digits: 8, label: 'Oman (+968 XXXXXXXX)' },
};

/**
 * Validate phone number. If countryIso is provided, enforces GCC format.
 * Otherwise falls back to generic international validation.
 */
export function validatePhone(phone: string, countryIso?: string): ValidationResult {
  if (!phone) return { valid: true }; // optional field
  const cleaned = phone.replace(/[\s\-()]/g, '');

  if (countryIso && GCC_PHONE_FORMATS[countryIso]) {
    const fmt = GCC_PHONE_FORMATS[countryIso];
    const withoutCode = cleaned.startsWith(fmt.code)
      ? cleaned.slice(fmt.code.length)
      : cleaned.startsWith('0')
        ? cleaned.slice(1)
        : cleaned;

    if (!/^[0-9]+$/.test(withoutCode)) {
      return { valid: false, error: 'Phone number must contain only digits', key: 'validation.phoneDigitsOnly' };
    }
    if (withoutCode.length !== fmt.digits) {
      return {
        valid: false,
        error: `Expected ${fmt.digits} digits for ${fmt.label}`,
        key: 'validation.phoneExpectedDigits',
        // `example` is the dialling pattern, e.g. "+974 XXXXXXXX".
        params: { digits: fmt.digits, example: `${fmt.code} ${'X'.repeat(fmt.digits)}` },
      };
    }
    return { valid: true };
  }

  // Generic fallback
  if (!/^\+?[0-9]{7,15}$/.test(cleaned)) {
    return { valid: false, error: 'Invalid phone number', key: 'validation.phoneInvalid' };
  }
  return { valid: true };
}

export function validateSlug(slug: string): ValidationResult {
  const trimmed = slug.trim();
  if (!trimmed) return { valid: false, error: 'Slug is required', key: 'validation.slugRequired' };
  if (!/^[a-z0-9-]+$/.test(trimmed)) return { valid: false, error: 'Slug must be lowercase letters, numbers, and hyphens only', key: 'validation.slugInvalid' };
  if (trimmed.length > 60) return { valid: false, error: 'Slug is too long', key: 'validation.slugTooLong' };
  return { valid: true };
}

// ── Compound validators ──

export function validateLoginForm(email: string, password: string): ValidationResult {
  const emailCheck = validateEmail(email);
  if (!emailCheck.valid) return emailCheck;
  const pwCheck = validatePassword(password);
  if (!pwCheck.valid) return pwCheck;
  return { valid: true };
}
