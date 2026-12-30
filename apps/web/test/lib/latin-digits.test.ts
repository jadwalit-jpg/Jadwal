/**
 * toLatinDigits: a keypad set to Arabic or Persian numerals must not leave the
 * phone and code fields empty. The fields keep "digits only" after this step.
 */
import { toLatinDigits } from '@/lib/latin-digits';

describe('toLatinDigits', () => {
  it('turns Arabic-Indic digits into 0-9', () => {
    expect(toLatinDigits('٠١٢٣٤٥٦٧٨٩')).toBe('0123456789');
  });

  it('turns Persian digits into 0-9', () => {
    expect(toLatinDigits('۰۱۲۳۴۵۶۷۸۹')).toBe('0123456789');
  });

  it('leaves 0-9 and every other character as they are', () => {
    expect(toLatinDigits('5512 3456')).toBe('5512 3456');
    expect(toLatinDigits('+974-55')).toBe('+974-55');
    expect(toLatinDigits('رمز ١٢٣ abc')).toBe('رمز 123 abc');
    expect(toLatinDigits('')).toBe('');
  });

  it('gives a field that keeps digits only the number that was typed', () => {
    const digitsOnly = (raw: string) => toLatinDigits(raw).replace(/[^0-9]/g, '');
    expect(digitsOnly('٥٥١٢٣٤٥٦')).toBe('55123456');
    expect(digitsOnly('۱۲۳۴۵۶')).toBe('123456');
    expect(digitsOnly('12٣٤56')).toBe('123456');
  });
});
