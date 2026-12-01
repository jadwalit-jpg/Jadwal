/**
 * CreateBookingDto — selectedExtrasQty has its own validator (add-on names as
 * keys), while guestBreakdown keeps its strict identifier rule.
 */
import { validate } from 'class-validator';
import { plainToInstance } from 'class-transformer';
import { CreateBookingDto, IsValidExtrasQty } from '../../src/bookings/dto/create-booking.dto';

const BASE = {
  activityId: '2c5f1a6e-8d3b-4f7a-9c1d-5e6f7a8b9c0d',
  checkInDate: '2027-01-10',
  checkOutDate: '2027-01-11',
  guests: 2,
  bookingPhone: '+97455123456',
};

async function errorsFor(body: Record<string, unknown>) {
  const dto = plainToInstance(CreateBookingDto, { ...BASE, ...body });
  const errors = await validate(dto, { whitelist: true, forbidNonWhitelisted: true });
  return errors.map((e) => e.property);
}

describe('CreateBookingDto.selectedExtrasQty', () => {
  test.each([
    ['a space', 'Vip cabin'],
    ['Arabic letters', 'وجبة غداء'],
    ['a hyphen', 'Photo-shoot'],
    ['more than 30 characters', 'Private astronomy session with a telescope guide'],
    ['exactly 200 characters', 'x'.repeat(200)],
  ])('accepts a key with %s', async (_label, key) => {
    expect(await errorsFor({ selectedExtras: [key], selectedExtrasQty: { [key]: 1 } })).toEqual([]);
  });

  test('accepts up to 50 keys and values from 1 to 500', async () => {
    const fifty = Object.fromEntries(Array.from({ length: 50 }, (_, i) => [`Add-on ${i}`, i % 2 ? 1 : 500]));
    expect(await errorsFor({ selectedExtrasQty: fifty })).toEqual([]);
  });

  test.each([
    ['51 keys', Object.fromEntries(Array.from({ length: 51 }, (_, i) => [`Add-on ${i}`, 1]))],
    ['an empty key', { '': 1 }],
    ['a 201-character key', { ['x'.repeat(201)]: 1 }],
    ['the key prototype', { 'Vip cabin': 1, prototype: 1 }],
    ['a zero quantity', { 'Vip cabin': 0 }],
    ['a negative quantity', { 'Vip cabin': -1 }],
    ['a quantity above 500', { 'Vip cabin': 501 }],
    ['a fractional quantity', { 'Vip cabin': 1.5 }],
    ['a string quantity', { 'Vip cabin': '2' }],
    ['an array instead of an object', [['Vip cabin', 1]]],
  ])('rejects %s', async (_label, selectedExtrasQty) => {
    expect(await errorsFor({ selectedExtrasQty })).toEqual(['selectedExtrasQty']);
  });

  // __proto__ and constructor never reach the DTO validator: class-transformer
  // drops them while copying the object (and Nest's ValidationPipe strips them
  // before that). The validator still refuses all three if handed them directly.
  test.each(['__proto__', 'constructor', 'prototype'])('the validator itself refuses the key "%s"', (key) => {
    const value = JSON.parse(`{"Vip cabin": 1, "${key}": 1}`) as Record<string, number>;
    expect(Object.keys(value)).toContain(key);
    expect(new IsValidExtrasQty().validate(value, {} as any)).toBe(false);
  });

  test('is optional', async () => {
    expect(await errorsFor({})).toEqual([]);
    expect(await errorsFor({ selectedExtrasQty: null })).toEqual([]);
  });
});

describe('CreateBookingDto.guestBreakdown keeps its strict rule', () => {
  test('accepts identifier keys with non-negative integers', async () => {
    expect(await errorsFor({ guestBreakdown: { adults: 2, children: 0 } })).toEqual([]);
  });
  test.each([
    ['a key with a space', { 'small kids': 1 }],
    ['an Arabic key', { 'أطفال': 1 }],
    ['a 31-character key', { ['a'.repeat(31)]: 1 }],
    ['11 keys', Object.fromEntries(Array.from({ length: 11 }, (_, i) => [`k${i}`, 1]))],
    ['a negative value', { adults: -1 }],
  ])('rejects %s', async (_label, guestBreakdown) => {
    expect(await errorsFor({ guestBreakdown })).toEqual(['guestBreakdown']);
  });
});
