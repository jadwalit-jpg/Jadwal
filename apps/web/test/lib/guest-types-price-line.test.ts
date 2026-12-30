/**
 * The kids-prices line on the listing page ("Kids (3-10) QAR 150 · Under 3
 * free"). Arabic pages read the amount the Arabic way; the price is the
 * listing's own number in both languages.
 */
import { guestTypesPriceLine, type GuestType } from '@/lib/guest-types';

const type = (over: Partial<GuestType>): GuestType => ({
  id: 'gt_kids1',
  name: 'Kids (3-10)',
  price: 150,
  countsTowardCapacity: true,
  paysPerPersonExtras: true,
  ...over,
});

const TYPES: GuestType[] = [
  type({ nameAr: 'أطفال (3-10)' }),
  type({ id: 'gt_baby1', name: 'Under 3', nameAr: 'أقل من 3', price: 0 }),
];

describe('guestTypesPriceLine', () => {
  it('English: code before the amount, as before', () => {
    expect(guestTypesPriceLine(TYPES, 'QAR', 'en', 'free')).toBe('Kids (3-10) QAR 150 · Under 3 free');
  });

  it('Arabic: Arabic names and the Arabic currency after the amount', () => {
    expect(guestTypesPriceLine(TYPES, 'QAR', 'ar', 'مجاناً')).toBe('أطفال (3-10) 150 ر.ق · أقل من 3 مجاناً');
    // A regional tag is still Arabic.
    expect(guestTypesPriceLine(TYPES, 'QAR', 'ar-QA', 'مجاناً')).toContain('150 ر.ق');
  });

  it('keeps the price as given: decimals and other currencies', () => {
    expect(guestTypesPriceLine([type({ price: 99.5 })], 'QAR', 'en', 'free')).toBe('Kids (3-10) QAR 99.50');
    expect(guestTypesPriceLine([type({ price: 1500 })], 'SAR', 'en', 'free')).toBe('Kids (3-10) SAR 1,500');
    expect(guestTypesPriceLine([type({ price: 1500, nameAr: 'أطفال' })], 'SAR', 'ar', 'مجاناً')).toBe('أطفال 1,500 ر.س');
  });

  it('no guest types, no line; no language given reads as English', () => {
    expect(guestTypesPriceLine([], 'QAR', 'ar', 'مجاناً')).toBe('');
    expect(guestTypesPriceLine([type({})], 'QAR', undefined, 'free')).toBe('Kids (3-10) QAR 150');
  });
});
