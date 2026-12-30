/**
 * The Arabic for the form checks (lib/validation-messages.ts).
 *
 * lib/validation.ts returns plain English sentences. This table turns each one
 * into a locale key so Arabic pages read in Arabic. Two things must stay true:
 *   1. every sentence a check can return is in the table and in both locale
 *      files, so no Arabic page falls back to English;
 *   2. the English locale text is the check's own sentence, word for word, so
 *      English pages read exactly as they did before the table existed.
 */
import fs from 'fs';
import path from 'path';
import {
  validateEmail,
  validatePassword,
  validateFullName,
  validatePhone,
  validateSlug,
  validateBusinessNameEn,
  validateBusinessNameAr,
  type ValidationResult,
} from '@/lib/validation';
import { KNOWN_VALIDATION_KEYS, knownValidationMessage, validationMessage } from '@/lib/validation-messages';
import { validationMessage as fromApiError } from '@/lib/api-error';
import en from '@/locales/en.json';
import ar from '@/locales/ar.json';

function lookup(tree: unknown, key: string): unknown {
  return key.split('.').reduce<unknown>((node, part) => (node as Record<string, unknown> | undefined)?.[part], tree);
}

/** A stand-in for i18next's `t` that reads a locale file and fills `{{name}}`. */
function translator(tree: unknown) {
  return (key: string, options: Record<string, unknown>) => {
    const text = lookup(tree, key);
    if (typeof text !== 'string') return String(options.defaultValue ?? key);
    return text.replace(/\{\{(\w+)\}\}/g, (_, name: string) => String(options[name] ?? ''));
  };
}

// One input for every sentence the checks can return.
const failures: ValidationResult[] = [
  validateEmail(''),
  validateEmail('not-an-email'),
  validateEmail(`${'a'.repeat(250)}@b.co`),
  validatePassword(''),
  validatePassword('Ab1'),
  validatePassword(`Aa1${'x'.repeat(130)}`),
  validatePassword('ABCDEFG1'),
  validatePassword('abcdefg1'),
  validatePassword('Abcdefgh'),
  validateFullName(''),
  validateFullName('A'),
  validateFullName('A'.repeat(101)),
  validateFullName('John 3'),
  validateFullName('John <>'),
  validateBusinessNameEn(''),
  validateBusinessNameEn('A'.repeat(201)),
  validateBusinessNameEn('شركة'),
  validateBusinessNameEn('Acme ~ Co'),
  validateBusinessNameAr(''),
  validateBusinessNameAr('ش'.repeat(201)),
  validateBusinessNameAr('Acme'),
  validateBusinessNameAr('شركة ~'),
  validatePhone('55abc123', 'QA'),
  validatePhone('5512', 'QA'),
  validatePhone('12'),
  validateSlug(''),
  validateSlug('Not A Slug'),
  validateSlug('a'.repeat(61)),
];

describe('Arabic for the form checks', () => {
  it('every failing input above really fails', () => {
    for (const result of failures) expect(result.valid).toBe(false);
  });

  it('every sentence a check returns is in the table and in both locale files', () => {
    for (const result of failures) {
      if (result.valid) continue;
      const known = knownValidationMessage(result.error);
      expect({ sentence: result.error, known: !!known }).toEqual({ sentence: result.error, known: true });
      expect(typeof lookup(en, known!.key)).toBe('string');
      expect(typeof lookup(ar, known!.key)).toBe('string');
    }
  });

  it('every sentence written in lib/validation.ts is in the table, so a new check cannot ship without Arabic', () => {
    const source = fs.readFileSync(path.join(__dirname, '../../src/lib/validation.ts'), 'utf8');
    const sentences = Array.from(
      source.matchAll(/error:\s*(?:'((?:[^'\\]|\\.)*)'|"((?:[^"\\]|\\.)*)"|`([^`]*)`)/g),
    ).map((m) => m[1] ?? m[2] ?? m[3]);
    // Every failed result must be one this test can read. A sentence passed
    // through a variable or a helper would slip past the pattern above; this
    // count fails then, and the test has to be taught the new shape.
    // (`valid: false,` with a comma: the returned objects, not the type.)
    const failedResults = source.match(/valid:\s*false\s*,/g) ?? [];
    expect(sentences.length).toBeGreaterThan(20);
    expect(sentences.length).toBe(failedResults.length);
    for (const sentence of sentences) {
      // The phone length sentence is built from the country's format.
      const probe = sentence.replace('${fmt.digits}', '8').replace('${fmt.label}', 'Qatar (+974 XXXXXXXX)');
      expect({ sentence, known: knownValidationMessage(probe) !== null }).toEqual({ sentence, known: true });
    }
  });

  it('together the inputs above reach every key in the table', () => {
    const reached = new Set(
      failures.map((r) => (r.valid ? null : knownValidationMessage(r.error)?.key)).filter(Boolean),
    );
    expect(Array.from(reached).sort()).toEqual([...KNOWN_VALIDATION_KEYS].sort());
  });

  it('English pages read exactly as before: the locale text is the check\'s own sentence', () => {
    const t = translator(en);
    for (const result of failures) {
      if (result.valid) continue;
      expect(validationMessage(result, t)).toBe(result.error);
    }
  });

  it('Arabic pages get Arabic with no English words left in it', () => {
    const t = translator(ar);
    for (const result of failures) {
      if (result.valid) continue;
      const text = validationMessage(result, t);
      expect(text).toMatch(/[\u0600-\u06FF]/);
      // The dialling pattern "+974 XXXXXXXX" is the only Latin allowed.
      expect(text.replace(/\+\d{1,4} X+/g, '')).not.toMatch(/[A-Za-z]{2,}/);
    }
  });

  it('the phone length message carries the number of digits and the pattern', () => {
    const result = validatePhone('5512', 'QA');
    expect(result).toEqual({ valid: false, error: 'Expected 8 digits for Qatar (+974 XXXXXXXX)' });
    expect(knownValidationMessage('Expected 8 digits for Qatar (+974 XXXXXXXX)')).toEqual({
      key: 'validation.phoneExpectedDigits',
      params: { digits: 8, label: 'Qatar (+974 XXXXXXXX)', example: '+974 XXXXXXXX' },
    });
    expect(validationMessage(result, translator(ar))).toBe('يجب أن يتكون الرقم من 8 أرقام (+974 XXXXXXXX)');
  });

  it('a sentence that is not in the table is shown as it is', () => {
    const t = jest.fn(() => 'unused');
    expect(validationMessage({ valid: false, error: 'Some new check' }, t)).toBe('Some new check');
    expect(t).not.toHaveBeenCalled();
    expect(knownValidationMessage('Expected 8 digits for <b>x</b>')).toBeNull();
  });

  it('is empty for a check that passed', () => {
    const t = jest.fn(() => 'unused');
    expect(validationMessage(validateEmail('a@b.co'), t)).toBe('');
    expect(t).not.toHaveBeenCalled();
  });

  it('pages import it from lib/api-error, which the whole site already loads once', () => {
    expect(fromApiError).toBe(validationMessage);
  });
});
