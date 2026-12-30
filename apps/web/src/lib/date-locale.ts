/**
 * The locale to hand to Intl / toLocaleDateString on customer pages.
 *
 * Arabic pages printed dates two ways: the booking page and its calendar with
 * Western digits ("24 يناير 2027", `ar-u-nu-latn`), My Bookings, the profile
 * and the reviews with Arabic-Indic digits ("٢٤ يناير ٢٠٢٧", `ar-EG`), next to
 * prices that are always in Western digits. One page could show both. This is
 * the one choice for all of them: Arabic month and day names, Western digits,
 * the same digits as every price on the site.
 */
export const ARABIC_DATE_LOCALE = 'ar-u-nu-latn';

/**
 * @param lang    the page language (`i18n.language`)
 * @param english the locale this screen uses in English ('en-US' month-first,
 *                'en-GB' day-first); each screen keeps the one it had.
 */
export function dateLocale(lang: string | null | undefined, english: string = 'en-US'): string {
  return lang?.toLowerCase().startsWith('ar') ? ARABIC_DATE_LOCALE : english;
}
