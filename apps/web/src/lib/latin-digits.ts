/**
 * Digits as the forms and the API expect them (0-9).
 *
 * A phone whose number setting is Arabic types ٠-٩ (Persian keyboards ۰-۹) on
 * the numeric keypad. The fields that keep "digits only" dropped those, so
 * nothing appeared in the box and the customer could not go on. Convert
 * first, then filter; what is sent to the API is still 0-9.
 */
export function toLatinDigits(value: string): string {
  return value.replace(/[\u0660-\u0669\u06F0-\u06F9]/g, (digit) => {
    const code = digit.charCodeAt(0);
    return String(code - (code >= 0x06f0 ? 0x06f0 : 0x0660));
  });
}
