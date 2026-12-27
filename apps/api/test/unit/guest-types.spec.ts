/**
 * Guest types (kids prices): reading the listing's rows, minting ids for new
 * rows, resolving a booking's breakdown into adults / places / add-on payers,
 * and the "2 Adults, 2 Kids" text the emails and views show.
 */
import { BadRequestException } from '@nestjs/common';
import {
  formatGuestLines, guestTypeFields, normalizeGuestTypesInput, parseGuestTypes, resolveGuests, GUEST_TYPE_ID_RE,
} from '../../src/bookings/guest-types';

const KIDS = { id: 'gt_kids01', name: 'Kids (3-10)', nameAr: 'أطفال (3-10 سنوات)', price: 150, countsTowardCapacity: true, paysPerPersonExtras: true };
const U3 = { id: 'gt_under3', name: 'Under 3', nameAr: 'أقل من 3 سنوات', price: 0, countsTowardCapacity: false, paysPerPersonExtras: false };
const camp = { pricingModel: 'PER_PERSON', minGuests: 2, guestTypes: [KIDS, U3], adultLabel: 'Adults (11+)', adultLabelAr: 'بالغين (11 سنة وفوق)' };

describe('parseGuestTypes', () => {
  it('keeps well-formed rows, drops broken ones, defaults both switches to on', () => {
    expect(parseGuestTypes([
      { id: 'gt_kids01', name: 'Kids (3-10)', price: 150 },
      { id: 'bad id', name: 'X', price: 1 },
      { id: 'gt_noname', name: '  ', price: 1 },
      { id: 'gt_negativ', name: 'Neg', price: -1 },
      { id: 'gt_kids01', name: 'Duplicate', price: 1 },
    ])).toEqual([{ id: 'gt_kids01', name: 'Kids (3-10)', price: 150, countsTowardCapacity: true, paysPerPersonExtras: true }]);
    expect(parseGuestTypes(null)).toEqual([]);
    expect(parseGuestTypes('nope')).toEqual([]);
  });
});

describe('normalizeGuestTypesInput / guestTypeFields', () => {
  it('keeps a valid id, mints one for a new or duplicate row, trims names', () => {
    const rows = normalizeGuestTypesInput([
      { id: 'gt_kids01', name: ' Kids (3-10) ', price: 150 },
      { name: 'Under 3', price: 0, countsTowardCapacity: false, paysPerPersonExtras: false },
      { id: 'gt_kids01', name: 'Copy', price: 1 },
    ]);
    expect(rows[0]).toEqual({ id: 'gt_kids01', name: 'Kids (3-10)', price: 150, countsTowardCapacity: true, paysPerPersonExtras: true });
    expect(rows[1].id).toMatch(GUEST_TYPE_ID_RE);
    expect(rows[1]).toEqual(expect.objectContaining({ countsTowardCapacity: false, paysPerPersonExtras: false }));
    expect(rows[2].id).not.toBe('gt_kids01');
  });

  it('returns only the fields sent; empty labels go back to the default; a blank name is refused', () => {
    expect(guestTypeFields({})).toEqual({});
    expect(guestTypeFields({ adultLabel: '  ', adultLabelAr: 'بالغين (11 سنة وفوق)' })).toEqual({ adultLabel: null, adultLabelAr: 'بالغين (11 سنة وفوق)' });
    expect(guestTypeFields({ guestTypes: [] })).toEqual({ guestTypes: [] });
    expect(() => guestTypeFields({ guestTypes: [{ name: '   ', price: 1 }] })).toThrow('Each guest type needs a name');
  });
});

describe('resolveGuests', () => {
  it('2 adults + 2 kids + 1 under 3: 4 places, 4 add-on payers, readable lines', () => {
    const r = resolveGuests(camp, 5, { adults: 2, gt_kids01: 2, gt_under3: 1 });
    expect(r).toEqual(expect.objectContaining({ adults: 2, typeCounts: { gt_kids01: 2, gt_under3: 1 }, totalPeople: 5, places: 4, addOnPayers: 4 }));
    expect(formatGuestLines(r.lines)).toBe('2 Adults (11+), 2 Kids (3-10), 1 Under 3');
    expect(formatGuestLines(r.lines, 'AR')).toBe('2 بالغين (11 سنة وفوق)، 2 أطفال (3-10 سنوات)، 1 أقل من 3 سنوات');
  });

  it('no breakdown: everyone is an adult', () => {
    expect(resolveGuests(camp, 3, undefined)).toEqual(expect.objectContaining({ adults: 3, places: 3, addOnPayers: 3 }));
  });

  it('the minimum counts adults only: 1 adult + 1 kid is refused with a readable code', () => {
    try {
      resolveGuests(camp, 2, { adults: 1, gt_kids01: 1 });
      throw new Error('expected a refusal');
    } catch (e: any) {
      expect(e).toBeInstanceOf(BadRequestException);
      expect(e.getResponse()).toEqual(expect.objectContaining({ errorCode: 'BOOKING.MIN_ADULTS', params: { count: 2 } }));
    }
  });

  it('refuses a breakdown that does not add up or names an unknown guest type; ignores prototype keys only as unknown', () => {
    expect(() => resolveGuests(camp, 5, { adults: 2, gt_kids01: 2 })).toThrow('must equal guests');
    expect(() => resolveGuests(camp, 4, { adults: 2, gt_other: 2 })).toThrow('does not have');
    expect(() => resolveGuests(camp, 4, JSON.parse('{"adults":2,"constructor":2}'))).toThrow('does not have');
  });

  it('without guest types (or on a flat price) every guest is an adult, exactly as before', () => {
    const plain = { pricingModel: 'PER_PERSON', minGuests: 2, guestTypes: null };
    expect(resolveGuests(plain, 1, undefined)).toEqual({ adults: 1, typeCounts: {}, totalPeople: 1, places: 1, addOnPayers: 1, lines: null });
    expect(resolveGuests({ ...camp, pricingModel: 'PER_UNIT' }, 4, undefined).lines).toBeNull();
    // An old-style breakdown still only has to add up.
    expect(resolveGuests(plain, 3, { adults: 2, children: 1 }).places).toBe(3);
  });
});

describe('formatGuestLines', () => {
  it('null for bookings without lines (old object breakdowns included)', () => {
    expect(formatGuestLines(null)).toBeNull();
    expect(formatGuestLines({ adults: 2, children: 1 })).toBeNull();
  });
});
