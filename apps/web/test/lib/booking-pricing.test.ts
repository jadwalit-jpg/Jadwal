import { readFileSync } from 'fs';
import { join } from 'path';
import {
  chargedGuests,
  dailyBaseCents,
  dailyGuestTypesBaseCents,
  guestRatesFor,
  hourlyBaseCents,
  hourlyGuestTypesBaseCents,
  type GuestRates,
  type SpecialDatePrice,
} from '../../src/lib/booking-pricing';

// Same table as the server suite (apps/api/test/unit/booking-pricing.spec.ts),
// so the booking page preview and the charge the server records cannot drift.
type PricingCase = {
  name: string; pricingModel: string; guests: number; minGuests: number;
  chargedGuests: number; expectedCents: number;
  nightCents?: number[]; priceCents?: number; hoursBooked?: number; durationHours?: number;
};
type GuestTypeCases = {
  daily: { name: string; nights: GuestRates[]; adults: number; typeCounts: Record<string, number>; expectedCents: number }[];
  hourly: {
    name: string; rates: GuestRates; hoursBooked: number; durationHours: number;
    adults: number; typeCounts: Record<string, number>; expectedCents: number;
  }[];
  rates: { name: string; adultBaseCents: number; special: SpecialDatePrice | null; expected: GuestRates }[];
  types: { id: string; price: number }[];
};
const cases = JSON.parse(
  readFileSync(join(__dirname, '../../../api/test/fixtures/booking-pricing-cases.json'), 'utf8'),
) as { daily: PricingCase[]; hourly: PricingCase[]; guestTypes: GuestTypeCases };

describe('booking pricing preview (web) matches the server cases', () => {
  it('has cases to run', () => {
    expect(cases.daily.length).toBeGreaterThan(0);
    expect(cases.hourly.length).toBeGreaterThan(0);
  });

  describe.each(cases.daily)('DAILY: $name', (c) => {
    it('charges the expected guests and total', () => {
      expect(chargedGuests(c.pricingModel, c.guests, c.minGuests)).toBe(c.chargedGuests);
      expect(dailyBaseCents(c.nightCents!, c.pricingModel, c.guests, c.minGuests)).toBe(c.expectedCents);
    });
  });

  describe.each(cases.hourly)('HOURLY: $name', (c) => {
    it('charges the expected guests and total', () => {
      expect(chargedGuests(c.pricingModel, c.guests, c.minGuests)).toBe(c.chargedGuests);
      expect(
        hourlyBaseCents(c.priceCents!, c.hoursBooked!, c.durationHours!, c.pricingModel, c.guests, c.minGuests),
      ).toBe(c.expectedCents);
    });
  });
});

describe('kids prices / guest types preview (web) matches the server cases', () => {
  describe.each(cases.guestTypes.daily)('DAILY: $name', (c) => {
    it('totals each night with that night\'s prices', () => {
      expect(dailyGuestTypesBaseCents(c.nights, c.adults, c.typeCounts)).toBe(c.expectedCents);
    });
  });

  describe.each(cases.guestTypes.hourly)('HOURLY: $name', (c) => {
    it('totals the group for the slot', () => {
      expect(hourlyGuestTypesBaseCents(c.rates, c.hoursBooked, c.durationHours, c.adults, c.typeCounts)).toBe(c.expectedCents);
    });
  });

  describe.each(cases.guestTypes.rates)('rates: $name', (c) => {
    it('picks the special price per guest type, else the normal one', () => {
      expect(guestRatesFor(c.adultBaseCents, cases.guestTypes.types, c.special)).toEqual(c.expected);
    });
  });
});
