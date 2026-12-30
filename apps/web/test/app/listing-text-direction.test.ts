/**
 * Listing page: vendor text written in the other language keeps its own
 * direction (an English inclusion on the Arabic page read "Kitchen and dining
 * area .2"), and text in the page's language, or in both, is left alone.
 */
import { foreignTextDir } from '../../src/app/activity/[slug]/_components/text-direction';

describe('foreignTextDir', () => {
  it('reads English-only text left to right on the Arabic page', () => {
    expect(foreignTextDir('2. Kitchen and dining area', 'ar')).toBe('ltr');
    expect(foreignTextDir('Two master bedrooms (king-size bed in each room)', 'ar')).toBe('ltr');
    expect(foreignTextDir('Building 25, Street 51', 'ar')).toBe('ltr');
  });

  it('leaves Arabic text on the Arabic page to the page', () => {
    expect(foreignTextDir('2. المطبخ ومنطقة تناول الطعام', 'ar')).toBeUndefined();
    expect(foreignTextDir('ميناء الدوحة القديم', 'ar')).toBeUndefined();
  });

  it('leaves text in both scripts to the page, whichever letter comes first', () => {
    expect(foreignTextDir('WiFi مجاني', 'ar')).toBeUndefined();
    expect(foreignTextDir('لصق المورّد رابطاً https://maps.app.goo.gl/abc في الوصف', 'ar')).toBeUndefined();
    expect(foreignTextDir('Gate 3, الخور', 'en')).toBeUndefined();
  });

  it('reads Arabic-only text right to left on the English page', () => {
    expect(foreignTextDir('ميناء الدوحة القديم، بوابة 3', 'en')).toBe('rtl');
  });

  it('leaves English text on the English page to the page', () => {
    expect(foreignTextDir('Al Ruwais, north coast', 'en')).toBeUndefined();
  });

  it('has nothing to say about empty text, numbers or symbols', () => {
    expect(foreignTextDir(null, 'ar')).toBeUndefined();
    expect(foreignTextDir(undefined, 'en')).toBeUndefined();
    expect(foreignTextDir('', 'ar')).toBeUndefined();
    expect(foreignTextDir('25.2854, 51.5310', 'ar')).toBeUndefined();
    expect(foreignTextDir('+974 5555 1234', 'en')).toBeUndefined();
  });
});
