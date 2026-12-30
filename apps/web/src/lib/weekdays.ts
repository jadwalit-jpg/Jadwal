/**
 * Day names for a listing's schedule.
 *
 * `Activity.activeDays` holds codes in whatever order the vendor ticked them
 * ("FRI, SUN, TUE, MON, WED, SAT, THU"), and the listing page printed them raw:
 * out of order, and in English on the Arabic page. This puts them in week order
 * (Sunday first, as the booking calendar shows the week) and names them from
 * the locale file.
 */
import type { TFunction } from 'i18next';

export const WEEK_ORDER = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'] as const;
export type DayCode = (typeof WEEK_ORDER)[number];

const isDayCode = (v: string): v is DayCode => (WEEK_ORDER as readonly string[]).includes(v);

/** Known day codes, each once, Sunday to Saturday. Unknown values are dropped. */
export function sortWeekdays(days: readonly string[] | null | undefined): DayCode[] {
  const set = new Set((days ?? []).map((d) => String(d).trim().toUpperCase()).filter(isDayCode));
  return WEEK_ORDER.filter((d) => set.has(d));
}

/**
 * The schedule line: "Every day" when all seven are ticked, otherwise the day
 * names in week order, joined with the language's own comma.
 */
export function formatActiveDays(days: readonly string[] | null | undefined, t: TFunction, lang: string): string {
  const sorted = sortWeekdays(days);
  if (sorted.length === 0) return '';
  if (sorted.length === WEEK_ORDER.length) return t('days.everyDay');
  return sorted.map((d) => t(`days.short.${d}`)).join(lang === 'ar' ? '، ' : ', ');
}
