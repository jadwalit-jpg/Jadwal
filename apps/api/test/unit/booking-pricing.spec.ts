import {
  chargedGuests, dailyBaseCents, hourlyBaseCents,
  dailyGuestTypesBaseCents, hourlyGuestTypesBaseCents, guestRatesFor, type GuestRates,
} from '../../src/bookings/pricing';
import { readFileSync } from 'fs';
import { join } from 'path';

type GuestTypeCases = {
  daily: { name: string; nights: GuestRates[]; adults: number; typeCounts: Record<string, number>; expectedCents: number }[];
  hourly: { name: string; rates: GuestRates; hoursBooked: number; durationHours: number; adults: number; typeCounts: Record<string, number>; expectedCents: number }[];
  rates: { name: string; adultBaseCents: number; special: { price: number; guestTypePrices?: Record<string, number> } | null; expected: GuestRates }[];
  types: { id: string; price: number }[];
};
type PricingCase = {
  name: string; pricingModel: string; guests: number; minGuests: number;
  chargedGuests: number; expectedCents: number;
  nightCents?: number[]; priceCents?: number; hoursBooked?: number; durationHours?: number;
};
const cases = JSON.parse(
  readFileSync(join(__dirname, '../fixtures/booking-pricing-cases.json'), 'utf8'),
) as { daily: PricingCase[]; hourly: PricingCase[]; guestTypes: GuestTypeCases };

// The same table runs against the web booking preview
// (apps/web/test/lib/booking-pricing.test.ts), so the preview and the charge
// recorded by the server cannot drift apart.

describe('booking pricing (server)', () => {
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

  describe('existing listings price exactly as before', () => {
    // The pre-change formulas, copied from bookings.service before minGuests:
    //   DAILY:  sum of night prices (guests never mattered)
    //   HOURLY: round(price × hours × (PER_UNIT ? 1 : guests) / duration)
    const oldDaily = (nights: number[]) => nights.reduce((s, n) => s + n, 0);
    const oldHourly = (p: number, h: number, d: number, model: string, g: number) =>
      Math.round((p * h * (model === 'PER_UNIT' ? 1 : g)) / d);

    it('DAILY PER_UNIT matches the old total for any guest count and stored minimum', () => {
      for (const nights of [[35000], [35000, 50000], [120000, 120000, 99999]]) {
        for (const guests of [1, 2, 7]) {
          for (const minGuests of [1, 3, null, undefined]) {
            expect(dailyBaseCents(nights, 'PER_UNIT', guests, minGuests)).toBe(oldDaily(nights));
          }
        }
      }
    });

    it('HOURLY (both models) with the default minimum of 1 matches the old total', () => {
      for (const model of ['PER_PERSON', 'PER_UNIT']) {
        for (const [p, h, d] of [[15000, 2, 2], [9999, 4, 3], [12345, 5, 1], [100, 3, 2]]) {
          for (const guests of [1, 2, 9]) {
            expect(hourlyBaseCents(p, h, d, model, guests, 1)).toBe(oldHourly(p, h, d, model, guests));
          }
        }
      }
    });
  });

  it('treats a missing or invalid minimum as no minimum', () => {
    expect(chargedGuests('PER_PERSON', 1, null)).toBe(1);
    expect(chargedGuests('PER_PERSON', 1, undefined)).toBe(1);
    expect(chargedGuests('PER_PERSON', 1, 0)).toBe(1);
    expect(chargedGuests('PER_PERSON', 1, 2.5)).toBe(1);
  });
});

describe('kids prices / guest types (server)', () => {
  describe.each(cases.guestTypes.daily)('DAILY: $name', (c) => {
    it('totals each night with its own adult and guest type prices', () => {
      expect(dailyGuestTypesBaseCents(c.nights, c.adults, c.typeCounts)).toBe(c.expectedCents);
    });
  });

  describe.each(cases.guestTypes.hourly)('HOURLY: $name', (c) => {
    it('pro-rates the group price by hours', () => {
      expect(hourlyGuestTypesBaseCents(c.rates, c.hoursBooked, c.durationHours, c.adults, c.typeCounts)).toBe(c.expectedCents);
    });
  });

  describe.each(cases.guestTypes.rates)('rates: $name', (c) => {
    it('uses the special price when set, else the normal one, per guest type', () => {
      expect(guestRatesFor(c.adultBaseCents, cases.guestTypes.types, c.special)).toEqual(c.expected);
    });
  });
});
