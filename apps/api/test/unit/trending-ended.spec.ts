/**
 * The "ended" rule for trending cards (src/common/utils/trending-ended.ts).
 *
 * Qatar is UTC+3 with no daylight saving, so 00:00 Qatar is 21:00 UTC of the
 * previous day. An event whose last day is 13 Dec shows all day on 13 Dec
 * (Qatar time) and is ended from 14 Dec 00:00 Qatar. A card with no date
 * never ends.
 */
import {
  qatarStartOfToday,
  trendingEndedWhere,
  trendingCurrentWhere,
  isTrendingEnded,
} from '../../src/common/utils/trending-ended';

const at = (iso: string) => new Date(iso);

describe('qatarStartOfToday', () => {
  test('is 21:00 UTC of the previous day for any instant in a Qatar day', () => {
    // 13 Dec 00:00 Qatar … 13 Dec 23:59:59 Qatar all map to the same cutoff.
    expect(qatarStartOfToday(at('2025-12-12T21:00:00Z')).toISOString()).toBe('2025-12-12T21:00:00.000Z');
    expect(qatarStartOfToday(at('2025-12-13T00:30:00Z')).toISOString()).toBe('2025-12-12T21:00:00.000Z');
    expect(qatarStartOfToday(at('2025-12-13T20:59:59Z')).toISOString()).toBe('2025-12-12T21:00:00.000Z');
  });

  test('rolls over exactly at Qatar midnight, not UTC midnight', () => {
    // 14 Dec 00:00 Qatar = 13 Dec 21:00 UTC.
    expect(qatarStartOfToday(at('2025-12-13T21:00:00Z')).toISOString()).toBe('2025-12-13T21:00:00.000Z');
    // UTC midnight on 14 Dec is already 03:00 on 14 Dec in Qatar: same cutoff.
    expect(qatarStartOfToday(at('2025-12-14T00:00:00Z')).toISOString()).toBe('2025-12-13T21:00:00.000Z');
  });

  test('handles month and year boundaries', () => {
    // 31 Dec 23:30 Qatar = 31 Dec 20:30 UTC → still 31 Dec.
    expect(qatarStartOfToday(at('2025-12-31T20:30:00Z')).toISOString()).toBe('2025-12-30T21:00:00.000Z');
    // 1 Jan 00:30 Qatar = 31 Dec 21:30 UTC → already 1 Jan in Qatar.
    expect(qatarStartOfToday(at('2025-12-31T21:30:00Z')).toISOString()).toBe('2025-12-31T21:00:00.000Z');
  });
});

describe('isTrendingEnded — last day in Qatar time', () => {
  // The admin form stores an end date as 23:59:59 local, i.e. 13 Dec 20:59:59Z for Qatar.
  const endsOn13Dec = { eventDate: at('2025-12-10T15:00:00Z'), eventEndDate: at('2025-12-13T20:59:59Z') };
  // Another plausible encoding: the end date stored at Qatar midnight of its own day.
  const endsOn13DecAtMidnight = { eventDate: at('2025-12-10T15:00:00Z'), eventEndDate: at('2025-12-12T21:00:00Z') };
  const single13Dec = { eventDate: at('2025-12-13T16:00:00Z'), eventEndDate: null }; // 13 Dec 19:00 Qatar
  const undated = { eventDate: null, eventEndDate: null };

  test('shows all day on its last day', () => {
    const cutoff = qatarStartOfToday(at('2025-12-13T20:59:59Z')); // 13 Dec 23:59:59 Qatar
    expect(isTrendingEnded(endsOn13Dec, cutoff)).toBe(false);
    expect(isTrendingEnded(endsOn13DecAtMidnight, cutoff)).toBe(false);
    expect(isTrendingEnded(single13Dec, cutoff)).toBe(false);
  });

  test('is ended from 00:00 Qatar the next day', () => {
    const cutoff = qatarStartOfToday(at('2025-12-13T21:00:00Z')); // 14 Dec 00:00 Qatar
    expect(isTrendingEnded(endsOn13Dec, cutoff)).toBe(true);
    expect(isTrendingEnded(endsOn13DecAtMidnight, cutoff)).toBe(true);
    expect(isTrendingEnded(single13Dec, cutoff)).toBe(true);
  });

  test('the end date wins over the event date', () => {
    const cutoff = qatarStartOfToday(at('2025-12-13T21:00:00Z')); // 14 Dec Qatar
    // Started on 10 Dec but runs until 20 Dec → still current.
    expect(isTrendingEnded({ eventDate: at('2025-12-10T15:00:00Z'), eventEndDate: at('2025-12-20T20:59:59Z') }, cutoff)).toBe(false);
    // End date only (no start date) is still a last day.
    expect(isTrendingEnded({ eventDate: null, eventEndDate: at('2025-12-13T20:59:59Z') }, cutoff)).toBe(true);
  });

  test('a card with no date never ends', () => {
    expect(isTrendingEnded(undated, qatarStartOfToday(at('2025-12-13T21:00:00Z')))).toBe(false);
    expect(isTrendingEnded(undated, qatarStartOfToday(at('2099-01-01T00:00:00Z')))).toBe(false);
  });
});

describe('where fragments', () => {
  const cutoff = at('2025-12-13T21:00:00Z');

  test('ended = COALESCE(eventEndDate, eventDate) < cutoff', () => {
    expect(trendingEndedWhere(cutoff)).toEqual({
      OR: [
        { eventEndDate: { lt: cutoff } },
        { eventEndDate: null, eventDate: { lt: cutoff } },
      ],
    });
  });

  test('current is the complement, including undated cards', () => {
    expect(trendingCurrentWhere(cutoff)).toEqual({
      OR: [
        { eventEndDate: { gte: cutoff } },
        { eventEndDate: null, eventDate: { gte: cutoff } },
        { eventEndDate: null, eventDate: null },
      ],
    });
  });
});
