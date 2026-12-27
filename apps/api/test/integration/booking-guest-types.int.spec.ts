/**
 * Integration — kids prices for the desert camps (guest types), through the
 * real createBooking path (Serializable transaction, Postgres) and, for the
 * name test, through POST /bookings with the production ValidationPipe.
 *
 * Ali's rules (3 Dec 2026), overnight camp: adults 250 (350 on 24–31 Dec),
 * Kids (3-10) 150 (180 on 24–31 Dec), Under 3 free; full-day camp: adults
 * 150, kids 90. Minimum 2 ADULTS, kids on top. Capacity and per-person
 * add-ons count adults + kids 3–10, never under 3s. Every total below is the
 * base price before the QAR 5 service fee, which the payment adds on top.
 *
 * The guest types are saved through AdminService.updateActivity (the form
 * path), special prices through the vendor service (the calendar path).
 */
import { Test } from '@nestjs/testing';
import { BadRequestException, INestApplication, ValidationPipe } from '@nestjs/common';
import * as request from 'supertest';
import { randomUUID } from 'crypto';
import { getTestContext, seedReference } from './_setup';
import { VendorService } from '../../src/vendor/vendor.service';
import { AdminService } from '../../src/admin/admin.service';
import { BookingsService } from '../../src/bookings/bookings.service';
import { BookingsController } from '../../src/bookings/bookings.controller';
import { BookingRescheduleService } from '../../src/admin/booking-reschedule.service';
import { NotificationService } from '../../src/common/services/notification.service';
import { LoyaltyService } from '../../src/common/services/loyalty.service';
import { PrismaService } from '../../src/prisma/prisma.service';
import { JwtAuthGuard } from '../../src/auth/guards/jwt-auth.guard';
import { TermsAcceptedGuard } from '../../src/auth/guards/terms-accepted.guard';
import { makeSessionDenylistMock } from '../mocks/auth-deps.mock';

const ctx = getTestContext();
const SERVICE_FEE = 5; // seedReference country.serviceFeeFixed

const config = {
  get: (k: string, fb?: string) =>
    (({ RESERVATION_WINDOW_MINUTES: '15', BOOKING_MAX_ADVANCE_MONTHS: '6', REDIS_LOCK_TTL_MS: '30000' }) as Record<string, string>)[k] ?? fb,
} as any;

function makeServices() {
  const prismaSvc = { client: ctx.prisma } as any;
  const loyalty = new LoyaltyService(prismaSvc);
  const noop = {
    send: jest.fn().mockResolvedValue(undefined),
    notifyAdmins: jest.fn().mockResolvedValue(undefined),
    sendToMany: jest.fn().mockResolvedValue(undefined),
  } as any;
  const cache = {
    get: jest.fn().mockResolvedValue(null),
    set: jest.fn().mockResolvedValue(undefined),
    invalidate: jest.fn().mockResolvedValue(undefined),
    invalidateMany: jest.fn().mockResolvedValue(undefined),
  } as any;
  const redisLock = { acquire: jest.fn().mockResolvedValue('lock-token'), release: jest.fn().mockResolvedValue(undefined) } as any;
  const vendor = new VendorService(prismaSvc, noop, loyalty, cache, makeSessionDenylistMock() as any);
  const admin = new AdminService(
    prismaSvc, noop, loyalty, cache,
    { invalidate: jest.fn().mockResolvedValue(undefined), invalidateMany: jest.fn().mockResolvedValue(undefined) } as any,
    makeSessionDenylistMock() as any,
  );
  const bookings = new BookingsService(
    prismaSvc, { log: jest.fn().mockResolvedValue(undefined) } as any, noop, redisLock,
    config, loyalty, cache,
    { sendBookingOtp: jest.fn().mockResolvedValue(undefined) } as any,
    { tryConsume: jest.fn().mockResolvedValue(true) } as any,
    { log: jest.fn() } as any,
  );
  const reschedule = new BookingRescheduleService(
    prismaSvc, new NotificationService(prismaSvc, { sendToUser: jest.fn().mockResolvedValue(undefined) } as any), cache, redisLock, config,
  );
  return { vendor, admin, bookings, reschedule };
}

function futureDate(days: number): string {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

const KIDS = { name: 'Kids (3-10)', nameAr: 'أطفال (3-10 سنوات)', price: 150, countsTowardCapacity: true, paysPerPersonExtras: true };
const UNDER_3 = { name: 'Under 3', nameAr: 'أقل من 3 سنوات', price: 0, countsTowardCapacity: false, paysPerPersonExtras: false };

/**
 * The overnight camp as Ali runs it (DAILY, 250 per person, minimum 2), with
 * its guest types saved through the admin form path. Returns the guest type
 * ids the server stored.
 */
async function makeOvernightCamp(admin: AdminService, activityId: string, overrides: Record<string, unknown> = {}) {
  await ctx.prisma.activity.update({
    where: { id: activityId },
    data: {
      bookingType: 'DAILY', pricingModel: 'PER_PERSON', pricePerPerson: 250, minGuests: 2,
      durationValue: null, checkInTime: '14:00', checkOutTime: '09:00',
      capacity: 60, hasUnits: false, unitCount: 0, unitCapacity: 1, activeDays: [],
      ...overrides,
    },
  });
  await admin.updateActivity(activityId, {
    guestTypes: [KIDS, UNDER_3], adultLabel: 'Adults (11+)', adultLabelAr: 'بالغين (11 سنة وفوق)',
  } as any);
  return guestTypeIds(activityId);
}

async function guestTypeIds(activityId: string) {
  const a = await ctx.prisma.activity.findUniqueOrThrow({ where: { id: activityId }, select: { guestTypes: true } });
  const rows = a.guestTypes as Array<{ id: string; name: string }>;
  return { kids: rows.find((r) => r.name === KIDS.name)!.id, under3: rows.find((r) => r.name === UNDER_3.name)!.id };
}

async function book(bookings: BookingsService, customerId: string, dto: Record<string, unknown>) {
  const res: any = await bookings.createBooking(customerId, { bookingPhone: '+97455123456', ...dto } as any);
  const booking = await ctx.prisma.booking.findUniqueOrThrow({ where: { id: res.booking.id } });
  const payment = await ctx.prisma.payment.findUniqueOrThrow({ where: { bookingId: res.booking.id } });
  return { booking, payment };
}

/** One overnight stay starting `day` days from now, with a breakdown. */
function overnight(activityId: string, day: number, counts: { adults: number; kids?: number; under3?: number }, ids: { kids: string; under3: string }, nights = 1) {
  const breakdown: Record<string, number> = { adults: counts.adults };
  if (counts.kids) breakdown[ids.kids] = counts.kids;
  if (counts.under3) breakdown[ids.under3] = counts.under3;
  const guests = counts.adults + (counts.kids ?? 0) + (counts.under3 ?? 0);
  return { activityId, checkInDate: futureDate(day), checkOutDate: futureDate(day + nights), guests, guestBreakdown: breakdown };
}

beforeAll(async () => { await ctx.start(); }, 30_000);
afterAll(async () => { await ctx.stop(); });

describe('services (createBooking)', () => {
  beforeEach(async () => { await ctx.reset(); });

  describe('overnight camp, normal night (adults 250, kids 150, under 3 free)', () => {
    test('2 adults + 2 kids 3–10 = 800', async () => {
      const seed = await seedReference(ctx.prisma);
      const { admin, bookings } = makeServices();
      const ids = await makeOvernightCamp(admin, seed.activity.id);
      const { booking, payment } = await book(bookings, seed.customer.id, overnight(seed.activity.id, 10, { adults: 2, kids: 2 }, ids));
      expect(Number(booking.totalPrice)).toBe(800);
      expect(Number(payment.amount)).toBe(800 + SERVICE_FEE);
    });

    test('2 adults + 1 kid + 1 under 3 = 650', async () => {
      const seed = await seedReference(ctx.prisma);
      const { admin, bookings } = makeServices();
      const ids = await makeOvernightCamp(admin, seed.activity.id);
      const { booking } = await book(bookings, seed.customer.id, overnight(seed.activity.id, 10, { adults: 2, kids: 1, under3: 1 }, ids));
      expect(Number(booking.totalPrice)).toBe(650);
    });

    test('3 adults = 750', async () => {
      const seed = await seedReference(ctx.prisma);
      const { admin, bookings } = makeServices();
      const ids = await makeOvernightCamp(admin, seed.activity.id);
      const { booking } = await book(bookings, seed.customer.id, overnight(seed.activity.id, 10, { adults: 3 }, ids));
      expect(Number(booking.totalPrice)).toBe(750);
    });

    test('the booking stores readable lines and counts only adults + kids as guests (places)', async () => {
      const seed = await seedReference(ctx.prisma);
      const { admin, bookings } = makeServices();
      const ids = await makeOvernightCamp(admin, seed.activity.id);
      const { booking } = await book(bookings, seed.customer.id, overnight(seed.activity.id, 10, { adults: 2, kids: 2, under3: 1 }, ids));
      expect(booking.guests).toBe(4);
      expect(booking.guestBreakdown).toEqual([
        { key: 'adults', name: 'Adults (11+)', nameAr: 'بالغين (11 سنة وفوق)', count: 2 },
        { key: ids.kids, name: 'Kids (3-10)', nameAr: 'أطفال (3-10 سنوات)', count: 2 },
        { key: ids.under3, name: 'Under 3', nameAr: 'أقل من 3 سنوات', count: 1 },
      ]);
    });
  });

  describe('festive nights (24–31 Dec: adults 350, kids 180)', () => {
    test('a special night: 2 adults + 2 kids = 2 × 350 + 2 × 180 = 1,060', async () => {
      const seed = await seedReference(ctx.prisma);
      const { admin, vendor, bookings } = makeServices();
      const ids = await makeOvernightCamp(admin, seed.activity.id);
      await vendor.createActivitySpecialPrice(seed.vendorUser.id, seed.activity.id, { date: futureDate(25), price: 350, guestTypePrices: { [ids.kids]: 180 } });
      const { booking, payment } = await book(bookings, seed.customer.id, overnight(seed.activity.id, 25, { adults: 2, kids: 2 }, ids));
      expect(Number(booking.totalPrice)).toBe(1060);
      expect(Number(payment.amount)).toBe(1060 + SERVICE_FEE);
    });

    test('a stay crossing 23 → 24 Dec prices each night separately: 800 + 1,060 = 1,860', async () => {
      const seed = await seedReference(ctx.prisma);
      const { admin, vendor, bookings } = makeServices();
      const ids = await makeOvernightCamp(admin, seed.activity.id);
      // Night 1 ("23 Dec") normal, night 2 ("24 Dec") special.
      await vendor.createActivitySpecialPrice(seed.vendorUser.id, seed.activity.id, { date: futureDate(31), price: 350, guestTypePrices: { [ids.kids]: 180 } });
      const { booking } = await book(bookings, seed.customer.id, overnight(seed.activity.id, 30, { adults: 2, kids: 2 }, ids, 2));
      expect(Number(booking.totalPrice)).toBe(1860);
    });

    test('a special date with no price for a guest type uses that type\'s normal price', async () => {
      const seed = await seedReference(ctx.prisma);
      const { admin, vendor, bookings } = makeServices();
      const ids = await makeOvernightCamp(admin, seed.activity.id);
      await vendor.createActivitySpecialPrice(seed.vendorUser.id, seed.activity.id, { date: futureDate(25), price: 350 });
      const { booking } = await book(bookings, seed.customer.id, overnight(seed.activity.id, 25, { adults: 2, kids: 2 }, ids));
      expect(Number(booking.totalPrice)).toBe(2 * 350 + 2 * 150);
    });
  });

  test('1 adult + 1 kid on the overnight camp: refused with a readable sentence pointing to WhatsApp', async () => {
    const seed = await seedReference(ctx.prisma);
    const { admin, bookings } = makeServices();
    const ids = await makeOvernightCamp(admin, seed.activity.id);
    const err: any = await bookings.createBooking(seed.customer.id, { bookingPhone: '+97455123456', ...overnight(seed.activity.id, 10, { adults: 1, kids: 1 }, ids) } as any)
      .catch((e) => e);
    expect(err).toBeInstanceOf(BadRequestException);
    expect(err.getResponse()).toEqual(expect.objectContaining({
      errorCode: 'BOOKING.MIN_ADULTS',
      params: { count: 2 },
      message: expect.stringMatching(/at least 2 adults.*WhatsApp/),
    }));
    expect(await ctx.prisma.booking.count()).toBe(0);
  });

  test('full-day camp (adults 150, kids 90): 2 adults + 2 kids 3–10 = 480', async () => {
    const seed = await seedReference(ctx.prisma); // HOURLY, PER_PERSON
    const { admin, bookings } = makeServices();
    await ctx.prisma.activity.update({
      where: { id: seed.activity.id },
      data: { pricePerPerson: 150, durationValue: 7, checkInTime: '14:00', checkOutTime: '21:00', minGuests: 1, capacity: 60 },
    });
    await admin.updateActivity(seed.activity.id, { guestTypes: [{ ...KIDS, price: 90 }, UNDER_3] } as any);
    const ids = await guestTypeIds(seed.activity.id);
    const { booking, payment } = await book(bookings, seed.customer.id, {
      activityId: seed.activity.id, checkInDate: futureDate(9), slotTime: '14:00', guests: 4, guestBreakdown: { adults: 2, [ids.kids]: 2 },
    });
    expect(Number(booking.totalPrice)).toBe(480);
    expect(Number(payment.amount)).toBe(480 + SERVICE_FEE);
  });

  test('any hourly per-person listing (not a camp), 2-hour slot: 2 adults × 120 + 1 kid × 70 = 310', async () => {
    const seed = await seedReference(ctx.prisma); // HOURLY, PER_PERSON
    const { admin, bookings } = makeServices();
    await ctx.prisma.activity.update({
      where: { id: seed.activity.id },
      data: { pricePerPerson: 120, durationValue: 2, checkInTime: '09:00', checkOutTime: '17:00', minGuests: 1, capacity: 20 },
    });
    await admin.updateActivity(seed.activity.id, { guestTypes: [{ name: 'Child (4-12)', nameAr: 'طفل (4-12)', price: 70 }] } as any);
    const a = await ctx.prisma.activity.findUniqueOrThrow({ where: { id: seed.activity.id }, select: { guestTypes: true } });
    const childId = (a.guestTypes as Array<{ id: string }>)[0].id;
    const { booking, payment } = await book(bookings, seed.customer.id, {
      activityId: seed.activity.id, checkInDate: futureDate(9), slotTime: '10:00', guests: 3, guestBreakdown: { adults: 2, [childId]: 1 },
    });
    expect(Number(booking.totalPrice)).toBe(310);
    expect(Number(payment.amount)).toBe(310 + SERVICE_FEE);
    expect(booking.guests).toBe(3);
    expect(booking.guestBreakdown).toEqual([
      { key: 'adults', name: 'Adults', nameAr: 'بالغين', count: 2 },
      { key: childId, name: 'Child (4-12)', nameAr: 'طفل (4-12)', count: 1 },
    ]);
  });

  describe('per-person add-on VipCabin (QAR 100 per person)', () => {
    test('quantity picker: 2 adults + 2 kids + 1 under 3 pay for 4 → 400 on top of 800', async () => {
      const seed = await seedReference(ctx.prisma);
      const { admin, bookings } = makeServices();
      const ids = await makeOvernightCamp(admin, seed.activity.id, { extraServices: [{ name: 'VipCabin', price: 100, perPerson: true }] });
      const { booking } = await book(bookings, seed.customer.id, { ...overnight(seed.activity.id, 10, { adults: 2, kids: 2, under3: 1 }, ids), selectedExtras: ['VipCabin'] });
      expect(Number(booking.totalPrice)).toBe(800 + 400);
      expect(booking.selectedExtras).toEqual([expect.objectContaining({ name: 'VipCabin', qty: 4, price: 100 })]);
    });

    test('quantity picker never charges more than the 4 payers, even if 5 is sent', async () => {
      const seed = await seedReference(ctx.prisma);
      const { admin, bookings } = makeServices();
      const ids = await makeOvernightCamp(admin, seed.activity.id, { extraServices: [{ name: 'VipCabin', price: 100, perPerson: true }] });
      const { booking } = await book(bookings, seed.customer.id, {
        ...overnight(seed.activity.id, 10, { adults: 2, kids: 2, under3: 1 }, ids), selectedExtras: ['VipCabin'], selectedExtrasQty: { VipCabin: 5 },
      });
      expect(Number(booking.totalPrice)).toBe(1200);
    });

    test('"Charge for every guest in the booking": also 4 × 100 = 400', async () => {
      const seed = await seedReference(ctx.prisma);
      const { admin, bookings } = makeServices();
      const ids = await makeOvernightCamp(admin, seed.activity.id, { extraServices: [{ name: 'VipCabin', price: 100, perPerson: true, wholeGroup: true }] });
      const { booking } = await book(bookings, seed.customer.id, { ...overnight(seed.activity.id, 10, { adults: 2, kids: 2, under3: 1 }, ids), selectedExtras: ['VipCabin'] });
      expect(Number(booking.totalPrice)).toBe(1200);
      expect(booking.selectedExtras).toEqual([expect.objectContaining({ qty: 4, wholeGroup: true })]);
    });
  });

  describe('capacity: adults and kids 3–10 use places, under 3s do not', () => {
    test('capacity 4: 2 adults + 2 kids + 3 under 3 fit; then the camp is full for 2 more adults', async () => {
      const seed = await seedReference(ctx.prisma);
      const { admin, bookings } = makeServices();
      const ids = await makeOvernightCamp(admin, seed.activity.id, { capacity: 4 });
      const first = await book(bookings, seed.customer.id, overnight(seed.activity.id, 10, { adults: 2, kids: 2, under3: 3 }, ids));
      expect(first.booking.guests).toBe(4);
      const other = await ctx.prisma.user.create({ data: { fullName: 'Other', email: `o-${randomUUID().slice(0, 6)}@t.com`, password: '$2b$10$dummy', role: 'CUSTOMER', emailVerified: true } });
      await expect(book(bookings, other.id, overnight(seed.activity.id, 10, { adults: 2 }, ids))).rejects.toThrow(/fully booked|seat/i);
    });

    test('capacity 4: 3 adults + 2 kids (5 places) is refused, 3 adults + 1 kid + 2 under 3 (4 places) is taken', async () => {
      const seed = await seedReference(ctx.prisma);
      const { admin, bookings } = makeServices();
      const ids = await makeOvernightCamp(admin, seed.activity.id, { capacity: 4 });
      await expect(book(bookings, seed.customer.id, overnight(seed.activity.id, 10, { adults: 3, kids: 2 }, ids))).rejects.toThrow(/seat|fully booked/i);
      const ok = await book(bookings, seed.customer.id, overnight(seed.activity.id, 10, { adults: 3, kids: 1, under3: 2 }, ids));
      expect(ok.booking.guests).toBe(4);
    });
  });

  describe('a listing without guest types prices exactly as before (regression)', () => {
    async function plainCamp(activityId: string) {
      await ctx.prisma.activity.update({
        where: { id: activityId },
        data: { bookingType: 'DAILY', pricingModel: 'PER_PERSON', pricePerPerson: 250, minGuests: 2, durationValue: null, checkInTime: '14:00', checkOutTime: '09:00', capacity: 60, hasUnits: false, activeDays: [] },
      });
    }

    test('3 guests = 750, 1 guest charged the minimum of 2 = 500, guests stored as sent', async () => {
      const seed = await seedReference(ctx.prisma);
      const { bookings } = makeServices();
      await plainCamp(seed.activity.id);
      const three = await book(bookings, seed.customer.id, { activityId: seed.activity.id, checkInDate: futureDate(10), checkOutDate: futureDate(11), guests: 3 });
      expect(Number(three.booking.totalPrice)).toBe(750);
      expect(three.booking.guests).toBe(3);
      const one = await book(bookings, seed.customer.id, { activityId: seed.activity.id, checkInDate: futureDate(12), checkOutDate: futureDate(13), guests: 1 });
      expect(Number(one.booking.totalPrice)).toBe(500);
      expect(one.booking.guests).toBe(1);
    });

    test('an old-style breakdown is still accepted and stored as it was sent', async () => {
      const seed = await seedReference(ctx.prisma);
      const { bookings } = makeServices();
      await plainCamp(seed.activity.id);
      const { booking } = await book(bookings, seed.customer.id, {
        activityId: seed.activity.id, checkInDate: futureDate(10), checkOutDate: futureDate(11), guests: 3, guestBreakdown: { adults: 2, children: 1 },
      });
      expect(Number(booking.totalPrice)).toBe(750);
      expect(booking.guestBreakdown).toEqual({ adults: 2, children: 1 });
    });

    test('guest types on a flat-price (PER_UNIT) listing are ignored', async () => {
      const seed = await seedReference(ctx.prisma);
      const { admin, bookings } = makeServices();
      await ctx.prisma.activity.update({
        where: { id: seed.activity.id },
        data: { bookingType: 'DAILY', pricingModel: 'PER_UNIT', pricePerPerson: 1200, minGuests: 1, durationValue: null, checkInTime: '14:00', checkOutTime: '12:00', capacity: 10, hasUnits: false, activeDays: [] },
      });
      await admin.updateActivity(seed.activity.id, { guestTypes: [KIDS] } as any);
      const { booking } = await book(bookings, seed.customer.id, { activityId: seed.activity.id, checkInDate: futureDate(10), checkOutDate: futureDate(11), guests: 4 });
      expect(Number(booking.totalPrice)).toBe(1200);
      expect(booking.guestBreakdown).toBeNull();
    });
  });

  describe('a bad breakdown is refused', () => {
    test('a breakdown that does not add up to the guests', async () => {
      const seed = await seedReference(ctx.prisma);
      const { admin, bookings } = makeServices();
      const ids = await makeOvernightCamp(admin, seed.activity.id);
      await expect(bookings.createBooking(seed.customer.id, {
        activityId: seed.activity.id, checkInDate: futureDate(10), checkOutDate: futureDate(11), guests: 5, bookingPhone: '+97455123456',
        guestBreakdown: { adults: 2, [ids.kids]: 2 },
      } as any)).rejects.toThrow('Guest breakdown total (4) must equal guests (5)');
    });

    test('a guest type the listing does not have', async () => {
      const seed = await seedReference(ctx.prisma);
      const { admin, bookings } = makeServices();
      await makeOvernightCamp(admin, seed.activity.id);
      await expect(bookings.createBooking(seed.customer.id, {
        activityId: seed.activity.id, checkInDate: futureDate(10), checkOutDate: futureDate(11), guests: 4, bookingPhone: '+97455123456',
        guestBreakdown: { adults: 2, gt_notthislisting: 2 },
      } as any)).rejects.toThrow('The guest breakdown names a guest type this listing does not have');
    });

    test('a special price for a guest type the listing does not have', async () => {
      const seed = await seedReference(ctx.prisma);
      const { admin, vendor } = makeServices();
      await makeOvernightCamp(admin, seed.activity.id);
      await expect(vendor.createActivitySpecialPrice(seed.vendorUser.id, seed.activity.id, { date: futureDate(25), price: 350, guestTypePrices: { gt_unknown1: 180 } }))
        .rejects.toThrow('A special price names a guest type this listing does not have');
    });
  });

  test('the admin date change reprices with the breakdown: 800 → 1,060 on a festive night, difference 260', async () => {
    const seed = await seedReference(ctx.prisma);
    const { admin, vendor, bookings, reschedule } = makeServices();
    const ids = await makeOvernightCamp(admin, seed.activity.id);
    await vendor.createActivitySpecialPrice(seed.vendorUser.id, seed.activity.id, { date: futureDate(25), price: 350, guestTypePrices: { [ids.kids]: 180 } });
    const { booking } = await book(bookings, seed.customer.id, overnight(seed.activity.id, 10, { adults: 2, kids: 2, under3: 1 }, ids));
    await ctx.prisma.booking.update({ where: { id: booking.id }, data: { status: 'CONFIRMED' } });
    await ctx.prisma.payment.update({ where: { bookingId: booking.id }, data: { status: 'SUCCESS' } });
    const p: any = await reschedule.preview(booking.id, { checkInDate: futureDate(25), checkOutDate: futureDate(26) } as any);
    expect(p.priceBefore).toBe(800);
    expect(p.priceAfter).toBe(1060);
    expect(p.difference).toBe(260);
  });
});

describe('POST /bookings with guest type names that have spaces, brackets, hyphens and Arabic', () => {
  let app: INestApplication;
  let seed: any;
  let currentUser: { id: string; email: string; role: string; fullName: string } = { id: '', email: '', role: 'CUSTOMER', fullName: '' };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [BookingsController],
      providers: [
        { provide: BookingsService, useValue: makeServices().bookings },
        { provide: PrismaService, useValue: { client: ctx.prisma } },
      ],
    })
      .overrideGuard(JwtAuthGuard).useValue({ canActivate: (c: any) => { c.switchToHttp().getRequest().user = currentUser; return true; } })
      .overrideGuard(TermsAcceptedGuard).useValue({ canActivate: () => true })
      .compile();
    app = moduleRef.createNestApplication();
    // Same options as main.ts in production.
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true, disableErrorMessages: true }));
    await app.init();
  }, 30_000);
  afterAll(async () => { await app?.close(); });
  beforeEach(async () => {
    await ctx.reset();
    seed = await seedReference(ctx.prisma);
    currentUser = { id: seed.customer.id, email: seed.customer.email, role: 'CUSTOMER', fullName: 'Customer' };
  });

  test('names like "Kids (3-10)", "Teens - 11 to 14" and Arabic: 201, priced, and the names come back on the booking', async () => {
    const { admin } = makeServices();
    await ctx.prisma.activity.update({
      where: { id: seed.activity.id },
      data: { bookingType: 'DAILY', pricingModel: 'PER_PERSON', pricePerPerson: 250, minGuests: 2, durationValue: null, checkInTime: '14:00', checkOutTime: '09:00', capacity: 60, hasUnits: false, activeDays: [] },
    });
    await admin.updateActivity(seed.activity.id, {
      guestTypes: [
        KIDS,
        { name: 'Teens - 11 to 14', nameAr: 'مراهقون - 11 إلى 14', price: 200 },
        { name: 'رضّع (أقل من سنتين)', nameAr: 'رضّع (أقل من سنتين)', price: 0, countsTowardCapacity: false, paysPerPersonExtras: false },
      ],
    } as any);
    const rows = (await ctx.prisma.activity.findUniqueOrThrow({ where: { id: seed.activity.id } })).guestTypes as Array<{ id: string; name: string }>;
    const id = (name: string) => rows.find((r) => r.name === name)!.id;

    const res = await request(app.getHttpServer()).post('/bookings').send({
      activityId: seed.activity.id, checkInDate: futureDate(10), checkOutDate: futureDate(11), guests: 5,
      bookingPhone: '+97455123456', idempotencyKey: randomUUID(),
      guestBreakdown: { adults: 2, [id('Kids (3-10)')]: 1, [id('Teens - 11 to 14')]: 1, [id('رضّع (أقل من سنتين)')]: 1 },
    });
    expect(res.status).toBe(201);
    const booking = await ctx.prisma.booking.findUniqueOrThrow({ where: { id: res.body.booking.id } });
    expect(Number(booking.totalPrice)).toBe(2 * 250 + 150 + 200);
    expect((booking.guestBreakdown as Array<{ name: string }>).map((l) => l.name)).toEqual([
      'Adults', 'Kids (3-10)', 'Teens - 11 to 14', 'رضّع (أقل من سنتين)',
    ]);
  });

  test('negative or fractional counts are refused by the DTO (400, nothing booked)', async () => {
    for (const bad of [{ adults: 3, gt_abcdef: -1 }, { adults: 1.5, gt_abcdef: 0.5 }]) {
      const res = await request(app.getHttpServer()).post('/bookings').send({
        activityId: seed.activity.id, checkInDate: futureDate(10), slotTime: '10:00', guests: 2,
        bookingPhone: '+97455123456', idempotencyKey: randomUUID(), guestBreakdown: bad,
      });
      expect(res.status).toBe(400);
    }
    expect(await ctx.prisma.booking.count()).toBe(0);
  });
});
