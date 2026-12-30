import type { TFunction } from 'i18next';
import { formatActiveDays, sortWeekdays } from '@/lib/weekdays';

// A stand-in for the locale file: returns the key, so the test reads the order.
const t = ((key: string) => key) as unknown as TFunction;

describe('weekdays', () => {
  it('puts days in week order, Sunday first, whatever order they were saved in', () => {
    expect(sortWeekdays(['FRI', 'SUN', 'TUE', 'MON', 'WED', 'SAT', 'THU'])).toEqual([
      'SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT',
    ]);
    expect(sortWeekdays(['SAT', 'THU', 'FRI'])).toEqual(['THU', 'FRI', 'SAT']);
  });

  it('drops repeats and values that are not day codes', () => {
    expect(sortWeekdays(['fri', 'FRI', ' sat ', 'HOLIDAY', ''])).toEqual(['FRI', 'SAT']);
    expect(sortWeekdays(null)).toEqual([]);
  });

  it('says "every day" when all seven are ticked', () => {
    expect(formatActiveDays(['FRI', 'SUN', 'TUE', 'MON', 'WED', 'SAT', 'THU'], t, 'en')).toBe('days.everyDay');
  });

  it('names the days from the locale file, with the Arabic comma in Arabic', () => {
    expect(formatActiveDays(['SAT', 'THU', 'FRI'], t, 'en')).toBe('days.short.THU, days.short.FRI, days.short.SAT');
    expect(formatActiveDays(['SAT', 'THU', 'FRI'], t, 'ar')).toBe('days.short.THU، days.short.FRI، days.short.SAT');
  });

  it('is empty when the listing has no days', () => {
    expect(formatActiveDays([], t, 'en')).toBe('');
  });
});
