import { ARABIC_DATE_LOCALE, dateLocale } from '@/lib/date-locale';

describe('dateLocale', () => {
  it('gives Arabic names with Western digits on Arabic pages', () => {
    expect(dateLocale('ar')).toBe(ARABIC_DATE_LOCALE);
    expect(dateLocale('ar-QA')).toBe(ARABIC_DATE_LOCALE);
    const printed = new Date('2027-01-24T12:00:00Z').toLocaleDateString(dateLocale('ar'), {
      day: 'numeric',
      month: 'long',
      year: 'numeric',
      timeZone: 'Asia/Qatar',
    });
    expect(printed).toBe('24 يناير 2027');
    expect(printed).not.toMatch(/[\u0660-\u0669]/); // no Arabic-Indic digits
  });

  it('keeps the English locale the screen asked for', () => {
    expect(dateLocale('en')).toBe('en-US');
    expect(dateLocale('en', 'en-GB')).toBe('en-GB');
    expect(dateLocale(undefined, 'en-GB')).toBe('en-GB');
  });
});
