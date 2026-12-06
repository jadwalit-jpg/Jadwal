/**
 * Booking price math (base price only, before extras, coupons, points and the
 * service fee). This is the ONLY place the server decides how many guests are
 * charged and how a listing's price scales. `bookings.service` freezes the
 * result on the booking (`totalPrice`) and the payment amount is derived from
 * that same total, so the booking record and the payment always match.
 *
 * The web booking page mirrors this file in apps/web/src/lib/booking-pricing.ts
 * for its preview, and both test suites run the same cases. Change them
 * together.
 *
 * All amounts are integer cents.
 */

export type PricingModelValue = 'PER_PERSON' | 'PER_UNIT' | string;

/**
 * Number of guests the price is multiplied by.
 *   PER_UNIT (flat): 1 — guests and the minimum never change the price.
 *   PER_PERSON: max(guests, minGuests). The booking still records the real
 *   guest count; only the charge uses the minimum.
 */
export function chargedGuests(
  pricingModel: PricingModelValue,
  guests: number,
  minGuests: number | null | undefined,
): number {
  if (pricingModel === 'PER_UNIT') return 1;
  const min = Number.isInteger(minGuests) && (minGuests as number) > 1 ? (minGuests as number) : 1;
  return Math.max(guests, min);
}

/**
 * DAILY base price: the sum of each night's price (special-date price or the
 * base price), times the charged guests for PER_PERSON. PER_UNIT DAILY
 * listings (the default) are the plain sum, exactly as before.
 */
export function dailyBaseCents(
  nightCents: number[],
  pricingModel: PricingModelValue,
  guests: number,
  minGuests: number | null | undefined,
): number {
  const nightsTotal = nightCents.reduce((sum, c) => sum + c, 0);
  return nightsTotal * chargedGuests(pricingModel, guests, minGuests);
}

/**
 * HOURLY base price: the stored price covers `durationHours`; longer bookings
 * are pro-rata per hour, times the charged guests for PER_PERSON:
 *   round(priceCents × hoursBooked × chargedGuests / durationHours)
 */
export function hourlyBaseCents(
  priceCents: number,
  hoursBooked: number,
  durationHours: number,
  pricingModel: PricingModelValue,
  guests: number,
  minGuests: number | null | undefined,
): number {
  return Math.round(
    (priceCents * hoursBooked * chargedGuests(pricingModel, guests, minGuests)) / durationHours,
  );
}

/* ─── Guest types (kids prices) ───────────────────────────────────────────
 *
 * On a PER_PERSON listing with guest types, each night (or the slot's date)
 * has an adult price and one price per guest type: the special-date price
 * when that date has one, otherwise the normal price. Adults pay the adult
 * price; each guest type pays its own. The minimum applies to adults and is
 * enforced as a rule (see guest-types.ts), never charged on top.
 */

/** Prices in force on one date, in cents. */
export interface GuestRates {
  adultCents: number;
  /** Guest type id → cents. Every guest type of the listing has an entry. */
  typeCents: Record<string, number>;
}

/** The special-date row for a date, as stored: adult price + optional per-type prices. */
export interface SpecialDatePrice {
  price: number | string | { toString(): string };
  guestTypePrices?: unknown;
}

const toCents = (v: unknown): number => Math.round(Number(v) * 100);

/**
 * Rates for one date: the special price when the date has one (and, per guest
 * type, that type's special price if set), otherwise the normal prices.
 */
export function guestRatesFor(
  adultBaseCents: number,
  types: ReadonlyArray<{ id: string; price: number }>,
  special: SpecialDatePrice | null | undefined,
): GuestRates {
  const typePrices =
    special?.guestTypePrices && typeof special.guestTypePrices === 'object' && !Array.isArray(special.guestTypePrices)
      ? (special.guestTypePrices as Record<string, unknown>)
      : {};
  const typeCents: Record<string, number> = {};
  for (const t of types) {
    const own = Object.prototype.hasOwnProperty.call(typePrices, t.id) ? Number(typePrices[t.id]) : NaN;
    typeCents[t.id] = Number.isFinite(own) && own >= 0 ? toCents(own) : toCents(t.price);
  }
  return { adultCents: special ? toCents(special.price) : adultBaseCents, typeCents };
}

/** One date's price for the group: adults × adult price + Σ count × type price. */
export function guestGroupCents(rates: GuestRates, adults: number, typeCounts: Readonly<Record<string, number>>): number {
  let cents = rates.adultCents * adults;
  for (const [id, count] of Object.entries(typeCounts)) cents += (rates.typeCents[id] ?? 0) * count;
  return cents;
}

/** DAILY with guest types: each night priced with that night's rates, summed. */
export function dailyGuestTypesBaseCents(
  nights: ReadonlyArray<GuestRates>,
  adults: number,
  typeCounts: Readonly<Record<string, number>>,
): number {
  return nights.reduce((sum, rates) => sum + guestGroupCents(rates, adults, typeCounts), 0);
}

/** HOURLY with guest types: the date's group price, pro-rata by hours like hourlyBaseCents. */
export function hourlyGuestTypesBaseCents(
  rates: GuestRates,
  hoursBooked: number,
  durationHours: number,
  adults: number,
  typeCounts: Readonly<Record<string, number>>,
): number {
  return Math.round((guestGroupCents(rates, adults, typeCounts) * hoursBooked) / durationHours);
}
