/**
 * "Ended" rule for trending cards, shared by the admin list (label, filter,
 * ordering) and the public catalog endpoint (which hides ended cards).
 *
 * A card has ended once the last day of its event is over in Qatar time
 * (Asia/Qatar, UTC+3 all year, no daylight saving): the end date when there
 * is one, otherwise the event date. An event ending on 13 Dec still shows all
 * day on 13 Dec and is ended from 00:00 on 14 Dec Qatar time. A card with no
 * date never ends.
 *
 * Both sides compare against one cutoff — the start of today in Qatar as a
 * UTC instant — so the rule is `COALESCE(eventEndDate, eventDate) < cutoff`,
 * written as Prisma `where` fragments (the repo has a no-raw-SQL gate).
 */
import type { Prisma } from '@prisma/client';

export const TRENDING_TIME_ZONE = 'Asia/Qatar';
const QATAR_UTC_OFFSET_MS = 3 * 60 * 60 * 1000;

const qatarCalendar = new Intl.DateTimeFormat('en-CA', {
  timeZone: TRENDING_TIME_ZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

/** 00:00 of today in Qatar as a UTC instant (i.e. 21:00 UTC of the day before). */
export function qatarStartOfToday(now: Date = new Date()): Date {
  const parts = qatarCalendar.formatToParts(now);
  const part = (type: Intl.DateTimeFormatPartTypes) => Number(parts.find((p) => p.type === type)?.value);
  return new Date(Date.UTC(part('year'), part('month') - 1, part('day')) - QATAR_UTC_OFFSET_MS);
}

/** Ended: the last day (end date, else event date) is before today in Qatar. */
export function trendingEndedWhere(cutoff: Date): Prisma.TrendingEventWhereInput {
  return {
    OR: [
      { eventEndDate: { lt: cutoff } },
      { eventEndDate: null, eventDate: { lt: cutoff } },
    ],
  };
}

/** Current: running, upcoming, or undated — the exact complement of trendingEndedWhere. */
export function trendingCurrentWhere(cutoff: Date): Prisma.TrendingEventWhereInput {
  return {
    OR: [
      { eventEndDate: { gte: cutoff } },
      { eventEndDate: null, eventDate: { gte: cutoff } },
      { eventEndDate: null, eventDate: null },
    ],
  };
}

/** The same rule in memory, for labelling rows already fetched. */
export function isTrendingEnded(
  event: { eventDate: Date | null; eventEndDate: Date | null },
  cutoff: Date,
): boolean {
  const lastDay = event.eventEndDate ?? event.eventDate;
  return lastDay !== null && lastDay.getTime() < cutoff.getTime();
}
