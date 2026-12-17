/**
 * Hotel dates: plain calendar days, read in Qatar time.
 */

import { addDays, dateToYmd, daysBetween, hotelToday, isYmd, ymdToDate } from './hotel-dates';

describe('isYmd', () => {
  it('accepts a real calendar date', () => {
    expect(isYmd('2027-01-31')).toBe(true);
    expect(isYmd('2028-02-29')).toBe(true); // leap year
  });

  it('refuses a day that does not exist', () => {
    expect(isYmd('2027-02-30')).toBe(false);
    expect(isYmd('2027-02-29')).toBe(false); // not a leap year
    expect(isYmd('2027-13-01')).toBe(false);
    expect(isYmd('2027-00-10')).toBe(false);
  });

  it('refuses other shapes and other types', () => {
    expect(isYmd('2027-1-5')).toBe(false);
    expect(isYmd('31-01-2027')).toBe(false);
    expect(isYmd('2027-01-31T00:00:00Z')).toBe(false);
    expect(isYmd('')).toBe(false);
    expect(isYmd(20270131)).toBe(false);
    expect(isYmd(null)).toBe(false);
    expect(isYmd(undefined)).toBe(false);
  });
});

describe('ymdToDate and dateToYmd', () => {
  it('turn a date into midnight UTC and back', () => {
    const date = ymdToDate('2027-03-09');
    expect(date.toISOString()).toBe('2027-03-09T00:00:00.000Z');
    expect(dateToYmd(date)).toBe('2027-03-09');
  });
});

describe('hotelToday', () => {
  it('is the date in Qatar, not the date in UTC', () => {
    // 21:30 UTC is 00:30 the next day in Qatar (UTC+3).
    expect(hotelToday(new Date('2027-01-31T21:30:00.000Z'))).toBe('2027-02-01');
    // 20:59 UTC is still 23:59 the same day in Qatar.
    expect(hotelToday(new Date('2027-01-31T20:59:00.000Z'))).toBe('2027-01-31');
  });

  it('uses the current time when none is given', () => {
    jest.useFakeTimers().setSystemTime(new Date('2027-06-15T09:00:00.000Z'));
    try {
      expect(hotelToday()).toBe('2027-06-15');
    } finally {
      jest.useRealTimers();
    }
  });
});

describe('addDays', () => {
  it('moves across months and years', () => {
    expect(addDays('2027-01-31', 1)).toBe('2027-02-01');
    expect(addDays('2027-12-31', 1)).toBe('2028-01-01');
    expect(addDays('2027-03-01', -1)).toBe('2027-02-28');
    expect(addDays('2028-02-28', 1)).toBe('2028-02-29');
    expect(addDays('2027-05-10', 0)).toBe('2027-05-10');
  });
});

describe('daysBetween', () => {
  it('counts whole days', () => {
    expect(daysBetween('2027-05-10', '2027-05-10')).toBe(0);
    expect(daysBetween('2027-05-10', '2027-05-11')).toBe(1);
    expect(daysBetween('2027-01-01', '2028-01-01')).toBe(365);
    expect(daysBetween('2027-05-11', '2027-05-10')).toBe(-1);
  });
});
