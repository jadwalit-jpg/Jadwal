/**
 * Hotel nights are calendar dates, written "YYYY-MM-DD" and read in Qatar
 * time. They are stored in DATE columns, so a date never carries a time and
 * never shifts with the server's clock.
 */

export const HOTEL_TIMEZONE = 'Asia/Qatar';

/** Shape only. isYmd() also checks that the day exists. */
export const YMD_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
export const YMD_MESSAGE = 'Dates must look like 2027-01-31';

const DAY_MS = 24 * 60 * 60 * 1000;

/** True for a real calendar date written YYYY-MM-DD (so not 2027-02-30). */
export function isYmd(value: unknown): value is string {
  if (typeof value !== 'string' || !YMD_PATTERN.test(value)) return false;
  const [y, m, d] = value.split('-').map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  return date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d;
}

/** The value Prisma needs for a DATE column. */
export function ymdToDate(ymd: string): Date {
  return new Date(`${ymd}T00:00:00.000Z`);
}

/** A DATE column comes back as midnight UTC of that day. */
export function dateToYmd(date: Date): string {
  return date.toISOString().slice(0, 10);
}

/** Today's date in Qatar. */
export function hotelToday(now: Date = new Date()): string {
  // en-CA prints YYYY-MM-DD.
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: HOTEL_TIMEZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
}

export function addDays(ymd: string, days: number): string {
  return dateToYmd(new Date(ymdToDate(ymd).getTime() + days * DAY_MS));
}

/** Days from one date to another: 0 for the same day, 1 for the next day. */
export function daysBetween(from: string, to: string): number {
  return Math.round((ymdToDate(to).getTime() - ymdToDate(from).getTime()) / DAY_MS);
}
