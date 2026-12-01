/**
 * Integration — add-on names through the real HTTP path (real Postgres).
 *
 * POST /bookings goes through the production ValidationPipe settings
 * (whitelist, forbidNonWhitelisted, transform, disableErrorMessages) and the
 * real BookingsService, exactly as the booking page's "Save & Continue" does.
 *
 * Pins the bug a customer hit on the overnight camp: selectedExtrasQty keyed
 * by an add-on NAME such as "Vip cabin" was rejected by the DTO before the
 * service ran, as a bare 400 "Bad Request". Names with a space, Arabic
 * letters, a hyphen or more than 30 characters must all book; an add-on the
 * listing does not offer is still refused by the service (400 with its
 * message); the prototype keys are refused by the DTO.
 */
import { Test } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import * as request from 'supertest';
import { getTestContext, seedReference } from './_setup';
import { BookingsController } from '../../src/bookings/bookings.controller';
import { BookingsService } from '../../src/bookings/bookings.service';
import { LoyaltyService } from '../../src/common/services/loyalty.service';
import { PrismaService } from '../../src/prisma/prisma.service';
import { JwtAuthGuard } from '../../src/auth/guards/jwt-auth.guard';
import { TermsAcceptedGuard } from '../../src/auth/guards/terms-accepted.guard';

const ctx = getTestContext();

const EXTRAS = [
  { name: 'Vip cabin', nameAr: 'كابينة VIP', price: 100, perPerson: true, wholeGroup: true },
  { name: 'وجبة غداء', nameAr: 'وجبة غداء', price: 50, perPerson: true },
  { name: 'Photo-shoot', nameAr: 'جلسة تصوير', price: 200 },
  { name: 'Private astronomy session with a telescope guide', nameAr: 'جلسة فلك', price: 150 },
  { name: 'Family tent', nameAr: 'خيمة عائلية', price: 80, perPerson: true, wholeGroup: true },
];

function makeBookings() {
  const prismaSvc = { client: ctx.prisma } as any;
  const loyalty = new LoyaltyService(prismaSvc);
  const notificationService = { send: jest.fn().mockResolvedValue(undefined), notifyAdmins: jest.fn().mockResolvedValue(undefined), sendToMany: jest.fn().mockResolvedValue(undefined) } as any;
  const availabilityCache = { get: jest.fn().mockResolvedValue(null), set: jest.fn().mockResolvedValue(undefined), invalidate: jest.fn().mockResolvedValue(undefined), invalidateActivity: jest.fn().mockResolvedValue(undefined) } as any;
  const redisLock = { acquire: jest.fn().mockResolvedValue('lock-token'), release: jest.fn().mockResolvedValue(undefined) } as any;
  const configService = {
    get: (k: string, fb?: string) => (({ RESERVATION_WINDOW_MINUTES: '15', BOOKING_MAX_ADVANCE_MONTHS: '6', REDIS_LOCK_TTL_MS: '30000' }) as Record<string, string>)[k] ?? fb,
  } as any;
  return new BookingsService(
    prismaSvc, { log: jest.fn().mockResolvedValue(undefined) } as any, notificationService, redisLock,
    configService, loyalty, availabilityCache,
    { sendBookingOtp: jest.fn().mockResolvedValue(undefined) } as any,
    { tryConsume: jest.fn().mockResolvedValue(true) } as any,
    { log: jest.fn() } as any,
  );
}

/** The camp as the owner runs it: DAILY per person, QAR 250, minimum 2, capacity 40, no units. */
async function makeCamp(activityId: string) {
  await ctx.prisma.activity.update({
    where: { id: activityId },
    data: {
      bookingType: 'DAILY', pricingModel: 'PER_PERSON', pricePerPerson: 250, minGuests: 2,
      durationValue: null, checkInTime: '14:00', checkOutTime: '09:00',
      capacity: 40, hasUnits: false, unitCount: 0, unitCapacity: 1, activeDays: [],
      extraServices: EXTRAS as any,
    },
  });
}

function futureDate(days: number): string {
  const d = new Date(); d.setUTCDate(d.getUTCDate() + days); return d.toISOString().slice(0, 10);
}

let app: INestApplication;
let currentUser: { id: string; email: string; role: string; fullName: string } = { id: '', email: '', role: 'CUSTOMER', fullName: '' };
let seed: Awaited<ReturnType<typeof seedReference>>;
let caseNo = 0;

beforeAll(async () => {
  await ctx.start();
  const moduleRef = await Test.createTestingModule({
    controllers: [BookingsController],
    providers: [
      { provide: BookingsService, useValue: makeBookings() },
      { provide: PrismaService, useValue: { client: ctx.prisma } },
    ],
  })
    .overrideGuard(JwtAuthGuard).useValue({ canActivate: (c: any) => { c.switchToHttp().getRequest().user = currentUser; return true; } })
    .overrideGuard(TermsAcceptedGuard).useValue({ canActivate: () => true })
    .compile();
  app = moduleRef.createNestApplication();
  // Same options as main.ts in production, so a DTO failure is a bare 400.
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true, disableErrorMessages: true }));
  await app.init();
}, 30_000);
beforeEach(async () => {
  await ctx.reset();
  seed = await seedReference(ctx.prisma);
  await makeCamp(seed.activity.id);
  currentUser = { id: seed.customer.id, email: seed.customer.email, role: 'CUSTOMER', fullName: seed.customer.fullName ?? 'Customer' };
  caseNo += 1;
});
afterAll(async () => { await app?.close(); await ctx.stop(); });

/** POST /bookings the way the page does for the camp: 2 guests, one night. */
function post(body: Record<string, unknown>) {
  const nights = 1; const checkIn = futureDate(10 + caseNo); const d = new Date(`${checkIn}T00:00:00.000Z`); d.setUTCDate(d.getUTCDate() + nights);
  return request(app.getHttpServer()).post('/bookings').send({
    activityId: seed.activity.id, checkInDate: checkIn, checkOutDate: d.toISOString().slice(0, 10), guests: 2,
    bookingPhone: '+97455123456', idempotencyKey: '1f6e8c1e-3b2a-4c4d-9e8f-0a1b2c3d4e5f'.replace(/^1f6e8c1e/, (10000000 + caseNo).toString(16).padStart(8, '0')),
    ...body,
  });
}

async function frozenExtras(bookingId: string) {
  const b = await ctx.prisma.booking.findUniqueOrThrow({ where: { id: bookingId } });
  return { total: Number(b.totalPrice), extras: (b.selectedExtras ?? []) as Array<Record<string, unknown>> };
}

describe('POST /bookings with add-on names the DTO used to reject', () => {
  test('a name with a space ("Vip cabin", whole group): 201 and the add-on is charged for both guests', async () => {
    const res = await post({ selectedExtras: ['Vip cabin'], selectedExtrasQty: { 'Vip cabin': 1 } });
    expect(res.status).toBe(201);
    const { total, extras } = await frozenExtras(res.body.booking.id);
    expect(total).toBe(500 + 200); // 2 × 250 base + VIP 100 × 2 guests (whole group ignores the sent qty)
    expect(extras).toEqual([expect.objectContaining({ name: 'Vip cabin', qty: 2, price: 100, wholeGroup: true })]);
  });

  test('an Arabic name (per person, qty 2): 201 and charged × 2', async () => {
    const res = await post({ selectedExtras: ['وجبة غداء'], selectedExtrasQty: { 'وجبة غداء': 2 } });
    expect(res.status).toBe(201);
    const { total, extras } = await frozenExtras(res.body.booking.id);
    expect(total).toBe(500 + 100);
    expect(extras).toEqual([expect.objectContaining({ name: 'وجبة غداء', qty: 2 })]);
  });

  test('a hyphenated name (per booking): 201 and charged once whatever quantity is sent', async () => {
    const res = await post({ selectedExtras: ['Photo-shoot'], selectedExtrasQty: { 'Photo-shoot': 5 } });
    expect(res.status).toBe(201);
    const { total, extras } = await frozenExtras(res.body.booking.id);
    expect(total).toBe(500 + 200);
    expect(extras).toEqual([expect.objectContaining({ name: 'Photo-shoot', qty: 1 })]);
  });

  test('a name longer than 30 characters: 201', async () => {
    const name = 'Private astronomy session with a telescope guide';
    expect(name.length).toBeGreaterThan(30);
    const res = await post({ selectedExtras: [name], selectedExtrasQty: { [name]: 1 } });
    expect(res.status).toBe(201);
    expect((await frozenExtras(res.body.booking.id)).total).toBe(500 + 150);
  });

  test('a whole-group add-on with a space ("Family tent"): the quantity follows the guests, not the browser', async () => {
    const res = await post({ guests: 3, selectedExtras: ['Family tent'], selectedExtrasQty: { 'Family tent': 1 } });
    expect(res.status).toBe(201);
    const { total, extras } = await frozenExtras(res.body.booking.id);
    expect(total).toBe(750 + 240); // 3 × 250 + 80 × 3
    expect(extras).toEqual([expect.objectContaining({ name: 'Family tent', qty: 3, wholeGroup: true })]);
  });

  test('an add-on the listing does not offer is still refused by the service, with its message', async () => {
    const res = await post({ selectedExtras: ['Helicopter'], selectedExtrasQty: { Helicopter: 1 } });
    expect(res.status).toBe(400);
    expect(res.body.message).toBe('One or more selected extras are not available for this activity');
    expect(await ctx.prisma.booking.count()).toBe(0);
  });

  test.each(['__proto__', 'constructor', 'prototype'])('the key "%s" sent in selectedExtrasQty is stripped by the ValidationPipe before validation; only the real add-on is booked', async (key) => {
    const res = await post({ selectedExtras: ['Vip cabin'], selectedExtrasQty: JSON.parse(`{"Vip cabin": 1, "${key}": 1}`) });
    expect(res.status).toBe(201);
    const { total, extras } = await frozenExtras(res.body.booking.id);
    expect(total).toBe(500 + 200);
    expect(extras.map((e) => e.name)).toEqual(['Vip cabin']);
    expect(JSON.stringify(extras)).not.toContain(key);
  });

  test('no add-ons at all still books (the common case)', async () => {
    const res = await post({});
    expect(res.status).toBe(201);
    expect((await frozenExtras(res.body.booking.id)).total).toBe(500);
  });
});
