/**
 * Integration — the monthly calendar counts an HOURLY listing's places on the
 * right day, the same as the hourly slot API.
 *
 * Reported 7 Dec 2026 on the Katara dhow (one 18:30-20:30 trip a night): the
 * calendar showed 13 Dec 39, 14 Dec 82, 15 Dec 82 booked, while the slot API
 * (and the bookings in admin) had 14 Dec 39, 15 Dec 82, 16 Dec 57, 17 Dec 11.
 * Each calendar day was showing the larger of its own trip and the NEXT
 * evening's, because the calendar used the DAILY night window (check-in on
 * this date to check-out on the next) for hourly listings too.
 */

import { getTestContext, seedReference } from './_setup';
import { BookingsService } from '../../src/bookings/bookings.service';
import { LoyaltyService } from '../../src/common/services/loyalty.service';
import * as crypto from 'crypto';

const ctx = getTestContext();

beforeAll(async () => { await ctx.start(); }, 30_000);
beforeEach(async () => { await ctx.reset(); });
afterAll(async () => { await ctx.stop(); });

function makeBookingsService() {
  const prismaSvc = { client: ctx.prisma } as any;
  return new BookingsService(
    prismaSvc,
    { log: jest.fn().mockResolvedValue(undefined) } as any,
    { send: jest.fn().mockResolvedValue(undefined), notifyAdmins: jest.fn(), sendToMany: jest.fn() } as any,
    { acquire: jest.fn().mockResolvedValue('tok'), release: jest.fn().mockResolvedValue(undefined) } as any,
    {
      get: (k: string, fb?: string) =>
        (({ RESERVATION_WINDOW_MINUTES: '15', BOOKING_MAX_ADVANCE_MONTHS: '6', REDIS_LOCK_TTL_MS: '30000' }) as Record<string, string>)[k] ?? fb,
    } as any,
    new LoyaltyService(prismaSvc),
    {
      get: jest.fn().mockResolvedValue(null),
      set: jest.fn().mockResolvedValue(undefined),
      invalidate: jest.fn().mockResolvedValue(undefined),
      invalidateMany: jest.fn().mockResolvedValue(undefined),
    } as any,
    { sendBookingOtp: jest.fn().mockResolvedValue(undefined) } as any,
    { tryConsume: jest.fn().mockResolvedValue(true) } as any,
    { log: jest.fn() } as any,
  );
}

// A fixed month well in the future, so no day is "past" whenever this runs.
const MONTH = '2027-03';
const day = (n: number) => `${MONTH}-${String(n).padStart(2, '0')}`;
const at = (date: string, time: string) => new Date(`${date}T${time}:00.000Z`);

async function makeHourly(seed: any, over: Record<string, unknown> = {}) {
  return ctx.prisma.activity.create({
    data: {
      vendorId: seed.vendor.id, categoryId: seed.category.id,
      countryId: seed.country.id, cityId: seed.city.id,
      titleEn: 'Dhow', titleAr: 'داو',
      slug: 'dhow-' + crypto.randomUUID().slice(0, 8),
      descriptionEn: 'd', descriptionAr: 'و',
      locationAddress: 'Doha', locationLat: 25.28, locationLng: 51.53,
      bookingType: 'HOURLY', pricingModel: 'PER_PERSON', pricePerPerson: 70,
      hasUnits: false, unitCount: 0, unitCapacity: 1, capacity: 120,
      durationValue: 2, checkInTime: '18:30', checkOutTime: '20:30',
      coverImage: '/p.webp', status: 'ACTIVE',
      ...over,
    },
  });
}

async function book(seed: any, activityId: string, date: string, start: string, end: string, guests: number) {
  return ctx.prisma.booking.create({
    data: {
      ref: 'JDWL-' + crypto.randomUUID().slice(0, 8).toUpperCase(),
      activityId, customerId: seed.customer.id, vendorId: seed.vendor.id,
      startDatetime: at(date, start), endDatetime: at(date, end),
      guests, status: 'CONFIRMED', totalPrice: guests * 70, serviceFee: 0,
      bookingPhone: '+97455123456',
    },
  });
}

/** The Katara dhow's week: several bookings per evening, as in admin. */
async function dhowWeek(seed: any, activityId: string) {
  const perDay: Record<number, number[]> = { 14: [20, 19], 15: [40, 30, 12], 16: [50, 7], 17: [11] };
  for (const [d, list] of Object.entries(perDay)) {
    for (const g of list) await book(seed, activityId, day(Number(d)), '18:30', '20:30', g);
  }
}

describe('HOURLY calendar: each day counts only its own slots', () => {
  test('the 18:30-20:30 dhow: calendar booked = the slot API, day by day', async () => {
    const seed = await seedReference(ctx.prisma);
    const svc = makeBookingsService();
    const act = await makeHourly(seed);
    await dhowWeek(seed, act.id);

    const cal: any = await svc.getCalendarAvailability(act.id, MONTH);
    const byDate = new Map(cal.days.map((x: any) => [x.date, x]));

    const expected: Record<number, number> = { 13: 0, 14: 39, 15: 82, 16: 57, 17: 11, 18: 0 };
    for (const [d, booked] of Object.entries(expected)) {
      const date = day(Number(d));
      const c: any = byDate.get(date);
      const slots: any[] = (await svc.getHourlyAvailability(act.id, date)).slots;
      expect(slots).toHaveLength(1);
      // Both APIs give the same count, and it is the bookings of that date.
      expect({ date, booked: c.booked }).toEqual({ date, booked });
      expect({ date, slotBooked: slots[0].booked }).toEqual({ date, slotBooked: booked });
      expect(c.available).toBe(120 - booked);
      expect(c.available).toBe(slots[0].available);
      expect(c.isFullyBooked).toBe(false);
    }
  });

  test('the date picker greys out only a day with no places left', async () => {
    const seed = await seedReference(ctx.prisma);
    const svc = makeBookingsService();
    // 82 places: the 15th is full, the 14th still has 43.
    const act = await makeHourly(seed, { capacity: 82 });
    await dhowWeek(seed, act.id);

    const cal: any = await svc.getCalendarAvailability(act.id, MONTH);
    for (const d of [13, 14, 15, 16, 17, 18]) {
      const date = day(d);
      const c: any = cal.days.find((x: any) => x.date === date);
      const [slot]: any[] = (await svc.getHourlyAvailability(act.id, date)).slots;
      // The picker greys a day on isFullyBooked. It must match "no places
      // left in any slot", and the count must match the slot API.
      expect({ date, full: c.isFullyBooked }).toEqual({ date, full: slot.available === 0 });
      expect({ date, available: c.available }).toEqual({ date, available: slot.available });
    }
    expect(cal.days.find((x: any) => x.date === day(14)).available).toBe(43);
    expect(cal.days.find((x: any) => x.date === day(15)).isFullyBooked).toBe(true);
  });

  test('a longer opening day: a booking late on the 14th never counts on the 13th', async () => {
    const seed = await seedReference(ctx.prisma);
    const svc = makeBookingsService();
    const act = await makeHourly(seed, { capacity: 10, checkInTime: '09:00', checkOutTime: '21:00' });
    await book(seed, act.id, day(14), '09:00', '11:00', 4);
    await book(seed, act.id, day(14), '19:00', '21:00', 10);

    const cal: any = await svc.getCalendarAvailability(act.id, MONTH);
    const d13 = cal.days.find((x: any) => x.date === day(13));
    const d14 = cal.days.find((x: any) => x.date === day(14));
    expect(d13.booked).toBe(0);
    expect(d13.available).toBe(10);
    expect(d13.isFullyBooked).toBe(false);
    // The 14th: peak 10 in the evening, but the morning slots still have places.
    expect(d14.booked).toBe(10);
    expect(d14.isFullyBooked).toBe(false);
    const slots: any[] = (await svc.getHourlyAvailability(act.id, day(14))).slots;
    expect(Math.max(...slots.map((s) => s.booked))).toBe(d14.booked);
  });

  test('DAILY listings keep the night window (check-in today to check-out tomorrow)', async () => {
    const seed = await seedReference(ctx.prisma);
    const svc = makeBookingsService();
    const act = await makeHourly(seed, {
      bookingType: 'DAILY', pricingModel: 'PER_PERSON', capacity: 30,
      durationValue: null, checkInTime: '15:00', checkOutTime: '12:00',
    });
    // One night, the 14th to the 15th.
    await ctx.prisma.booking.create({
      data: {
        ref: 'JDWL-' + crypto.randomUUID().slice(0, 8).toUpperCase(),
        activityId: act.id, customerId: seed.customer.id, vendorId: seed.vendor.id,
        startDatetime: at(day(14), '15:00'), endDatetime: at(day(15), '12:00'),
        guests: 6, status: 'CONFIRMED', totalPrice: 600, serviceFee: 0, bookingPhone: '+97455123456',
      },
    });
    const cal: any = await svc.getCalendarAvailability(act.id, MONTH);
    const booked = (d: number) => cal.days.find((x: any) => x.date === day(d)).booked;
    expect([booked(13), booked(14), booked(15)]).toEqual([0, 6, 0]);
  });
});
