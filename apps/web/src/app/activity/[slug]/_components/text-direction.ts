/**
 * The direction to give vendor text that is written in the other language.
 *
 * WHY THIS EXISTS
 * ---------------
 * A listing with no Arabic title, description or inclusion names shows the
 * English ones on the Arabic page (lib/localize.ts), and the address is one
 * field for both languages. English laid out right-to-left puts its full
 * stop, its brackets and a leading "2." on the wrong side: "2. Kitchen and
 * dining area" read "Kitchen and dining area .2".
 *
 * Only text that is wholly in the other script gets a direction. Mixed text
 * ("WiFi مجاني", an Arabic description with a link in it) is left to the page
 * as before: dir="auto" goes by the first letter and would turn an Arabic line
 * that starts with a Latin word left-to-right.
 */
const ARABIC_LETTER = /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFC]/;
const LATIN_LETTER = /[A-Za-z\u00C0-\u024F]/;

/**
 * 'ltr' for Latin-only text on the Arabic page, 'rtl' for Arabic-only text on
 * the English page, otherwise undefined (no `dir` attribute: the page decides).
 */
export function foreignTextDir(text: string | null | undefined, lang: string): 'ltr' | 'rtl' | undefined {
  if (!text) return undefined;
  const arabic = ARABIC_LETTER.test(text);
  const latin = LATIN_LETTER.test(text);
  if (lang === 'ar') return latin && !arabic ? 'ltr' : undefined;
  return arabic && !latin ? 'rtl' : undefined;
}
