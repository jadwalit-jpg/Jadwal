/**
 * Hotels, setup side — /admin/hotels, /admin/areas, /vendor/hotels and
 * /vendor/hotel-areas as a black box, written from the build contract.
 *
 * Real Postgres and the real HotelsModule, called over HTTP with what main.ts
 * puts in front of a controller: the cookie parser, SanitizePipe, the
 * ValidationPipe (whitelist + forbidNonWhitelisted), the error filters, the
 * JWT cookie guard and the roles guard. Nobody is "logged in" by a stand-in:
 * a request carries a signed login cookie, or none.
 *
 * What is pinned here:
 *   1. an admin adds a hotel to an approved vendor's account
 *   2. the headline: 3 room types x 2 rates, edited, and the hotel row follows
 *   3. stars and commission are the admin's; a vendor never sees a commission
 *   4. ownership and roles on every route
 *   5. approval of room types and of the hotel
 *   6. which edits after approval tell the admins
 *   7. prices on chosen dates
 *   8. closed nights
 *   9. areas of a city
 *  10. the Stays switch in the platform settings
 *  11. validation edges
 *  12. changes that arrive at the same moment
 */
import { ConsoleLogger, Global, INestApplication, Module, ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { PassportModule } from '@nestjs/passport';
import { Test } from '@nestjs/testing';
import * as cookieParser from 'cookie-parser';
import * as crypto from 'crypto';
import * as request from 'supertest';
import { getTestContext, seedReference } from './_setup';
import { AdminController } from '../../src/admin/admin.controller';
import { AdminService } from '../../src/admin/admin.service';
import { AdminAuditInterceptor } from '../../src/admin/interceptors/audit.interceptor';
import { JwtStrategy } from '../../src/auth/strategies/jwt.strategy';
import { AllExceptionsFilter } from '../../src/common/filters/all-exceptions.filter';
import { PrismaExceptionFilter } from '../../src/common/filters/prisma-exception.filter';
import { SanitizePipe } from '../../src/common/pipes/sanitize.pipe';
import { CleanupService } from '../../src/common/services/cleanup.service';
import { LoyaltyService } from '../../src/common/services/loyalty.service';
import { NotificationService } from '../../src/common/services/notification.service';
import { UploadService } from '../../src/common/services/upload.service';
import { WebPushService } from '../../src/common/services/web-push.service';
import { EmailSuppressionService } from '../../src/email/email-suppression.service';
import { HOTEL_LIMITS, HOTEL_ROW_FIXED, HOTELS_CATEGORY, HOTELS_CATEGORY_ID } from '../../src/hotels/hotel-constants';
import { HotelsModule } from '../../src/hotels/hotels.module';
import { PrismaService } from '../../src/prisma/prisma.service';
import { SessionDenylistService } from '../../src/redis/session-denylist.service';
import { VendorAuditInterceptor } from '../../src/vendor/interceptors/vendor-audit.interceptor';
import { makeSessionDenylistMock } from '../mocks/auth-deps.mock';

const ctx = getTestContext();

type Seed = Awaited<ReturnType<typeof seedReference>>;
type Role = 'ADMIN' | 'VENDOR' | 'CUSTOMER';
type Method = 'get' | 'post' | 'patch' | 'put' | 'delete';
/** A logged-in user: the id and the login cookie their browser would send. */
type Actor = { id: string; cookie: string };
type Json = Record<string, any>;

// ─── Login cookies ─────────────────────────────────────────────────────────
// CI sets JWT_SECRET. Without it a random key does the same job: the cookies
// are signed and checked inside this file only.
const SIGNING_KEY = process.env.JWT_SECRET || crypto.randomBytes(32).toString('hex');
const jwt = new JwtService({ secret: SIGNING_KEY });

function loginCookie(user: { id: string; email: string; role: Role }, expiresIn = 900): string {
  return `Authentication=${jwt.sign({ sub: user.id, email: user.email, role: user.role }, { expiresIn })}`;
}

// ─── Audit log ─────────────────────────────────────────────────────────────
// The real audit interceptors write their row after the response is sent.
// Each write is remembered here, so a test can wait for its rows and no late
// write lands in the next test's freshly emptied tables.
const auditWrites: Promise<unknown>[] = [];
function remembered<T extends object>(interceptor: T): T {
  const target = interceptor as unknown as { logAction: (...args: unknown[]) => Promise<void> };
  const write = target.logAction.bind(interceptor);
  target.logAction = (...args: unknown[]) => {
    const done = write(...args);
    auditWrites.push(done.catch(() => undefined));
    return done;
  };
  return interceptor;
}
const auditWritten = () => Promise.all(auditWrites.splice(0));

// ─── The app under test ────────────────────────────────────────────────────
/** What AppModule gives every module: the JWT strategy and in-app notifications. */
@Global()
@Module({
  providers: [
    JwtStrategy,
    NotificationService,
    // A browser push would leave the process. The in-app rows are what the tests read.
    { provide: WebPushService, useValue: { sendToUser: async () => undefined } },
    { provide: ConfigService, useValue: { get: (key: string) => (key === 'JWT_SECRET' ? SIGNING_KEY : process.env[key]) } },
    { provide: SessionDenylistService, useValue: makeSessionDenylistMock() },
  ],
  exports: [NotificationService],
})
class AppWideProvidersModule {}

/** AdminController is here for one route only: the platform settings (the Stays switch). */
function makeAdminService(): AdminService {
  const prismaSvc = { client: ctx.prisma } as any;
  const notifications = { send: jest.fn().mockResolvedValue(undefined), notifyAdmins: jest.fn().mockResolvedValue(undefined), sendToMany: jest.fn().mockResolvedValue(undefined) } as any;
  const cache = { get: jest.fn().mockResolvedValue(null), set: jest.fn().mockResolvedValue(undefined), invalidate: jest.fn().mockResolvedValue(undefined), invalidateMany: jest.fn().mockResolvedValue(undefined) } as any;
  return new AdminService(prismaSvc, notifications, new LoyaltyService(prismaSvc), cache, cache, makeSessionDenylistMock() as any);
}

let app: INestApplication;

function send(who: Actor | null, method: Method, url: string, payload?: object): request.Test {
  const req = request(app.getHttpServer())[method](url);
  if (who) req.set('Cookie', who.cookie);
  return payload === undefined ? req : req.send(payload);
}

/** One request as that user, or as nobody (null). */
const as = (who: Actor | null) => ({
  get: (url: string) => send(who, 'get', url),
  post: (url: string, payload: object = {}) => send(who, 'post', url, payload),
  patch: (url: string, payload: object = {}) => send(who, 'patch', url, payload),
  put: (url: string, payload: object = {}) => send(who, 'put', url, payload),
  delete: (url: string) => send(who, 'delete', url),
});

/** The body of an answer that must have this status. A failure shows what the API said. */
function ok(res: request.Response, status = 200): any {
  if (res.status !== status) {
    const sent = (res as unknown as { request: { method: string; url: string } }).request;
    throw new Error(`${sent.method} ${new URL(sent.url).pathname}: expected ${status}, got ${res.status} ${JSON.stringify(res.body)}`);
  }
  return res.body;
}

/** A refused request: the status, and the HOTEL.<CODE> the web shows its own text for. */
function expectHotelError(res: request.Response, status: number, code: string, params?: Json) {
  expect({ status: res.status, errorCode: res.body.errorCode }).toEqual({ status, errorCode: `HOTEL.${code}` });
  if (params) expect(res.body.params).toMatchObject(params);
}

/** A body the ValidationPipe refused: 400 with the list of what is wrong, and no hotel code. */
function expectInvalid(res: request.Response, about?: RegExp) {
  expect({ status: res.status, errorCode: res.body.errorCode, isList: Array.isArray(res.body.message) })
    .toEqual({ status: 400, errorCode: undefined, isList: true });
  if (about) expect(res.body.message.join(' | ')).toMatch(about);
}

// ─── People and places ─────────────────────────────────────────────────────
let seed: Seed;
let admin: Actor;
let secondAdmin: Actor;
let vendorA: Actor;
let customer: Actor;
let serial = 0;

async function addUser(role: Role, fullName: string) {
  serial += 1;
  const user = await ctx.prisma.user.create({
    data: { fullName, email: `user${serial}-${crypto.randomUUID().slice(0, 8)}@test.com`, password: 'x', role, emailVerified: true },
  });
  return { user, actor: { id: user.id, cookie: loginCookie({ id: user.id, email: user.email, role }) } as Actor };
}

async function addVendor(businessNameEn: string, opts: { status?: 'PENDING' | 'ACTIVE' | 'SUSPENDED'; countryId?: string; deletedAt?: Date } = {}) {
  const { user, actor } = await addUser('VENDOR', `${businessNameEn} Owner`);
  const slug = businessNameEn.toLowerCase().replace(/\s+/g, '-');
  const vendor = await ctx.prisma.vendor.create({
    data: {
      userId: user.id, businessNameEn, businessNameAr: 'شركة أخرى', businessId: `BIZ-${serial}-${crypto.randomUUID().slice(0, 6)}`, slug,
      countryId: opts.countryId ?? seed.country.id, status: opts.status ?? 'ACTIVE', deletedAt: opts.deletedAt ?? null,
    },
  });
  return { user, vendor, actor };
}

const addCity = (nameEn: string, countryId: string = seed.country.id, coords: { lat?: number; lng?: number } = { lat: 25.17, lng: 51.6 }) =>
  ctx.prisma.city.create({ data: { countryId, nameEn, nameAr: 'مدينة', ...coords } });

const addCountry = () =>
  ctx.prisma.country.create({
    data: { nameEn: 'Oman', nameAr: 'عُمان', isoCode: 'OM', currencyCode: 'OMR', defaultTimezone: 'Asia/Muscat', serviceFeeFixed: 1, status: 'ACTIVE' },
  });

/** POST /admin/areas as the admin. */
async function addArea(cityId: string, nameEn: string, extra: Json = {}): Promise<Json> {
  return ok(await as(admin).post('/admin/areas', { cityId, nameEn, nameAr: 'منطقة', ...extra }), 201);
}

// ─── Hotels through the API ────────────────────────────────────────────────
const READY_DETAILS = {
  starRating: 4,
  descriptionEn: 'Rooms on the water, ten minutes from the city.',
  descriptionAr: 'غرف على البحر، عشر دقائق من المدينة.',
  locationAddress: 'Porto Arabia, The Pearl, Doha',
  coverImage: '/uploads/hotels/cover.webp',
};

/** POST /admin/hotels as the admin. The hotel goes to vendor A unless told otherwise. */
async function addHotel(overrides: Json = {}): Promise<Json> {
  const res = await as(admin).post('/admin/hotels', {
    vendorId: seed.vendor.id, titleEn: 'Pearl Bay Hotel', titleAr: 'فندق خليج اللؤلؤة', cityId: seed.city.id, ...overrides,
  });
  return ok(res, 201);
}

/** A room type as the forms send it: every field, both rates on sale. */
function roomBody(overrides: Json = {}): Json {
  return {
    nameEn: 'Deluxe King', nameAr: 'ديلوكس كينغ',
    descriptionEn: 'A large room with a sea view.', descriptionAr: 'غرفة واسعة بإطلالة على البحر.',
    photos: ['/uploads/rooms/deluxe-1.webp'], bedType: 'KING', sizeSqm: 42,
    baseAdults: 2, maxAdults: 3, maxKids: 2, maxExtraBeds: 1, totalRooms: 10, minNights: 1,
    rates: { refundable: { pricePerNight: 500, isActive: true }, nonRefundable: { pricePerNight: 450, isActive: true } },
    ...overrides,
  };
}

const rates = (refundable: number, nonRefundable: number) => ({
  refundable: { pricePerNight: refundable, isActive: true },
  nonRefundable: { pricePerNight: nonRefundable, isActive: true },
});

/** A room type added by the vendor: waiting for an admin. */
async function addRoom(hotelId: string, overrides: Json = {}, who: Actor = vendorA): Promise<Json> {
  const base = who === admin ? '/admin/hotels' : '/vendor/hotels';
  return ok(await as(who).post(`${base}/${hotelId}/room-types`, roomBody(overrides)), 201);
}

const setRoomStatus = (hotelId: string, roomId: string, payload: Json) =>
  as(admin).patch(`/admin/hotels/${hotelId}/room-types/${roomId}/status`, payload);

const approveRoom = async (hotelId: string, roomId: string): Promise<Json> => ok(await setRoomStatus(hotelId, roomId, { status: 'ACTIVE' }));

const setHotelStatus = (hotelId: string, payload: Json) => as(admin).patch(`/admin/hotels/${hotelId}/status`, payload);

/** A hotel with one room type waiting for approval. */
async function hotelWithRoom(roomOverrides: Json = {}) {
  const hotel = await addHotel();
  const room = await addRoom(hotel.id, roomOverrides);
  return { hotelId: hotel.id as string, roomId: room.id as string, room };
}

/**
 * A hotel that is live: filled in, one approved room type, status ACTIVE.
 * The notifications sent on the way are removed, so a test counts only what
 * its own step sends.
 */
async function liveHotel(roomOverrides: Json = {}) {
  const { hotelId, roomId } = await hotelWithRoom(roomOverrides);
  ok(await as(admin).patch(`/admin/hotels/${hotelId}`, READY_DETAILS));
  await approveRoom(hotelId, roomId);
  ok(await setHotelStatus(hotelId, { status: 'ACTIVE' }));
  await ctx.prisma.notification.deleteMany();
  return { hotelId, roomId };
}

// ─── Reading the database ──────────────────────────────────────────────────
/** The two columns the server keeps on the hotel's "activities" row. */
async function rowNumbers(hotelId: string) {
  const row = await ctx.prisma.activity.findUniqueOrThrow({ where: { id: hotelId }, select: { pricePerPerson: true, capacity: true } });
  return { pricePerPerson: Number(row.pricePerPerson), capacity: row.capacity };
}

/** Everything stored for a hotel, as plain JSON, to prove a request changed nothing (updatedAt included). */
async function hotelSnapshot(hotelId: string) {
  const row = await ctx.prisma.activity.findUniqueOrThrow({
    where: { id: hotelId },
    include: {
      hotelDetails: true,
      hotelRoomTypes: { orderBy: { createdAt: 'asc' }, include: { rates: { orderBy: { kind: 'asc' } }, datePrices: { orderBy: { date: 'asc' } }, blocks: { orderBy: { createdAt: 'asc' } } } },
    },
  });
  return JSON.parse(JSON.stringify(row));
}

const notificationsOf = (userId: string) => ctx.prisma.notification.findMany({ where: { userId }, orderBy: { createdAt: 'asc' } });
const adminNotifications = () => notificationsOf(admin.id);
const vendorNotifications = () => notificationsOf(seed.vendorUser.id);

/** Today in Qatar (UTC+3, no summer time), plus some days, as YYYY-MM-DD. */
function qatarDay(plusDays = 0): string {
  return new Date(Date.now() + 3 * 60 * 60 * 1000 + plusDays * 86_400_000).toISOString().slice(0, 10);
}

const dbDate = (ymd: string) => new Date(`${ymd}T00:00:00.000Z`);

/** JSON writes this number as 1e-7. It has more than two decimals, so a price or a percentage refuses it. */
const TINY = 1e-7;

/** Every key at any depth of a JSON answer. */
function allKeys(value: unknown, into = new Set<string>()): Set<string> {
  if (Array.isArray(value)) value.forEach((item) => allKeys(item, into));
  else if (value && typeof value === 'object') {
    for (const [key, inner] of Object.entries(value)) { into.add(key); allKeys(inner, into); }
  }
  return into;
}

// ─── Every route, for the ownership and role tests ─────────────────────────
type Call = { name: string; method: Method; url: string; payload?: object };

function call(who: Actor | null, c: Call): request.Test {
  return send(who, c.method, c.url, c.payload ?? (c.method === 'get' || c.method === 'delete' ? undefined : {}));
}

/** The routes under /vendor/hotels/:id or /admin/hotels/:id, each with a body that would be accepted. */
function hotelCalls(base: '/vendor/hotels' | '/admin/hotels', ids: { hotelId: string; roomId: string; blockId: string }): Call[] {
  const hotel = `${base}/${ids.hotelId}`;
  const room = `${hotel}/room-types/${ids.roomId}`;
  return [
    { name: `GET ${base}/:id`, method: 'get', url: hotel },
    { name: `PATCH ${base}/:id`, method: 'patch', url: hotel, payload: { titleEn: 'Taken Over Hotel' } },
    { name: `POST ${base}/:id/room-types`, method: 'post', url: `${hotel}/room-types`, payload: roomBody({ nameEn: 'Uninvited Room' }) },
    { name: `PUT ${base}/:id/room-types/order`, method: 'put', url: `${hotel}/room-types/order`, payload: { ids: [ids.roomId] } },
    { name: `PATCH ${base}/:id/room-types/:roomTypeId`, method: 'patch', url: room, payload: { totalRooms: 1, rates: rates(1, 1) } },
    { name: `PATCH ${base}/:id/room-types/:roomTypeId/status`, method: 'patch', url: `${room}/status`, payload: { status: 'INACTIVE' } },
    { name: `GET ${base}/:id/room-types/:roomTypeId/date-prices`, method: 'get', url: `${room}/date-prices?from=${qatarDay(0)}&to=${qatarDay(60)}` },
    { name: `PUT ${base}/:id/room-types/:roomTypeId/date-prices`, method: 'put', url: `${room}/date-prices`, payload: { dates: [qatarDay(10)], refundablePrice: 1 } },
    { name: `GET ${base}/:id/room-types/:roomTypeId/blocks`, method: 'get', url: `${room}/blocks` },
    { name: `POST ${base}/:id/room-types/:roomTypeId/blocks`, method: 'post', url: `${room}/blocks`, payload: { startDate: qatarDay(20), endDate: qatarDay(21) } },
    { name: `DELETE ${base}/:id/room-types/:roomTypeId/blocks/:blockId`, method: 'delete', url: `${room}/blocks/${ids.blockId}` },
    { name: `DELETE ${base}/:id/room-types/:roomTypeId`, method: 'delete', url: room },
  ];
}

/** The routes only an admin has. */
function adminOnlyCalls(ids: { hotelId: string; areaId: string }): Call[] {
  return [
    { name: 'GET /admin/hotels', method: 'get', url: '/admin/hotels' },
    { name: 'POST /admin/hotels', method: 'post', url: '/admin/hotels', payload: { vendorId: seed.vendor.id, titleEn: 'Uninvited Hotel', titleAr: 'فندق', cityId: seed.city.id } },
    { name: 'PATCH /admin/hotels/:id/commission', method: 'patch', url: `/admin/hotels/${ids.hotelId}/commission`, payload: { commissionPct: 1 } },
    { name: 'PATCH /admin/hotels/:id/status', method: 'patch', url: `/admin/hotels/${ids.hotelId}/status`, payload: { status: 'INACTIVE' } },
    { name: 'GET /admin/areas', method: 'get', url: '/admin/areas' },
    { name: 'POST /admin/areas', method: 'post', url: '/admin/areas', payload: { cityId: seed.city.id, nameEn: 'Uninvited Area', nameAr: 'منطقة' } },
    { name: 'PATCH /admin/areas/:id', method: 'patch', url: `/admin/areas/${ids.areaId}`, payload: { nameEn: 'Renamed Area' } },
    { name: 'DELETE /admin/areas/:id', method: 'delete', url: `/admin/areas/${ids.areaId}` },
  ];
}

const VENDOR_LISTS: Call[] = [
  { name: 'GET /vendor/hotels', method: 'get', url: '/vendor/hotels' },
  { name: 'GET /vendor/hotel-areas', method: 'get', url: '/vendor/hotel-areas' },
];

/** Vendor A's hotel with a room type, a date price, a block and an area: something on every route. */
async function hotelWithEverything() {
  const area = await addArea(seed.city.id, 'The Pearl');
  const hotel = await addHotel({ areaId: area.id });
  const room = await addRoom(hotel.id);
  const roomUrl = `/vendor/hotels/${hotel.id}/room-types/${room.id}`;
  ok(await as(vendorA).put(`${roomUrl}/date-prices`, { dates: [qatarDay(5)], refundablePrice: 700 }));
  const block = ok(await as(vendorA).post(`${roomUrl}/blocks`, { startDate: qatarDay(8), endDate: qatarDay(9), rooms: 2 }), 201);
  return { hotelId: hotel.id as string, roomId: room.id as string, blockId: block.id as string, areaId: area.id as string };
}

/** Each call must be refused with this status, and the hotel must be exactly as it was. */
async function expectAllRefused(who: Actor | null, calls: Call[], status: number, hotelId: string) {
  const before = await hotelSnapshot(hotelId);
  const counts = async () => ({ hotels: await ctx.prisma.activity.count({ where: { listingType: 'HOTEL' } }), areas: await ctx.prisma.area.count() });
  const countsBefore = await counts();
  for (const c of calls) {
    const res = await call(who, c);
    expect({ route: c.name, status: res.status }).toEqual({ route: c.name, status });
  }
  expect(await hotelSnapshot(hotelId)).toEqual(before);
  expect(await counts()).toEqual(countsBefore);
}

beforeAll(async () => {
  await ctx.start();
  const prismaSvc = { client: ctx.prisma } as unknown as PrismaService;
  const moduleRef = await Test.createTestingModule({
    imports: [PassportModule, AppWideProvidersModule, HotelsModule],
    controllers: [AdminController],
    providers: [
      { provide: AdminService, useValue: makeAdminService() },
      { provide: UploadService, useValue: {} },
      { provide: CleanupService, useValue: {} },
      { provide: EmailSuppressionService, useValue: {} },
    ],
  })
    .overrideProvider(PrismaService).useValue(prismaSvc)
    .overrideInterceptor(AdminAuditInterceptor).useValue(remembered(new AdminAuditInterceptor(prismaSvc)))
    .overrideInterceptor(VendorAuditInterceptor).useValue(remembered(new VendorAuditInterceptor(prismaSvc)))
    .compile();
  app = moduleRef.createNestApplication();
  // The same cookie parser, filters and pipes as main.ts, so statuses and bodies are the real ones.
  app.use(cookieParser());
  app.useGlobalFilters(new AllExceptionsFilter(), new PrismaExceptionFilter());
  app.useGlobalPipes(new SanitizePipe());
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
  await app.init();
}, 30_000);

beforeEach(async () => {
  await ctx.reset();
  seed = await seedReference(ctx.prisma);
  admin = (await addUser('ADMIN', 'Admin One')).actor;
  secondAdmin = (await addUser('ADMIN', 'Admin Two')).actor;
  vendorA = { id: seed.vendorUser.id, cookie: loginCookie({ id: seed.vendorUser.id, email: seed.vendorUser.email, role: 'VENDOR' }) };
  customer = { id: seed.customer.id, cookie: loginCookie({ id: seed.customer.id, email: seed.customer.email, role: 'CUSTOMER' }) };
});

afterEach(async () => { await auditWritten(); });

afterAll(async () => { await app?.close(); await ctx.stop(); });

// ═══════════════════════════════════════════════════════════════════════════
// 1. An admin adds a hotel
// ═══════════════════════════════════════════════════════════════════════════

describe('1. an admin adds a hotel', () => {
  test('for an ACTIVE vendor: the activities row, hotel_details, the answer and the note to the vendor', async () => {
    const created = await addHotel();

    expect(created).toMatchObject({
      slug: 'pearl-bay-hotel', status: 'PENDING',
      titleEn: 'Pearl Bay Hotel', titleAr: 'فندق خليج اللؤلؤة', descriptionEn: '', descriptionAr: '',
      cityId: seed.city.id, city: { id: seed.city.id, nameEn: 'Doha', nameAr: 'الدوحة' },
      // The country of the city, and the money its prices are in.
      countryId: seed.country.id, currency: 'QAR',
      // The map pin starts on the city.
      locationAddress: '', locationLat: 25.28, locationLng: 51.53,
      coverImage: null, gallery: [], checkInTime: '15:00', checkOutTime: '12:00',
      hotel: {
        starRating: null, amenities: [], kidsFreeUnderAge: 0, freeKidsDontCount: false,
        extraBedPrice: null, breakfastPrice: null, freeCancelHours: 24, areaId: null, area: null, commissionPct: null,
      },
      roomTypes: [],
      goLive: { canGoLive: false, missing: ['STARS', 'DESCRIPTION', 'ADDRESS', 'PHOTO', 'ROOM_TYPE'] },
      vendor: { id: seed.vendor.id, businessNameEn: 'Test Biz', businessNameAr: 'تست', slug: 'test-biz' },
    });
    expect(Date.parse(created.createdAt)).not.toBeNaN();
    expect(Date.parse(created.updatedAt)).not.toBeNaN();

    const row = await ctx.prisma.activity.findUniqueOrThrow({ where: { id: created.id }, include: { hotelDetails: true } });
    expect(row).toMatchObject({
      ...HOTEL_ROW_FIXED,
      listingType: 'HOTEL',
      vendorId: seed.vendor.id, countryId: seed.country.id, cityId: seed.city.id,
      categoryId: HOTELS_CATEGORY_ID, subCategoryId: null,
      titleEn: 'Pearl Bay Hotel', titleAr: 'فندق خليج اللؤلؤة', slug: 'pearl-bay-hotel',
      descriptionEn: '', descriptionAr: '', locationAddress: '', locationLat: 25.28, locationLng: 51.53,
      coverImage: null, gallery: [], checkInTime: '15:00', checkOutTime: '12:00',
      status: 'PENDING', extraServices: null, guestTypes: null, deletedAt: null,
      // No room types yet: nothing on sale, and capacity is never 0 or null.
      capacity: 1,
    });
    expect(Number(row.pricePerPerson)).toBe(0);
    expect(row.hotelDetails).toMatchObject({
      activityId: created.id, starRating: null, amenities: [], kidsFreeUnderAge: 0, freeKidsDontCount: false,
      extraBedPrice: null, breakfastPrice: null, freeCancelHours: 24, commissionPct: null, areaId: null,
    });

    const notes = await vendorNotifications();
    expect(notes).toHaveLength(1);
    expect(notes[0]).toMatchObject({ type: 'SYSTEM', link: `/vendor/test-biz/hotels/${created.id}` });
    expect(notes[0].message).toContain('Pearl Bay Hotel');
    // Admins are not told about what an admin did.
    expect(await adminNotifications()).toHaveLength(0);
  });

  test('the Hotels category is made with the first hotel and used again by the second', async () => {
    expect(await ctx.prisma.category.findUnique({ where: { id: HOTELS_CATEGORY_ID } })).toBeNull();

    const first = await addHotel();
    const category = await ctx.prisma.category.findUniqueOrThrow({ where: { id: HOTELS_CATEGORY_ID } });
    expect(category).toMatchObject({ ...HOTELS_CATEGORY, parentId: null });

    const second = await addHotel();
    expect(await ctx.prisma.category.count()).toBe(2); // the seed's category and the Hotels one
    expect(await ctx.prisma.category.findUniqueOrThrow({ where: { id: HOTELS_CATEGORY_ID } })).toEqual(category);
    const rows = await ctx.prisma.activity.findMany({ where: { id: { in: [first.id, second.id] } }, select: { categoryId: true } });
    expect(rows.map((r) => r.categoryId)).toEqual([HOTELS_CATEGORY_ID, HOTELS_CATEGORY_ID]);

    // Same name, two hotels: each gets its own slug.
    expect(first.slug).toBe('pearl-bay-hotel');
    expect(second.slug).not.toBe(first.slug);
    expect(second.slug).toMatch(/^pearl-bay-hotel-/);
  });

  test('the first hotel is refused while another category has the name or the slug of the Hotels category (HOTEL.CATEGORY_NAME_TAKEN)', async () => {
    const clashes = [
      { nameEn: HOTELS_CATEGORY.nameEn, nameAr: 'فئة أخرى', slug: 'another-category' },
      { nameEn: 'Another Category', nameAr: HOTELS_CATEGORY.nameAr, slug: 'another-category' },
      { nameEn: 'Another Category', nameAr: 'فئة أخرى', slug: HOTELS_CATEGORY.slug },
    ];
    for (const data of clashes) {
      const clash = await ctx.prisma.category.create({ data });
      const res = await as(admin).post('/admin/hotels', { vendorId: seed.vendor.id, titleEn: 'Pearl Bay Hotel', titleAr: 'فندق خليج اللؤلؤة', cityId: seed.city.id });
      expectHotelError(res, 409, 'CATEGORY_NAME_TAKEN');
      // The admin is told what to do, not "a record already exists".
      expect(res.body.message).toBe('Another category already uses the name or the slug of the Hotels category ("Hotels (Stays)"). Rename that category first.');
      await ctx.prisma.category.delete({ where: { id: clash.id } });
    }
    // Nothing was made by the refused requests, and nobody was told.
    expect(await ctx.prisma.activity.count({ where: { listingType: 'HOTEL' } })).toBe(0);
    expect(await ctx.prisma.hotelDetails.count()).toBe(0);
    expect(await ctx.prisma.category.findUnique({ where: { id: HOTELS_CATEGORY_ID } })).toBeNull();
    expect(await vendorNotifications()).toHaveLength(0);

    // With the name free the hotel is added. A category with another name never stood in the way.
    await ctx.prisma.category.create({ data: { nameEn: 'Hotels', nameAr: 'فنادق', slug: 'hotels' } });
    expect((await addHotel()).slug).toBe('pearl-bay-hotel');
    expect(await ctx.prisma.category.findUniqueOrThrow({ where: { id: HOTELS_CATEGORY_ID } })).toMatchObject(HOTELS_CATEGORY);
    expect((await addHotel()).slug).toMatch(/^pearl-bay-hotel-/);
  });

  test('the slug comes from the English name: lower case, dashes, at most 60 characters, never a word the site uses', async () => {
    // What the API accepts as an activity slug (common/validators/slug-pattern.ts).
    const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
    const slugOf = async (titleEn: string) => (await addHotel({ titleEn })).slug as string;

    expect(await slugOf('St. Regis (Doha) & Spa: The One+')).toBe('st-regis-doha-spa-the-one');

    // A letter with an accent keeps its letter: "ö" is "o", not a hole in the word.
    expect(await slugOf('Mövenpick Hotel Doha')).toBe('movenpick-hotel-doha');
    expect(await slugOf('Le Méridien')).toBe('le-meridien');

    // "explore", "about" and "forgot-password" are pages of the site.
    for (const [titleEn, reserved] of [['Explore', 'explore'], ['About', 'about'], ['Forgot Password', 'forgot-password']]) {
      const slug = await slugOf(titleEn);
      expect(slug).not.toBe(reserved);
      expect(slug).toMatch(SLUG);
      expect(slug.startsWith(`${reserved}-`)).toBe(true);
    }

    // A name with no Latin letter still gets a slug, and the next one another.
    const arabicOnly = [await slugOf('فندق الريان'), await slugOf('فندق الوكرة')];
    expect(arabicOnly[0]).toMatch(SLUG);
    expect(arabicOnly[1]).toMatch(SLUG);
    expect(arabicOnly[1]).not.toBe(arabicOnly[0]);

    // A long name is cut, and the cut never leaves a dash at the end.
    const long = await slugOf('Grand '.repeat(33).trim());
    expect(long).toMatch(SLUG);
    expect(long.length).toBeLessThanOrEqual(60);

    const stored = await ctx.prisma.activity.findMany({ where: { listingType: 'HOTEL' }, select: { slug: true } });
    expect(stored).toHaveLength(9);
    for (const row of stored) expect(row.slug).toMatch(SLUG);
  });

  test('the same name sent several times at the same moment: no 500, no shared slug, one Hotels category', async () => {
    const body = { vendorId: seed.vendor.id, titleEn: 'Pearl Bay Hotel', titleAr: 'فندق خليج اللؤلؤة', cityId: seed.city.id };
    // The app writes an error line for every request that loses the race. They are expected here.
    app.useLogger(false);
    const answers = await Promise.all(Array.from({ length: 5 }, () => as(admin).post('/admin/hotels', body)))
      .finally(() => app.useLogger(new ConsoleLogger()));

    // A request that lost the race for the slug may be asked to try again (409). Nothing else.
    const statuses = answers.map((res) => res.status);
    expect(statuses.filter((status) => status !== 201 && status !== 409)).toEqual([]);
    const added = answers.filter((res) => res.status === 201).map((res) => res.body as Json);
    expect(added.length).toBeGreaterThanOrEqual(1);

    const rows = await ctx.prisma.activity.findMany({ where: { listingType: 'HOTEL' }, select: { id: true, slug: true, hotelDetails: { select: { activityId: true } } } });
    expect(rows.map((row) => row.id).sort()).toEqual(added.map((hotel) => hotel.id).sort());
    expect(new Set(rows.map((row) => row.slug)).size).toBe(rows.length);
    // No hotel is left half made, and the vendor hears once per hotel.
    expect(rows.every((row) => row.hotelDetails !== null)).toBe(true);
    expect(await ctx.prisma.category.count({ where: { id: HOTELS_CATEGORY_ID } })).toBe(1);
    expect(await vendorNotifications()).toHaveLength(rows.length);

    // After the rush the same name still works.
    expect((await addHotel()).slug).toMatch(/^pearl-bay-hotel-/);
  });

  test('stars, commission and area may be given at once; a city with no coordinates gets the default map pin', async () => {
    const plain = await addCity('Al Khor', seed.country.id, {});
    const area = await addArea(plain.id, 'Al Khor Corniche');
    const created = await addHotel({ cityId: plain.id, areaId: area.id, starRating: 5, commissionPct: 12.5 });

    expect(created).toMatchObject({ cityId: plain.id, locationLat: 25.2854, locationLng: 51.531 });
    expect(created.hotel).toMatchObject({
      starRating: 5, commissionPct: '12.50', areaId: area.id, area: { id: area.id, nameEn: 'Al Khor Corniche', nameAr: 'منطقة' },
    });
  });

  test('refused for a vendor that does not exist, is not approved yet, is suspended or was deleted', async () => {
    const pending = await addVendor('Pending Biz', { status: 'PENDING' });
    const suspended = await addVendor('Suspended Biz', { status: 'SUSPENDED' });
    const deleted = await addVendor('Deleted Biz', { deletedAt: new Date() });

    for (const vendorId of [crypto.randomUUID(), pending.vendor.id, suspended.vendor.id, deleted.vendor.id]) {
      const res = await as(admin).post('/admin/hotels', { vendorId, titleEn: 'Pearl Bay Hotel', titleAr: 'فندق', cityId: seed.city.id });
      expectHotelError(res, 400, 'VENDOR_NOT_ACTIVE');
    }
    expect(await ctx.prisma.activity.count({ where: { listingType: 'HOTEL' } })).toBe(0);
    expect(await ctx.prisma.hotelDetails.count()).toBe(0);
  });

  test('refused for a city of another country, and for a city that does not exist', async () => {
    const oman = await addCountry();
    const muscat = await addCity('Muscat', oman.id);

    for (const cityId of [muscat.id, crypto.randomUUID()]) {
      expectHotelError(await as(admin).post('/admin/hotels', { vendorId: seed.vendor.id, titleEn: 'Pearl Bay Hotel', titleAr: 'فندق', cityId }), 400, 'CITY_NOT_IN_COUNTRY');
    }
    expect(await ctx.prisma.activity.count({ where: { listingType: 'HOTEL' } })).toBe(0);
  });

  test('refused for an area of another city, and for an area that does not exist', async () => {
    const wakra = await addCity('Al Wakrah');
    const wakraArea = await addArea(wakra.id, 'Wakrah Souq');

    for (const areaId of [wakraArea.id, crypto.randomUUID()]) {
      const res = await as(admin).post('/admin/hotels', { vendorId: seed.vendor.id, titleEn: 'Pearl Bay Hotel', titleAr: 'فندق', cityId: seed.city.id, areaId });
      expectHotelError(res, 400, 'AREA_NOT_IN_CITY');
    }
    expect(await ctx.prisma.activity.count({ where: { listingType: 'HOTEL' } })).toBe(0);
  });

  test('the body is checked: names are needed, ids are ids, stars 1 to 5, commission 0 to 100', async () => {
    const good = { vendorId: seed.vendor.id, titleEn: 'Pearl Bay Hotel', titleAr: 'فندق', cityId: seed.city.id };
    const bad: Json[] = [
      { ...good, titleEn: '' }, { ...good, titleAr: undefined }, { ...good, titleEn: 'x'.repeat(201) }, { ...good, titleEn: 'Pearl <b>Bay</b> = Hotel' },
      { ...good, vendorId: 'not-an-id' }, { ...good, cityId: 'not-an-id' }, { ...good, areaId: 'not-an-id' },
      { ...good, starRating: 0 }, { ...good, starRating: 6 }, { ...good, starRating: 3.5 },
      { ...good, commissionPct: -1 }, { ...good, commissionPct: 100.01 }, { ...good, commissionPct: 10.123 }, { ...good, commissionPct: TINY },
      { ...good, status: 'ACTIVE' }, { ...good, slug: 'my-own-slug' }, { ...good, pricePerPerson: 5 }, { ...good, capacity: 50 },
    ];
    for (const payload of bad) {
      const res = await as(admin).post('/admin/hotels', payload);
      expect({ payload, status: res.status }).toEqual({ payload, status: 400 });
    }
    expect(await ctx.prisma.activity.count({ where: { listingType: 'HOTEL' } })).toBe(0);
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// 2. The headline
// ═══════════════════════════════════════════════════════════════════════════

describe('2. a hotel with 3 room types x 2 rates', () => {
  test('is filled in by the vendor and edited: every field reads back, and the price and capacity on the hotel row follow', async () => {
    const pearl = await addArea(seed.city.id, 'The Pearl');
    const hotel = await addHotel();
    const hotelUrl = `/vendor/hotels/${hotel.id}`;

    // ── The hotel's own fields ──
    const details = {
      titleEn: 'Pearl Bay Resort & Spa', titleAr: 'منتجع خليج اللؤلؤة',
      descriptionEn: 'Rooms on the water, ten minutes from the city.', descriptionAr: 'غرف على البحر، عشر دقائق من المدينة.',
      areaId: pearl.id, locationAddress: 'Porto Arabia, The Pearl, Doha', locationLat: 25.3712, locationLng: 51.5512,
      coverImage: '/uploads/hotels/cover.webp', gallery: ['/uploads/hotels/lobby.webp', 'https://cdn.example.com/hotels/pool.webp'],
      checkInTime: '14:00', checkOutTime: '11:30', amenities: ['WIFI', 'POOL', 'SPA'],
      kidsFreeUnderAge: 6, freeKidsDontCount: false, extraBedPrice: 120.5, breakfastPrice: 75, freeCancelHours: 48,
    };
    const expectedHotel = {
      id: hotel.id, slug: hotel.slug, status: 'PENDING',
      titleEn: details.titleEn, titleAr: details.titleAr, descriptionEn: details.descriptionEn, descriptionAr: details.descriptionAr,
      cityId: seed.city.id, city: { id: seed.city.id, nameEn: 'Doha', nameAr: 'الدوحة' },
      locationAddress: details.locationAddress, locationLat: 25.3712, locationLng: 51.5512,
      coverImage: details.coverImage, gallery: details.gallery, checkInTime: '14:00', checkOutTime: '11:30',
      hotel: {
        starRating: null, amenities: ['WIFI', 'POOL', 'SPA'], kidsFreeUnderAge: 6, freeKidsDontCount: false,
        extraBedPrice: '120.50', breakfastPrice: '75.00', freeCancelHours: 48,
        areaId: pearl.id, area: { id: pearl.id, nameEn: 'The Pearl', nameAr: 'منطقة' },
      },
    };
    expect(ok(await as(vendorA).patch(hotelUrl, details))).toMatchObject(expectedHotel);
    expect(ok(await as(vendorA).get(hotelUrl))).toMatchObject(expectedHotel);

    // ── Three room types, two rates each ──
    const inputs = [
      roomBody({
        nameEn: 'Standard Twin', nameAr: 'غرفة قياسية', descriptionEn: 'Two single beds.', descriptionAr: 'سريران مفردان.',
        photos: ['/uploads/rooms/twin-1.webp', '/uploads/rooms/twin-2.webp'], bedType: 'TWIN', sizeSqm: 28,
        baseAdults: 2, maxAdults: 2, maxKids: 1, maxExtraBeds: 0, totalRooms: 20, minNights: 1, rates: rates(400, 350),
      }),
      roomBody({
        nameEn: 'Deluxe King', nameAr: 'ديلوكس كينغ', descriptionEn: 'A king bed and a sea view.', descriptionAr: 'سرير كبير وإطلالة على البحر.',
        photos: ['/uploads/rooms/king-1.webp'], bedType: 'KING', sizeSqm: 42,
        baseAdults: 2, maxAdults: 3, maxKids: 2, maxExtraBeds: 1, totalRooms: 10, minNights: 2, rates: rates(650.5, 580),
      }),
      roomBody({
        nameEn: 'Family Suite', nameAr: 'جناح عائلي', descriptionEn: '', descriptionAr: '',
        photos: [], bedType: 'MIXED', sizeSqm: null,
        baseAdults: 4, maxAdults: 6, maxKids: 3, maxExtraBeds: 2, totalRooms: 4, minNights: 3, rates: rates(1200, 999.99),
      }),
    ];
    const asSaved = (input: Json, sortOrder: number, prices: [string, string]) => ({
      ...input, sortOrder, status: 'PENDING', statusReason: null, approvedAt: null,
      rates: { refundable: { pricePerNight: prices[0], isActive: true }, nonRefundable: { pricePerNight: prices[1], isActive: true } },
    });
    const expectedRooms = [
      asSaved(inputs[0], 0, ['400.00', '350.00']),
      asSaved(inputs[1], 1, ['650.50', '580.00']),
      asSaved(inputs[2], 2, ['1200.00', '999.99']),
    ];
    const created: Json[] = [];
    for (const [i, input] of inputs.entries()) {
      const room = ok(await as(vendorA).post(`${hotelUrl}/room-types`, input), 201);
      expect(room).toEqual({ id: expect.any(String), ...expectedRooms[i] });
      created.push(room);
    }
    const [standard, deluxe, suite] = created;
    const roomUrl = (room: Json) => `${hotelUrl}/room-types/${room.id}`;

    // The vendor and the admin read the same room types back, in the order they were added.
    expect(ok(await as(vendorA).get(hotelUrl)).roomTypes).toEqual(created);
    const adminView = ok(await as(admin).get(`/admin/hotels/${hotel.id}`));
    expect(adminView).toMatchObject(expectedHotel);
    expect(adminView.roomTypes).toEqual(created);

    // Nothing is approved yet, so nothing is on sale. Capacity counts every room:
    // 20 x (2 + 1) + 10 x (3 + 2) + 4 x (6 + 3).
    expect(await rowNumbers(hotel.id)).toEqual({ pricePerPerson: 0, capacity: 146 });

    for (const room of created) await approveRoom(hotel.id, room.id);
    expect(await rowNumbers(hotel.id)).toEqual({ pricePerPerson: 350, capacity: 146 });
    expect(ok(await as(vendorA).get('/vendor/hotels'))).toEqual([
      expect.objectContaining({ id: hotel.id, roomTypeCount: 3, pendingRoomTypes: 0, fromPrice: '350.00' }),
    ]);

    // ── Prices ──
    // A rate left out of the request is not touched.
    let saved = ok(await as(vendorA).patch(roomUrl(standard), { rates: { nonRefundable: { pricePerNight: 320.75, isActive: true } } }));
    expect(saved.rates).toEqual({ refundable: { pricePerNight: '400.00', isActive: true }, nonRefundable: { pricePerNight: '320.75', isActive: true } });
    expect((await rowNumbers(hotel.id)).pricePerPerson).toBe(320.75);

    // The cheapest rate goes up: the next cheapest one is now the hotel's lowest price.
    saved = ok(await as(vendorA).patch(roomUrl(standard), { rates: rates(420, 600) }));
    expect(saved.rates).toEqual({ refundable: { pricePerNight: '420.00', isActive: true }, nonRefundable: { pricePerNight: '600.00', isActive: true } });
    expect((await rowNumbers(hotel.id)).pricePerPerson).toBe(420);

    // ── One rate off sale: it stays, with its price, and no longer counts ──
    saved = ok(await as(vendorA).patch(roomUrl(standard), { rates: { refundable: { pricePerNight: 420, isActive: false } } }));
    expect(saved.rates).toEqual({ refundable: { pricePerNight: '420.00', isActive: false }, nonRefundable: { pricePerNight: '600.00', isActive: true } });
    expect((await rowNumbers(hotel.id)).pricePerPerson).toBe(580);
    expect(await ctx.prisma.hotelRoomRate.count({ where: { roomTypeId: standard.id } })).toBe(2);

    // ── Room counts and who fits ──
    saved = ok(await as(vendorA).patch(roomUrl(deluxe), { totalRooms: 12 }));
    expect(saved).toMatchObject({ totalRooms: 12, minNights: 2, nameEn: 'Deluxe King' });
    expect((await rowNumbers(hotel.id)).capacity).toBe(156); // 60 + 12 x 5 + 36
    ok(await as(vendorA).patch(roomUrl(suite), { maxKids: 4, minNights: 5, sizeSqm: 95 }));
    expect((await rowNumbers(hotel.id)).capacity).toBe(160); // 60 + 60 + 4 x (6 + 4)

    // Free children that do not count in maxKids: each room can hold as many again.
    ok(await as(vendorA).patch(hotelUrl, { freeKidsDontCount: true }));
    expect((await rowNumbers(hotel.id)).capacity).toBe(220); // 20 x (2 + 2) + 12 x (3 + 4) + 4 x (6 + 8)

    // ── A new order ──
    const reordered = ok(await as(vendorA).put(`${hotelUrl}/room-types/order`, { ids: [suite.id, standard.id, deluxe.id] }));
    expect(reordered.map((room: Json) => [room.id, room.sortOrder])).toEqual([[suite.id, 0], [standard.id, 1], [deluxe.id, 2]]);
    let read = ok(await as(vendorA).get(hotelUrl));
    expect(read.roomTypes.map((room: Json) => room.nameEn)).toEqual(['Family Suite', 'Standard Twin', 'Deluxe King']);
    expect(read.roomTypes[0]).toMatchObject({ maxKids: 4, minNights: 5, sizeSqm: 95, rates: expectedRooms[2].rates });
    expect(read.hotel.freeKidsDontCount).toBe(true);

    // ── One room type removed: it is gone everywhere, the others keep their order ──
    expect(ok(await as(vendorA).delete(roomUrl(standard)))).toEqual({ success: true });
    read = ok(await as(vendorA).get(hotelUrl));
    expect(read.roomTypes.map((room: Json) => room.id)).toEqual([suite.id, deluxe.id]);
    expect(ok(await as(admin).get(`/admin/hotels/${hotel.id}`)).roomTypes.map((room: Json) => room.id)).toEqual([suite.id, deluxe.id]);
    expect(ok(await as(vendorA).get('/vendor/hotels'))[0]).toMatchObject({ roomTypeCount: 2, fromPrice: '580.00' });
    expect(await rowNumbers(hotel.id)).toEqual({ pricePerPerson: 580, capacity: 140 }); // 12 x 7 + 4 x 14
    expect((await as(vendorA).patch(roomUrl(standard), { totalRooms: 5 })).status).toBe(404);
    expect((await as(vendorA).delete(roomUrl(standard))).status).toBe(404);
    // Removed, not erased: the row stays for past bookings.
    expect((await ctx.prisma.hotelRoomType.findUniqueOrThrow({ where: { id: standard.id } })).deletedAt).toBeInstanceOf(Date);

    // ── Paused room types are not on sale, but their rooms still count ──
    ok(await as(vendorA).patch(`${roomUrl(deluxe)}/status`, { status: 'INACTIVE' }));
    expect(await rowNumbers(hotel.id)).toEqual({ pricePerPerson: 999.99, capacity: 140 });
    ok(await as(vendorA).patch(`${roomUrl(suite)}/status`, { status: 'INACTIVE' }));
    expect(await rowNumbers(hotel.id)).toEqual({ pricePerPerson: 0, capacity: 140 });
    ok(await as(vendorA).patch(`${roomUrl(deluxe)}/status`, { status: 'ACTIVE' }));
    expect(await rowNumbers(hotel.id)).toEqual({ pricePerPerson: 580, capacity: 140 });

    // The fixed columns of the hotel row never moved.
    expect(await ctx.prisma.activity.findUniqueOrThrow({ where: { id: hotel.id } })).toMatchObject({ ...HOTEL_ROW_FIXED, categoryId: HOTELS_CATEGORY_ID });
  });

  test('a hotel with no rooms left keeps capacity 1, and price 0 when every rate is off sale', async () => {
    const { hotelId, roomId } = await hotelWithRoom({ totalRooms: 3, maxAdults: 2, maxKids: 0, maxExtraBeds: 0, rates: rates(300, 250) });
    await approveRoom(hotelId, roomId);
    expect(await rowNumbers(hotelId)).toEqual({ pricePerPerson: 250, capacity: 6 });

    const url = `/vendor/hotels/${hotelId}/room-types/${roomId}`;
    ok(await as(vendorA).patch(url, { rates: { refundable: { pricePerNight: 300, isActive: false }, nonRefundable: { pricePerNight: 250, isActive: false } } }));
    expect(await rowNumbers(hotelId)).toEqual({ pricePerPerson: 0, capacity: 6 });

    ok(await as(vendorA).delete(url));
    expect(await rowNumbers(hotelId)).toEqual({ pricePerPerson: 0, capacity: 1 });
  });

  test('a removed room type is gone from every list, every count and every route under it', async () => {
    const hotel = await addHotel();
    const kept = await addRoom(hotel.id, { nameEn: 'Kept Room', totalRooms: 2, maxAdults: 2, maxKids: 0, maxExtraBeds: 0 });
    const gone = await addRoom(hotel.id, { nameEn: 'Gone Room' });
    const goneUrl = `/vendor/hotels/${hotel.id}/room-types/${gone.id}`;
    ok(await as(vendorA).put(`${goneUrl}/date-prices`, { dates: [qatarDay(5)], refundablePrice: 700 }));
    const block = ok(await as(vendorA).post(`${goneUrl}/blocks`, { startDate: qatarDay(8), endDate: qatarDay(9) }), 201);

    expect(ok(await as(admin).delete(`/admin/hotels/${hotel.id}/room-types/${gone.id}`))).toEqual({ success: true });

    for (const [who, base] of [[vendorA, '/vendor/hotels'], [admin, '/admin/hotels']] as const) {
      const detail = ok(await as(who).get(`${base}/${hotel.id}`));
      expect(detail.roomTypes.map((room: Json) => room.id)).toEqual([kept.id]);
      // Every route under the removed room type: its edit, status, date prices, blocks and a second removal.
      const under = hotelCalls(base, { hotelId: hotel.id, roomId: gone.id, blockId: block.id }).filter((c) => c.url.includes(gone.id));
      expect(under).toHaveLength(8);
      for (const c of under) {
        expect({ route: c.name, status: (await call(who, c)).status }).toEqual({ route: c.name, status: 404 });
      }
    }
    // Still waiting for approval when it was removed: it no longer counts as waiting.
    expect(ok(await as(admin).get('/admin/hotels')).data[0]).toMatchObject({ roomTypeCount: 1, pendingRoomTypes: 1 });
    expect(ok(await as(vendorA).get('/vendor/hotels'))[0]).toMatchObject({ roomTypeCount: 1 });
    expect((await rowNumbers(hotel.id)).capacity).toBe(4);

    // Removed, not erased: the row, its rates, its date price and its block are kept.
    const row = await ctx.prisma.hotelRoomType.findUniqueOrThrow({ where: { id: gone.id }, include: { rates: true, datePrices: true, blocks: true } });
    expect(row.deletedAt).toBeInstanceOf(Date);
    expect({ rates: row.rates.length, datePrices: row.datePrices.length, blocks: row.blocks.length }).toEqual({ rates: 2, datePrices: 1, blocks: 1 });
  });

  test('a room type an admin switches off or refuses is off sale: the hotel\'s price follows, its capacity does not', async () => {
    const hotel = await addHotel();
    const big = await addRoom(hotel.id, { nameEn: 'Big Room', rates: rates(500, 450) });
    const small = await addRoom(hotel.id, { nameEn: 'Small Room', rates: rates(300, 250) });
    const capacity = (await rowNumbers(hotel.id)).capacity;
    // Nothing is approved yet, so nothing is on sale.
    expect((await rowNumbers(hotel.id)).pricePerPerson).toBe(0);

    await approveRoom(hotel.id, big.id);
    expect((await rowNumbers(hotel.id)).pricePerPerson).toBe(450);
    await approveRoom(hotel.id, small.id);
    expect((await rowNumbers(hotel.id)).pricePerPerson).toBe(250);

    ok(await setRoomStatus(hotel.id, small.id, { status: 'INACTIVE' }));
    expect((await rowNumbers(hotel.id)).pricePerPerson).toBe(450);
    ok(await setRoomStatus(hotel.id, big.id, { status: 'BLOCKED', reason: 'The photos show another hotel.' }));
    expect((await rowNumbers(hotel.id)).pricePerPerson).toBe(0);
    await approveRoom(hotel.id, small.id);
    expect(await rowNumbers(hotel.id)).toEqual({ pricePerPerson: 250, capacity });
    expect(ok(await as(admin).get('/admin/hotels')).data[0].fromPrice).toBe('250.00');
  });

  test('the price and the capacity are never taken from a request', async () => {
    const { hotelId, roomId } = await hotelWithRoom();
    const before = await rowNumbers(hotelId);
    for (const payload of [{ pricePerPerson: 1 }, { capacity: 9999 }, { fromPrice: '1.00' }]) {
      expect((await as(vendorA).patch(`/vendor/hotels/${hotelId}`, payload)).status).toBe(400);
      expect((await as(admin).patch(`/admin/hotels/${hotelId}`, payload)).status).toBe(400);
      expect((await as(vendorA).patch(`/vendor/hotels/${hotelId}/room-types/${roomId}`, payload)).status).toBe(400);
    }
    expect(await rowNumbers(hotelId)).toEqual(before);
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// Lists
// ═══════════════════════════════════════════════════════════════════════════

describe('lists', () => {
  test('GET /admin/hotels: pages, search by hotel name or vendor name, status and vendor filters; hotels only', async () => {
    const other = await addVendor('Second Biz');
    const pearl = await addHotel({ commissionPct: 8 });
    const corniche = await addHotel({ titleEn: 'Corniche Suites', titleAr: 'أجنحة الكورنيش' });
    const rose = await addHotel({ vendorId: other.vendor.id, titleEn: 'Desert Rose Inn', titleAr: 'نزل وردة الصحراء' });
    await addRoom(pearl.id);

    const all = ok(await as(admin).get('/admin/hotels'));
    // The seed's activity is not a hotel and is not in the list.
    expect(all).toMatchObject({ total: 3, page: 1, limit: 20, totalPages: 1 });
    expect(all.data.map((h: Json) => h.id).sort()).toEqual([pearl.id, corniche.id, rose.id].sort());
    expect(all.data.find((h: Json) => h.id === pearl.id)).toEqual({
      id: pearl.id, slug: 'pearl-bay-hotel', status: 'PENDING', titleEn: 'Pearl Bay Hotel', titleAr: 'فندق خليج اللؤلؤة',
      coverImage: null, city: { id: seed.city.id, nameEn: 'Doha', nameAr: 'الدوحة' }, area: null, starRating: null,
      roomTypeCount: 1, pendingRoomTypes: 1, fromPrice: '0.00', currency: 'QAR', createdAt: pearl.createdAt,
      vendor: { id: seed.vendor.id, businessNameEn: 'Test Biz', businessNameAr: 'تست', slug: 'test-biz' },
      commissionPct: '8.00',
    });

    const page2 = ok(await as(admin).get('/admin/hotels?limit=2&page=2'));
    expect(page2).toMatchObject({ total: 3, page: 2, limit: 2, totalPages: 2 });
    expect(page2.data).toHaveLength(1);

    const ids = async (query: string) => ok(await as(admin).get(`/admin/hotels?${query}`)).data.map((h: Json) => h.id);
    expect(await ids('search=corniche')).toEqual([corniche.id]);
    expect(await ids(`search=${encodeURIComponent('وردة')}`)).toEqual([rose.id]);
    expect(await ids('search=second')).toEqual([rose.id]); // the vendor's business name
    expect(await ids('search=nothing-like-this')).toEqual([]);
    expect(await ids(`vendorId=${other.vendor.id}`)).toEqual([rose.id]);
    expect((await ids('status=PENDING')).sort()).toEqual([pearl.id, corniche.id, rose.id].sort());
    expect(await ids('status=ACTIVE')).toEqual([]);

    // A deleted hotel is gone from the list and from the detail.
    await ctx.prisma.activity.update({ where: { id: corniche.id }, data: { deletedAt: new Date() } });
    expect(ok(await as(admin).get('/admin/hotels')).total).toBe(2);
    expect((await as(admin).get(`/admin/hotels/${corniche.id}`)).status).toBe(404);

    for (const query of ['status=LIVE', 'limit=101', 'limit=0', 'page=0', 'vendorId=abc', 'sort=price']) {
      expect({ query, status: (await as(admin).get(`/admin/hotels?${query}`)).status }).toEqual({ query, status: 400 });
    }

    // A page past the end is an empty page. A page no list could have is refused, not a 500.
    expect(ok(await as(admin).get('/admin/hotels?page=100000'))).toMatchObject({ total: 2, page: 100000, data: [] });
    for (const query of ['page=100001', 'page=9999999999999999999999', 'page=1e30']) {
      expect({ query, status: (await as(admin).get(`/admin/hotels?${query}`)).status }).toEqual({ query, status: 400 });
    }
  });

  test('GET /vendor/hotels: the vendor\'s own hotels, newest first, with no vendor block', async () => {
    const other = await addVendor('Second Biz');
    const first = await addHotel({ starRating: 3 });
    const second = await addHotel({ titleEn: 'Corniche Suites', titleAr: 'أجنحة الكورنيش' });
    await addHotel({ vendorId: other.vendor.id, titleEn: 'Desert Rose Inn', titleAr: 'نزل وردة الصحراء' });
    const gone = await addHotel({ titleEn: 'Closed Hotel', titleAr: 'فندق مغلق' });
    await ctx.prisma.activity.update({ where: { id: gone.id }, data: { deletedAt: new Date() } });

    const list = ok(await as(vendorA).get('/vendor/hotels'));
    expect(list.map((h: Json) => h.id)).toEqual([second.id, first.id]);
    expect(list[1]).toEqual({
      id: first.id, slug: 'pearl-bay-hotel', status: 'PENDING', titleEn: 'Pearl Bay Hotel', titleAr: 'فندق خليج اللؤلؤة',
      coverImage: null, city: { id: seed.city.id, nameEn: 'Doha', nameAr: 'الدوحة' }, area: null, starRating: 3,
      roomTypeCount: 0, pendingRoomTypes: 0, fromPrice: '0.00', currency: 'QAR', createdAt: first.createdAt,
    });
    expect(ok(await as(other.actor).get('/vendor/hotels')).map((h: Json) => h.titleEn)).toEqual(['Desert Rose Inn']);
  });

  test('a hotel says which country it is in and which money its prices are in, in the detail and in the lists', async () => {
    const oman = await addCountry();
    const muscat = await addCity('Muscat', oman.id);
    const omani = await addVendor('Muscat Stays', { countryId: oman.id });
    const doha = await addHotel();
    const inMuscat = await addHotel({ vendorId: omani.vendor.id, cityId: muscat.id, titleEn: 'Muscat Bay Hotel', titleAr: 'فندق خليج مسقط' });

    // The answer that adds the hotel, and every read and save of it after that.
    expect(inMuscat).toMatchObject({ countryId: oman.id, currency: 'OMR', cityId: muscat.id });
    const reads: [Actor, string, Json][] = [
      [admin, `/admin/hotels/${doha.id}`, { countryId: seed.country.id, currency: 'QAR' }],
      [vendorA, `/vendor/hotels/${doha.id}`, { countryId: seed.country.id, currency: 'QAR' }],
      [admin, `/admin/hotels/${inMuscat.id}`, { countryId: oman.id, currency: 'OMR' }],
      [omani.actor, `/vendor/hotels/${inMuscat.id}`, { countryId: oman.id, currency: 'OMR' }],
    ];
    for (const [who, url, expected] of reads) {
      const read = ok(await as(who).get(url));
      expect({ url, countryId: read.countryId, currency: read.currency }).toEqual({ url, ...expected });
      const saved = ok(await as(who).patch(url, { checkInTime: '14:00' }));
      expect({ url, countryId: saved.countryId, currency: saved.currency }).toEqual({ url, ...expected });
      // The city inside the answer is the same three keys as before.
      expect(Object.keys(read.city).sort()).toEqual(['id', 'nameAr', 'nameEn']);
      expect(Object.keys(saved.city).sort()).toEqual(['id', 'nameAr', 'nameEn']);
    }

    const adminList = ok(await as(admin).get('/admin/hotels')).data as Json[];
    expect(Object.fromEntries(adminList.map((h) => [h.id, h.currency]))).toEqual({ [doha.id]: 'QAR', [inMuscat.id]: 'OMR' });
    expect(ok(await as(omani.actor).get('/vendor/hotels')).map((h: Json) => [h.id, h.currency])).toEqual([[inMuscat.id, 'OMR']]);
    for (const row of [...adminList, ...ok(await as(vendorA).get('/vendor/hotels'))]) {
      expect(Object.keys(row.city).sort()).toEqual(['id', 'nameAr', 'nameEn']);
      expect(row).not.toHaveProperty('countryId');
    }
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// 3. Stars and commission are the admin's
// ═══════════════════════════════════════════════════════════════════════════

describe('3. stars and commission', () => {
  test('a vendor who sends starRating gets 400 and nothing changes', async () => {
    const { hotelId } = await hotelWithRoom();
    ok(await as(admin).patch(`/admin/hotels/${hotelId}`, { starRating: 3 }));
    const before = await hotelSnapshot(hotelId);

    for (const payload of [{ starRating: 5 }, { starRating: null }, { titleEn: 'Five Star Palace', starRating: 5 }]) {
      expectInvalid(await as(vendorA).patch(`/vendor/hotels/${hotelId}`, payload), /starRating/);
    }
    expect(await hotelSnapshot(hotelId)).toEqual(before);
    expect(before.hotelDetails.starRating).toBe(3);
  });

  test('a vendor who sends commissionPct gets 400 and nothing changes', async () => {
    const { hotelId, roomId } = await hotelWithRoom();
    ok(await as(admin).patch(`/admin/hotels/${hotelId}/commission`, { commissionPct: 15 }));
    const before = await hotelSnapshot(hotelId);

    for (const payload of [{ commissionPct: 0 }, { commissionPct: null }, { descriptionEn: 'A new text.', commissionPct: 1 }, { hotel: { commissionPct: 1 } }]) {
      expectInvalid(await as(vendorA).patch(`/vendor/hotels/${hotelId}`, payload), /commissionPct|hotel/);
    }
    // Not through a room type either.
    expectInvalid(await as(vendorA).patch(`/vendor/hotels/${hotelId}/room-types/${roomId}`, { commissionPct: 1 }), /commissionPct/);
    expectInvalid(await as(vendorA).post(`/vendor/hotels/${hotelId}/room-types`, roomBody({ commissionPct: 1 })), /commissionPct/);
    expect(await hotelSnapshot(hotelId)).toEqual(before);
    expect(before.hotelDetails.commissionPct).toBe('15');
  });

  test('a vendor has no commission route, and the admin one answers a vendor with 403', async () => {
    const { hotelId } = await hotelWithRoom();
    const before = await hotelSnapshot(hotelId);

    expect((await as(vendorA).patch(`/vendor/hotels/${hotelId}/commission`, { commissionPct: 1 })).status).toBe(404);
    expect((await as(vendorA).put(`/vendor/hotels/${hotelId}/commission`, { commissionPct: 1 })).status).toBe(404);
    expect((await as(vendorA).post(`/vendor/hotels/${hotelId}/commission`, { commissionPct: 1 })).status).toBe(404);
    expect((await as(vendorA).patch(`/admin/hotels/${hotelId}/commission`, { commissionPct: 1 })).status).toBe(403);
    expect(await hotelSnapshot(hotelId)).toEqual(before);
  });

  test('no vendor answer holds a commission: not as a key at any depth, not as a value', async () => {
    const area = await addArea(seed.city.id, 'The Pearl');
    const { hotelId, roomId } = await hotelWithRoom();
    // A commission no other number in these answers looks like.
    ok(await as(admin).patch(`/admin/hotels/${hotelId}/commission`, { commissionPct: 37.25 }));
    await ctx.prisma.vendor.update({ where: { id: seed.vendor.id }, data: { commissionPct: 21.75 } });

    const hotelUrl = `/vendor/hotels/${hotelId}`;
    const roomUrl = `${hotelUrl}/room-types/${roomId}`;
    const answers: [string, request.Response][] = [
      ['GET /vendor/hotels', await as(vendorA).get('/vendor/hotels')],
      ['GET /vendor/hotels/:id', await as(vendorA).get(hotelUrl)],
      ['PATCH /vendor/hotels/:id', await as(vendorA).patch(hotelUrl, { descriptionEn: 'A new text.', areaId: area.id })],
      ['POST room type', await as(vendorA).post(`${hotelUrl}/room-types`, roomBody({ nameEn: 'Second Room' }))],
      ['PATCH room type', await as(vendorA).patch(roomUrl, { totalRooms: 11 })],
      ['PUT date prices', await as(vendorA).put(`${roomUrl}/date-prices`, { dates: [qatarDay(3)], refundablePrice: 610 })],
      ['GET date prices', await as(vendorA).get(`${roomUrl}/date-prices?from=${qatarDay(0)}&to=${qatarDay(30)}`)],
      ['POST block', await as(vendorA).post(`${roomUrl}/blocks`, { startDate: qatarDay(4), endDate: qatarDay(4) })],
      ['GET blocks', await as(vendorA).get(`${roomUrl}/blocks`)],
      ['GET /vendor/hotel-areas', await as(vendorA).get('/vendor/hotel-areas')],
    ];
    for (const [name, res] of answers) {
      expect({ name, ok: res.status < 300 }).toEqual({ name, ok: true });
      const keys = [...allKeys(res.body)].filter((key) => /commission/i.test(key) || key === 'vendor');
      expect({ name, keys }).toEqual({ name, keys: [] });
      expect({ name, leaks: /commission|37\.25|21\.75/i.test(res.text) }).toEqual({ name, leaks: false });
    }

    // The admin does see it, on the detail and in the list.
    expect(ok(await as(admin).get(`/admin/hotels/${hotelId}`)).hotel.commissionPct).toBe('37.25');
    expect(ok(await as(admin).get('/admin/hotels')).data[0].commissionPct).toBe('37.25');
  });

  test('an admin sets the stars and the commission and reads both back', async () => {
    const hotel = await addHotel();

    const starred = ok(await as(admin).patch(`/admin/hotels/${hotel.id}`, { starRating: 4 }));
    expect(starred.hotel.starRating).toBe(4);
    const priced = ok(await as(admin).patch(`/admin/hotels/${hotel.id}/commission`, { commissionPct: 12.5 }));
    expect(priced.hotel).toMatchObject({ starRating: 4, commissionPct: '12.50' });

    const read = ok(await as(admin).get(`/admin/hotels/${hotel.id}`));
    expect(read.hotel).toMatchObject({ starRating: 4, commissionPct: '12.50' });
    expect(ok(await as(admin).get('/admin/hotels')).data[0]).toMatchObject({ starRating: 4, commissionPct: '12.50' });
    // The vendor sees the stars, never the commission.
    const vendorView = ok(await as(vendorA).get(`/vendor/hotels/${hotel.id}`));
    expect(vendorView.hotel.starRating).toBe(4);
    expect('commissionPct' in vendorView.hotel).toBe(false);

    // null takes the stars away again.
    expect(ok(await as(admin).patch(`/admin/hotels/${hotel.id}`, { starRating: null })).hotel.starRating).toBeNull();
    for (const starRating of [0, 6, 2.5, '4', -1]) {
      expectInvalid(await as(admin).patch(`/admin/hotels/${hotel.id}`, { starRating }), /starRating/);
    }
    // The commission is not part of the details form, even for an admin.
    expectInvalid(await as(admin).patch(`/admin/hotels/${hotel.id}`, { commissionPct: 5 }), /commissionPct/);
    expect(ok(await as(admin).get(`/admin/hotels/${hotel.id}`)).hotel).toMatchObject({ starRating: null, commissionPct: '12.50' });
  });

  test('commission: 0 to 100 with at most 2 decimals; null goes back to the vendor\'s usual commission', async () => {
    const hotel = await addHotel();
    const url = `/admin/hotels/${hotel.id}/commission`;
    const stored = async () => (await ctx.prisma.hotelDetails.findUniqueOrThrow({ where: { activityId: hotel.id } })).commissionPct?.toString() ?? null;

    for (const [sent, read] of [[0, '0.00'], [100, '100.00'], [7.25, '7.25'], [33.3, '33.30']] as const) {
      expect(ok(await as(admin).patch(url, { commissionPct: sent })).hotel.commissionPct).toBe(read);
    }
    expect(await stored()).toBe('33.3');

    for (const payload of [{ commissionPct: -0.01 }, { commissionPct: 100.01 }, { commissionPct: 12.345 }, { commissionPct: TINY }, { commissionPct: '12' }, { commissionPct: true }, {}, { commission: 12 }, { commissionPct: 5, starRating: 5 }]) {
      const res = await as(admin).patch(url, payload);
      expect({ payload, status: res.status }).toEqual({ payload, status: 400 });
    }
    expect(await stored()).toBe('33.3');

    expect(ok(await as(admin).patch(url, { commissionPct: null })).hotel.commissionPct).toBeNull();
    expect(await stored()).toBeNull();
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// 4. Ownership and roles
// ═══════════════════════════════════════════════════════════════════════════

describe('4. ownership and roles', () => {
  test('another vendor gets 404 on every read and write of the hotel, its room types, date prices and blocks', async () => {
    const ids = await hotelWithEverything();
    const other = await addVendor('Second Biz');

    await expectAllRefused(other.actor, hotelCalls('/vendor/hotels', ids), 404, ids.hotelId);
    // Their own list is empty, and the answer is the same as for a hotel that does not exist.
    expect(ok(await as(other.actor).get('/vendor/hotels'))).toEqual([]);
    const forHotel = await as(other.actor).get(`/vendor/hotels/${ids.hotelId}`);
    const forNothing = await as(other.actor).get(`/vendor/hotels/${crypto.randomUUID()}`);
    expect(forHotel.body).toEqual(forNothing.body);
    // The owner is still let in.
    expect((await as(vendorA).get(`/vendor/hotels/${ids.hotelId}`)).status).toBe(200);
  });

  test('a customer gets 403 on every route', async () => {
    const ids = await hotelWithEverything();
    const calls = [...VENDOR_LISTS, ...hotelCalls('/vendor/hotels', ids), ...adminOnlyCalls(ids), ...hotelCalls('/admin/hotels', ids)];
    await expectAllRefused(customer, calls, 403, ids.hotelId);

    // The role is the one in the users table, not the one a cookie claims.
    const claimsAdmin = (who: Actor, email: string): Actor => ({ id: who.id, cookie: loginCookie({ id: who.id, email, role: 'ADMIN' }) });
    await expectAllRefused(claimsAdmin(customer, seed.customer.email), [...adminOnlyCalls(ids), ...hotelCalls('/admin/hotels', ids)], 403, ids.hotelId);
    await expectAllRefused(claimsAdmin(vendorA, seed.vendorUser.email), [...adminOnlyCalls(ids), ...hotelCalls('/admin/hotels', ids)], 403, ids.hotelId);
  });

  test('a caller who is not logged in gets 401 on every route', async () => {
    const ids = await hotelWithEverything();
    const calls = [...VENDOR_LISTS, ...hotelCalls('/vendor/hotels', ids), ...adminOnlyCalls(ids), ...hotelCalls('/admin/hotels', ids)];
    await expectAllRefused(null, calls, 401, ids.hotelId);

    // A cookie that ran out, or one signed with another key, is no login either.
    const expired: Actor = { id: admin.id, cookie: loginCookie({ id: admin.id, email: 'admin@test.com', role: 'ADMIN' }, -60) };
    const otherKey = new JwtService({ secret: crypto.randomBytes(32).toString('hex') });
    const forged: Actor = { id: admin.id, cookie: `Authentication=${otherKey.sign({ sub: admin.id, email: 'admin@test.com', role: 'ADMIN' })}` };
    for (const who of [expired, forged]) {
      expect((await as(who).get('/admin/hotels')).status).toBe(401);
      expect((await as(who).patch(`/admin/hotels/${ids.hotelId}/commission`, { commissionPct: 1 })).status).toBe(401);
    }
  });

  test('a vendor gets 403 on /admin/hotels and /admin/areas, even for their own hotel', async () => {
    const ids = await hotelWithEverything();
    await expectAllRefused(vendorA, [...adminOnlyCalls(ids), ...hotelCalls('/admin/hotels', ids)], 403, ids.hotelId);
    // A cookie that claims ADMIN does not help: the role is read from the user's row.
    const claimsAdmin: Actor = { id: vendorA.id, cookie: loginCookie({ id: vendorA.id, email: seed.vendorUser.email, role: 'ADMIN' }) };
    expect((await as(claimsAdmin).get('/admin/hotels')).status).toBe(403);
  });

  test('an admin uses the admin routes: the vendor routes answer 403', async () => {
    const ids = await hotelWithEverything();
    await expectAllRefused(admin, [...VENDOR_LISTS, ...hotelCalls('/vendor/hotels', ids)], 403, ids.hotelId);
  });

  test('a SUSPENDED vendor is refused on every vendor route', async () => {
    const ids = await hotelWithEverything();
    await ctx.prisma.vendor.update({ where: { id: seed.vendor.id }, data: { status: 'SUSPENDED' } });

    await expectAllRefused(vendorA, [...VENDOR_LISTS, ...hotelCalls('/vendor/hotels', ids)], 403, ids.hotelId);
    expect((await as(vendorA).get('/vendor/hotels')).body.message).toBe('Your vendor account is suspended');
  });

  test('a VENDOR user with no vendor account gets 404', async () => {
    const ids = await hotelWithEverything();
    const loose = (await addUser('VENDOR', 'No Account')).actor;
    await expectAllRefused(loose, [...VENDOR_LISTS, ...hotelCalls('/vendor/hotels', ids)], 404, ids.hotelId);
  });

  test('no vendor route creates, deletes or changes the status of a hotel', async () => {
    const { hotelId } = await hotelWithEverything();
    const before = await hotelSnapshot(hotelId);
    const newHotel = { vendorId: seed.vendor.id, titleEn: 'My Own Hotel', titleAr: 'فندقي', cityId: seed.city.id };

    expect((await as(vendorA).post('/vendor/hotels', newHotel)).status).toBe(404);
    expect((await as(vendorA).put('/vendor/hotels', newHotel)).status).toBe(404);
    expect((await as(vendorA).post('/admin/hotels', newHotel)).status).toBe(403);
    expect((await as(vendorA).delete(`/vendor/hotels/${hotelId}`)).status).toBe(404);
    expect((await as(vendorA).patch(`/vendor/hotels/${hotelId}/status`, { status: 'ACTIVE' })).status).toBe(404);
    expectInvalid(await as(vendorA).patch(`/vendor/hotels/${hotelId}`, { status: 'ACTIVE' }), /status/);

    expect(await ctx.prisma.activity.count({ where: { listingType: 'HOTEL' } })).toBe(1);
    expect(await hotelSnapshot(hotelId)).toEqual(before);
  });

  test('an activity, a deleted hotel and an unknown id answer 404 for the vendor and for the admin', async () => {
    const ids = await hotelWithEverything();
    const calls = (base: '/vendor/hotels' | '/admin/hotels', hotelId: string) => hotelCalls(base, { ...ids, hotelId });

    // The seed's activity belongs to vendor A, but it is not a hotel.
    for (const hotelId of [seed.activity.id, crypto.randomUUID()]) {
      for (const c of calls('/vendor/hotels', hotelId)) {
        expect({ route: c.name, status: (await call(vendorA, c)).status }).toEqual({ route: c.name, status: 404 });
      }
      for (const c of [...calls('/admin/hotels', hotelId), ...adminOnlyCalls({ hotelId, areaId: ids.areaId }).filter((x) => x.url.includes(hotelId))]) {
        expect({ route: c.name, status: (await call(admin, c)).status }).toEqual({ route: c.name, status: 404 });
      }
    }
    expect((await ctx.prisma.activity.findUniqueOrThrow({ where: { id: seed.activity.id } })).titleEn).toBe('Sample Tour');
    expect(await ctx.prisma.hotelRoomType.count({ where: { activityId: seed.activity.id } })).toBe(0);

    await ctx.prisma.activity.update({ where: { id: ids.hotelId }, data: { deletedAt: new Date() } });
    await expectAllRefused(vendorA, hotelCalls('/vendor/hotels', ids), 404, ids.hotelId);
    const adminCalls = [...hotelCalls('/admin/hotels', ids), ...adminOnlyCalls(ids).filter((x) => x.url.includes(ids.hotelId))];
    await expectAllRefused(admin, adminCalls, 404, ids.hotelId);
  });

  test('a room type or a block reached through another hotel answers 404', async () => {
    const mine = await hotelWithEverything();
    const secondHotel = await addHotel({ titleEn: 'Corniche Suites', titleAr: 'أجنحة الكورنيش' });
    const secondRoom = await addRoom(secondHotel.id, { nameEn: 'Corniche Room' });
    const before = await hotelSnapshot(mine.hotelId);

    // The second hotel's address with the first hotel's room type and block.
    const crossed = { hotelId: secondHotel.id as string, roomId: mine.roomId, blockId: mine.blockId };
    const roomRoutes = (c: Call) => c.url.includes(mine.roomId) && !c.url.endsWith('/order');
    for (const [who, base] of [[vendorA, '/vendor/hotels'], [admin, '/admin/hotels']] as const) {
      for (const c of hotelCalls(base, crossed).filter(roomRoutes)) {
        expect({ route: c.name, status: (await call(who, c)).status }).toEqual({ route: c.name, status: 404 });
      }
      // The order of one hotel cannot name a room type of another.
      expectHotelError(await as(who).put(`${base}/${secondHotel.id}/room-types/order`, { ids: [mine.roomId] }), 409, 'ORDER_MISMATCH');
      expectHotelError(await as(who).put(`${base}/${secondHotel.id}/room-types/order`, { ids: [secondRoom.id, mine.roomId] }), 409, 'ORDER_MISMATCH');
    }
    expect(await hotelSnapshot(mine.hotelId)).toEqual(before);
  });

  test('ids that are not UUIDs are refused with 400', async () => {
    const ids = await hotelWithEverything();
    expect((await as(vendorA).get('/vendor/hotels/123')).status).toBe(400);
    expect((await as(admin).get('/admin/hotels/abc')).status).toBe(400);
    expect((await as(vendorA).patch(`/vendor/hotels/${ids.hotelId}/room-types/1`, { totalRooms: 2 })).status).toBe(400);
    expect((await as(vendorA).delete(`/vendor/hotels/${ids.hotelId}/room-types/${ids.roomId}/blocks/1`)).status).toBe(400);
    expect((await as(admin).delete('/admin/areas/1')).status).toBe(400);
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// 5. Approval
// ═══════════════════════════════════════════════════════════════════════════

describe('5. approval', () => {
  test('a new room type is PENDING and every admin is told', async () => {
    const hotel = await addHotel();
    const room = await addRoom(hotel.id, { nameEn: 'Garden Room' });

    expect(room).toMatchObject({ status: 'PENDING', approvedAt: null, statusReason: null });
    for (const who of [admin, secondAdmin]) {
      const notes = await notificationsOf(who.id);
      expect(notes).toHaveLength(1);
      expect(notes[0]).toMatchObject({ type: 'SYSTEM', link: `/admin/hotels/${hotel.id}` });
      expect(notes[0].message).toContain('Garden Room');
      expect(notes[0].message).toContain('Pearl Bay Hotel');
    }
    expect(ok(await as(admin).get('/admin/hotels')).data[0]).toMatchObject({ roomTypeCount: 1, pendingRoomTypes: 1 });

    // A room type an admin adds waits for approval too.
    const byAdmin = await addRoom(hotel.id, { nameEn: 'Admin Room' }, admin);
    expect(byAdmin).toMatchObject({ status: 'PENDING', approvedAt: null });
  });

  test('an admin can approve a room type only when it has a rate on sale', async () => {
    const hotel = await addHotel();
    const bare = await addRoom(hotel.id, { nameEn: 'No Price Room', rates: undefined });
    const off = await addRoom(hotel.id, { nameEn: 'Off Sale Room', rates: { refundable: { pricePerNight: 500, isActive: false } } });
    expect(bare.rates).toEqual({ refundable: null, nonRefundable: null });

    for (const room of [bare, off]) {
      expectHotelError(await setRoomStatus(hotel.id, room.id, { status: 'ACTIVE' }), 409, 'ROOM_NEEDS_RATE');
    }
    const statuses = await ctx.prisma.hotelRoomType.findMany({ where: { activityId: hotel.id }, select: { status: true, approvedAt: true } });
    expect(statuses).toEqual([{ status: 'PENDING', approvedAt: null }, { status: 'PENDING', approvedAt: null }]);

    // With one rate on sale it goes through.
    ok(await as(vendorA).patch(`/vendor/hotels/${hotel.id}/room-types/${bare.id}`, { rates: { nonRefundable: { pricePerNight: 300, isActive: true } } }));
    await ctx.prisma.notification.deleteMany();
    const approved = await approveRoom(hotel.id, bare.id);
    expect(approved).toMatchObject({ status: 'ACTIVE', statusReason: null });
    expect(Date.parse(approved.approvedAt)).not.toBeNaN();
    expect((await rowNumbers(hotel.id)).pricePerPerson).toBe(300);

    const notes = await vendorNotifications();
    expect(notes).toHaveLength(1);
    expect(notes[0]).toMatchObject({ type: 'ACTIVITY_APPROVED', link: `/vendor/test-biz/hotels/${hotel.id}` });
    expect(notes[0].message).toContain('No Price Room');
    expect(notes[0].message.toLowerCase()).toContain('room type');
  });

  test('approvedAt is set by the first approval and never moves', async () => {
    const { hotelId, roomId } = await hotelWithRoom();
    const first = (await approveRoom(hotelId, roomId)).approvedAt;
    expect(first).toEqual(expect.any(String));

    expect(ok(await setRoomStatus(hotelId, roomId, { status: 'INACTIVE' }))).toMatchObject({ status: 'INACTIVE', approvedAt: first });
    expect(await approveRoom(hotelId, roomId)).toMatchObject({ status: 'ACTIVE', approvedAt: first });
    expect(ok(await setRoomStatus(hotelId, roomId, { status: 'BLOCKED', reason: 'The photos are of another hotel.' }))).toMatchObject({ status: 'BLOCKED', approvedAt: first });
    expect(await approveRoom(hotelId, roomId)).toMatchObject({ status: 'ACTIVE', approvedAt: first });
  });

  test('a vendor pauses and resumes a room type only after an admin approved it', async () => {
    const { hotelId, roomId } = await hotelWithRoom();
    const url = `/vendor/hotels/${hotelId}/room-types/${roomId}`;

    // Waiting for the admin: neither way.
    for (const status of ['ACTIVE', 'INACTIVE']) {
      expectHotelError(await as(vendorA).patch(`${url}/status`, { status }), 409, 'ROOM_NOT_APPROVED');
    }
    expect((await ctx.prisma.hotelRoomType.findUniqueOrThrow({ where: { id: roomId } })).status).toBe('PENDING');

    await approveRoom(hotelId, roomId);
    expect(ok(await as(vendorA).patch(`${url}/status`, { status: 'INACTIVE' }))).toMatchObject({ status: 'INACTIVE' });
    expect((await rowNumbers(hotelId)).pricePerPerson).toBe(0);
    expect(ok(await as(vendorA).patch(`${url}/status`, { status: 'ACTIVE' }))).toMatchObject({ status: 'ACTIVE' });
    expect((await rowNumbers(hotelId)).pricePerPerson).toBe(450);

    // Back on sale needs a rate on sale.
    ok(await as(vendorA).patch(`${url}/status`, { status: 'INACTIVE' }));
    ok(await as(vendorA).patch(url, { rates: { refundable: { pricePerNight: 500, isActive: false }, nonRefundable: { pricePerNight: 450, isActive: false } } }));
    expectHotelError(await as(vendorA).patch(`${url}/status`, { status: 'ACTIVE' }), 409, 'ROOM_NEEDS_RATE');
    ok(await as(vendorA).patch(url, { rates: { refundable: { pricePerNight: 500, isActive: true } } }));
    ok(await as(vendorA).patch(`${url}/status`, { status: 'ACTIVE' }));

    // Refused by the admin: the vendor cannot switch it back on.
    ok(await setRoomStatus(hotelId, roomId, { status: 'BLOCKED', reason: 'Wrong photos.' }));
    for (const status of ['ACTIVE', 'INACTIVE']) {
      expectHotelError(await as(vendorA).patch(`${url}/status`, { status }), 409, 'ROOM_NOT_APPROVED');
    }
    expect((await ctx.prisma.hotelRoomType.findUniqueOrThrow({ where: { id: roomId } })).status).toBe('BLOCKED');

    // Approving and refusing is not the vendor's.
    for (const payload of [{ status: 'BLOCKED' }, { status: 'PENDING' }, { status: 'ACTIVE', reason: 'please' }, {}]) {
      expectInvalid(await as(vendorA).patch(`${url}/status`, payload));
    }
  });

  test('the reason of a refusal is gone once the room type is switched off, paused or back on sale', async () => {
    const { hotelId, roomId } = await hotelWithRoom();
    const url = `/vendor/hotels/${hotelId}/room-types/${roomId}`;
    const stored = async () => {
      const row = await ctx.prisma.hotelRoomType.findUniqueOrThrow({ where: { id: roomId } });
      return { status: row.status, statusReason: row.statusReason };
    };
    await approveRoom(hotelId, roomId);

    // Refused, then switched off by an admin: the reason does not stay behind.
    expect(ok(await setRoomStatus(hotelId, roomId, { status: 'BLOCKED', reason: 'Wrong photos.' }))).toMatchObject({ status: 'BLOCKED', statusReason: 'Wrong photos.' });
    expect(ok(await setRoomStatus(hotelId, roomId, { status: 'INACTIVE' }))).toMatchObject({ status: 'INACTIVE', statusReason: null });
    expect(await stored()).toEqual({ status: 'INACTIVE', statusReason: null });
    // It was approved once, so the hotel may put it back on sale. No old reason comes with it.
    expect(ok(await as(vendorA).patch(`${url}/status`, { status: 'ACTIVE' }))).toMatchObject({ status: 'ACTIVE', statusReason: null });
    expect(await stored()).toEqual({ status: 'ACTIVE', statusReason: null });

    // A reason left on a row by an older version is cleared by a pause and by a resume.
    for (const [from, to] of [['ACTIVE', 'INACTIVE'], ['INACTIVE', 'ACTIVE'], ['INACTIVE', 'INACTIVE']] as const) {
      await ctx.prisma.hotelRoomType.update({ where: { id: roomId }, data: { status: from, statusReason: 'An old reason.' } });
      expect(ok(await as(vendorA).patch(`${url}/status`, { status: to }))).toMatchObject({ status: to, statusReason: null });
      expect(await stored()).toEqual({ status: to, statusReason: null });
    }

    // A refusal that is already saved when the pause arrives wins: 409, and nothing changes.
    ok(await setRoomStatus(hotelId, roomId, { status: 'BLOCKED', reason: 'Not this room.' }));
    const before = await hotelSnapshot(hotelId);
    for (const status of ['ACTIVE', 'INACTIVE']) {
      expectHotelError(await as(vendorA).patch(`${url}/status`, { status }), 409, 'ROOM_NOT_APPROVED');
    }
    expect(await hotelSnapshot(hotelId)).toEqual(before);
    expect(await stored()).toEqual({ status: 'BLOCKED', statusReason: 'Not this room.' });
  });

  test('an admin refuses a room type with a reason; the reason is stored, shown to the vendor and cleared by an approval', async () => {
    const { hotelId, roomId } = await hotelWithRoom({ nameEn: 'Garden Room' });
    await ctx.prisma.notification.deleteMany();

    for (const payload of [{ status: 'BLOCKED' }, { status: 'BLOCKED', reason: '' }, { status: 'BLOCKED', reason: '   ' }]) {
      expectHotelError(await setRoomStatus(hotelId, roomId, payload), 400, 'REASON_REQUIRED');
    }
    expect((await ctx.prisma.hotelRoomType.findUniqueOrThrow({ where: { id: roomId } })).status).toBe('PENDING');
    expect(await vendorNotifications()).toHaveLength(0);

    const refused = ok(await setRoomStatus(hotelId, roomId, { status: 'BLOCKED', reason: 'The photos show another hotel.' }));
    expect(refused).toMatchObject({ status: 'BLOCKED', statusReason: 'The photos show another hotel.', approvedAt: null });
    // The vendor reads the reason in the editor and in the notification.
    expect(ok(await as(vendorA).get(`/vendor/hotels/${hotelId}`)).roomTypes[0]).toMatchObject({ status: 'BLOCKED', statusReason: 'The photos show another hotel.' });
    const notes = await vendorNotifications();
    expect(notes).toHaveLength(1);
    expect(notes[0]).toMatchObject({ type: 'ACTIVITY_REJECTED', link: `/vendor/test-biz/hotels/${hotelId}` });
    expect(notes[0].message).toContain('Garden Room');
    expect(notes[0].message).toContain('The photos show another hotel.');

    expect(await approveRoom(hotelId, roomId)).toMatchObject({ status: 'ACTIVE', statusReason: null });

    for (const payload of [{ status: 'PENDING' }, { status: 'DELETED' }, {}, { status: 'BLOCKED', reason: 'x'.repeat(501) }, { status: 'ACTIVE', approvedAt: null }]) {
      expectInvalid(await setRoomStatus(hotelId, roomId, payload));
    }
  });

  test('a hotel goes live only when stars, both descriptions, the address, the cover photo and a room type on sale are there', async () => {
    const hotel = await addHotel();
    const adminUrl = `/admin/hotels/${hotel.id}`;
    const vendorUrl = `/vendor/hotels/${hotel.id}`;
    const tryLive = () => setHotelStatus(hotel.id, { status: 'ACTIVE' });
    /** The go-live is refused with exactly these codes, and the editor shows the same list. */
    const expectMissing = async (missing: string[]) => {
      expectHotelError(await tryLive(), 409, 'NOT_READY', { missing: missing.join(',') });
      expect(ok(await as(vendorA).get(vendorUrl)).goLive).toEqual({ canGoLive: false, missing });
      expect((await ctx.prisma.activity.findUniqueOrThrow({ where: { id: hotel.id } })).status).toBe('PENDING');
    };

    await expectMissing(['STARS', 'DESCRIPTION', 'ADDRESS', 'PHOTO', 'ROOM_TYPE']);

    ok(await as(admin).patch(adminUrl, { starRating: 4 }));
    await expectMissing(['DESCRIPTION', 'ADDRESS', 'PHOTO', 'ROOM_TYPE']);

    // One description is not enough: both languages are needed.
    ok(await as(vendorA).patch(vendorUrl, { descriptionEn: READY_DETAILS.descriptionEn }));
    await expectMissing(['DESCRIPTION', 'ADDRESS', 'PHOTO', 'ROOM_TYPE']);
    ok(await as(vendorA).patch(vendorUrl, { descriptionAr: READY_DETAILS.descriptionAr }));
    await expectMissing(['ADDRESS', 'PHOTO', 'ROOM_TYPE']);

    ok(await as(vendorA).patch(vendorUrl, { locationAddress: READY_DETAILS.locationAddress }));
    await expectMissing(['PHOTO', 'ROOM_TYPE']);

    // Gallery photos do not replace the cover photo.
    ok(await as(vendorA).patch(vendorUrl, { gallery: ['/uploads/hotels/lobby.webp'] }));
    await expectMissing(['PHOTO', 'ROOM_TYPE']);
    ok(await as(vendorA).patch(vendorUrl, { coverImage: READY_DETAILS.coverImage }));
    await expectMissing(['ROOM_TYPE']);

    // A room type that waits for approval does not count.
    const room = await addRoom(hotel.id);
    const roomUrl = `${vendorUrl}/room-types/${room.id}`;
    await expectMissing(['ROOM_TYPE']);

    // Approved, but with every rate off sale: still nothing to sell.
    await approveRoom(hotel.id, room.id);
    ok(await as(vendorA).patch(roomUrl, { rates: { refundable: { pricePerNight: 500, isActive: false }, nonRefundable: { pricePerNight: 450, isActive: false } } }));
    await expectMissing(['ROOM_TYPE']);

    // Paused by the vendor: the same.
    ok(await as(vendorA).patch(roomUrl, { rates: { refundable: { pricePerNight: 500, isActive: true } } }));
    ok(await as(vendorA).patch(`${roomUrl}/status`, { status: 'INACTIVE' }));
    await expectMissing(['ROOM_TYPE']);

    // Everything is there.
    ok(await as(vendorA).patch(`${roomUrl}/status`, { status: 'ACTIVE' }));
    expect(ok(await as(vendorA).get(vendorUrl)).goLive).toEqual({ canGoLive: true, missing: [] });
    await ctx.prisma.notification.deleteMany();
    const live = ok(await tryLive());
    expect(live).toMatchObject({ status: 'ACTIVE', goLive: { canGoLive: true, missing: [] } });
    expect((await ctx.prisma.activity.findUniqueOrThrow({ where: { id: hotel.id } })).status).toBe('ACTIVE');

    const notes = await vendorNotifications();
    expect(notes).toHaveLength(1);
    expect(notes[0]).toMatchObject({ type: 'ACTIVITY_APPROVED', link: `/vendor/test-biz/hotels/${hotel.id}` });
    expect(notes[0].message).toContain('Pearl Bay Hotel');
    expect(notes[0].message.toLowerCase()).toContain('hotel');
    expect(await adminNotifications()).toHaveLength(0);
  });

  test('an admin switches a hotel off, and refuses one only with a reason the vendor is told', async () => {
    const { hotelId } = await liveHotel();

    expect(ok(await setHotelStatus(hotelId, { status: 'INACTIVE' })).status).toBe('INACTIVE');
    expect(await vendorNotifications()).toHaveLength(0);

    for (const payload of [{ status: 'BLOCKED' }, { status: 'BLOCKED', reason: '  ' }]) {
      expectHotelError(await setHotelStatus(hotelId, payload), 400, 'REASON_REQUIRED');
    }
    expect((await ctx.prisma.activity.findUniqueOrThrow({ where: { id: hotelId } })).status).toBe('INACTIVE');

    expect(ok(await setHotelStatus(hotelId, { status: 'BLOCKED', reason: 'The licence has run out.' })).status).toBe('BLOCKED');
    const notes = await vendorNotifications();
    expect(notes).toHaveLength(1);
    expect(notes[0]).toMatchObject({ type: 'ACTIVITY_REJECTED', link: `/vendor/test-biz/hotels/${hotelId}` });
    expect(notes[0].message).toContain('The licence has run out.');

    // PENDING is where a hotel starts; nobody sets it by hand.
    for (const payload of [{ status: 'PENDING' }, {}, { status: 'ACTIVE', starRating: 5 }]) {
      expectInvalid(await setHotelStatus(hotelId, payload));
    }
    // Back to live: it still has everything it needs.
    expect(ok(await setHotelStatus(hotelId, { status: 'ACTIVE' })).status).toBe('ACTIVE');
  });

  test('the vendor always reads the whole reason of a refusal, however long the names are', async () => {
    // A notification holds 500 characters. A long name gives way, the reason never does.
    const longName = 'Grand '.repeat(33).trim(); // 197 characters
    const hotel = await addHotel({ titleEn: longName });
    const room = await addRoom(hotel.id, { nameEn: 'Suite '.repeat(20).trim() }); // 119 characters
    await ctx.prisma.notification.deleteMany();
    const lastNote = async () => (await vendorNotifications()).at(-1)!;

    // A hotel's reason: 300 characters at most.
    const hotelReason = `${'The licence has run out. '.repeat(12).slice(0, 296)} END`;
    expect(hotelReason).toHaveLength(300);
    expectInvalid(await setHotelStatus(hotel.id, { status: 'BLOCKED', reason: `${hotelReason}!` }), /reason/);
    expect((await ctx.prisma.activity.findUniqueOrThrow({ where: { id: hotel.id } })).status).toBe('PENDING');
    expect(await vendorNotifications()).toHaveLength(0);

    expect(ok(await setHotelStatus(hotel.id, { status: 'BLOCKED', reason: hotelReason })).status).toBe('BLOCKED');
    const hotelNote = await lastNote();
    expect(hotelNote).toMatchObject({ type: 'ACTIVITY_REJECTED', title: 'Hotel not approved' });
    expect(hotelNote.message.endsWith(`Reason: ${hotelReason}`)).toBe(true);
    expect(hotelNote.message).toContain('Your hotel "Grand Grand');
    expect(hotelNote.message.length).toBeLessThanOrEqual(500);

    // A room type's reason: 500 characters at most, and it is kept on the room type too.
    for (const length of [200, 430, 500]) {
      const roomReason = `${'x'.repeat(length - 4)} END`;
      expect(ok(await setRoomStatus(hotel.id, room.id, { status: 'BLOCKED', reason: roomReason }))).toMatchObject({ status: 'BLOCKED', statusReason: roomReason });
      const roomNote = await lastNote();
      expect(roomNote).toMatchObject({ type: 'ACTIVITY_REJECTED', title: 'Room type not approved' });
      expect({ length, whole: roomNote.message.endsWith(roomReason), fits: roomNote.message.length <= 500 }).toEqual({ length, whole: true, fits: true });
    }
    expectInvalid(await setRoomStatus(hotel.id, room.id, { status: 'BLOCKED', reason: 'x'.repeat(501) }), /reason/);
    expect(await vendorNotifications()).toHaveLength(4);
  });

  test('only an admin changes a hotel\'s status: a live hotel stays ACTIVE when its last room type is paused or removed', async () => {
    const { hotelId, roomId } = await liveHotel();
    const vendorUrl = `/vendor/hotels/${hotelId}`;
    const stored = async () => (await ctx.prisma.activity.findUniqueOrThrow({ where: { id: hotelId } })).status;

    ok(await as(vendorA).patch(`${vendorUrl}/room-types/${roomId}/status`, { status: 'INACTIVE' }));
    expect(await stored()).toBe('ACTIVE');
    // The editor still says what is missing, and the hotel row shows nothing on sale.
    expect(ok(await as(vendorA).get(vendorUrl))).toMatchObject({ status: 'ACTIVE', goLive: { canGoLive: false, missing: ['ROOM_TYPE'] } });
    expect((await rowNumbers(hotelId)).pricePerPerson).toBe(0);

    ok(await as(vendorA).delete(`${vendorUrl}/room-types/${roomId}`));
    expect(await stored()).toBe('ACTIVE');
    expect(await rowNumbers(hotelId)).toEqual({ pricePerPerson: 0, capacity: 1 });

    // Once an admin switched it off, it cannot go live again with nothing to sell.
    expect(ok(await setHotelStatus(hotelId, { status: 'INACTIVE' })).status).toBe('INACTIVE');
    expectHotelError(await setHotelStatus(hotelId, { status: 'ACTIVE' }), 409, 'NOT_READY', { missing: 'ROOM_TYPE' });
    expect(await stored()).toBe('INACTIVE');
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// 6. Edits after approval
// ═══════════════════════════════════════════════════════════════════════════

describe('6. edits after approval', () => {
  /** The one notification an edit sent to each admin. */
  async function expectAdminsToldOnce(hotelId: string) {
    for (const who of [admin, secondAdmin]) {
      const notes = await notificationsOf(who.id);
      expect(notes).toHaveLength(1);
      expect(notes[0]).toMatchObject({ type: 'SYSTEM', link: `/admin/hotels/${hotelId}` });
    }
    await ctx.prisma.notification.deleteMany();
  }
  const hotelStatus = async (hotelId: string) => (await ctx.prisma.activity.findUniqueOrThrow({ where: { id: hotelId } })).status;

  test('a vendor text edit on a live hotel goes live at once, keeps it ACTIVE and tells the admins once', async () => {
    const { hotelId } = await liveHotel();
    const saved = ok(await as(vendorA).patch(`/vendor/hotels/${hotelId}`, { descriptionEn: 'Now with a second pool.', titleAr: 'فندق خليج اللؤلؤة الجديد' }));

    expect(saved).toMatchObject({ status: 'ACTIVE', descriptionEn: 'Now with a second pool.', titleAr: 'فندق خليج اللؤلؤة الجديد' });
    expect(await hotelStatus(hotelId)).toBe('ACTIVE');
    await expectAdminsToldOnce(hotelId);
  });

  test('a vendor photo edit on a live hotel keeps it ACTIVE and tells the admins once', async () => {
    const { hotelId } = await liveHotel();

    ok(await as(vendorA).patch(`/vendor/hotels/${hotelId}`, { coverImage: '/uploads/hotels/new-cover.webp' }));
    expect(await hotelStatus(hotelId)).toBe('ACTIVE');
    await expectAdminsToldOnce(hotelId);

    ok(await as(vendorA).patch(`/vendor/hotels/${hotelId}`, { gallery: ['/uploads/hotels/lobby.webp', '/uploads/hotels/pool.webp'] }));
    expect(await hotelStatus(hotelId)).toBe('ACTIVE');
    await expectAdminsToldOnce(hotelId);
  });

  test('every other field a guest sees is reported too, one notification per save', async () => {
    const wakra = await addCity('Al Wakrah');
    const pearl = await addArea(seed.city.id, 'The Pearl');
    const { hotelId, roomId } = await liveHotel();

    const hotelEdits: Json[] = [
      { titleEn: 'Pearl Bay Grand Hotel' }, { descriptionAr: 'وصف جديد للفندق.' }, { amenities: ['WIFI', 'GYM'] },
      { locationAddress: 'Marina Walk, The Pearl' }, { locationLat: 25.4 }, { locationLng: 51.6 },
      { areaId: pearl.id }, { cityId: wakra.id }, { checkInTime: '16:00' }, { checkOutTime: '11:00' },
      // Several fields in one save are still one notification.
      { titleEn: 'Pearl Bay Palace', descriptionEn: 'A new text.', checkInTime: '13:00' },
    ];
    for (const payload of hotelEdits) {
      ok(await as(vendorA).patch(`/vendor/hotels/${hotelId}`, payload));
      expect({ payload, status: await hotelStatus(hotelId) }).toEqual({ payload, status: 'ACTIVE' });
      await expectAdminsToldOnce(hotelId);
    }

    const roomEdits: Json[] = [
      { nameEn: 'Deluxe King Sea View' }, { nameAr: 'ديلوكس كينغ بحري' }, { descriptionEn: 'A new room text.' }, { descriptionAr: 'نص جديد.' },
      { photos: ['/uploads/rooms/deluxe-1.webp', '/uploads/rooms/deluxe-2.webp'] }, { bedType: 'QUEEN' }, { sizeSqm: 45 },
      { maxExtraBeds: 2 }, { maxAdults: 4 }, { baseAdults: 3 }, { maxKids: 1 },
    ];
    for (const payload of roomEdits) {
      const saved = ok(await as(vendorA).patch(`/vendor/hotels/${hotelId}/room-types/${roomId}`, payload));
      expect({ payload, status: saved.status }).toEqual({ payload, status: 'ACTIVE' });
      await expectAdminsToldOnce(hotelId);
    }
    expect(await hotelStatus(hotelId)).toBe('ACTIVE');
  });

  test('prices, room counts, minimum nights, the kids policy, breakfast, extra beds and the calendar are not reported', async () => {
    const { hotelId, roomId } = await liveHotel();
    const second = await addRoom(hotelId, { nameEn: 'Second Room' });
    await approveRoom(hotelId, second.id);
    await ctx.prisma.notification.deleteMany();
    const hotelUrl = `/vendor/hotels/${hotelId}`;
    const roomUrl = `${hotelUrl}/room-types/${roomId}`;

    const quiet: [string, () => request.Test, number][] = [
      ['price', () => as(vendorA).patch(roomUrl, { rates: rates(555, 444) }), 200],
      ['rate off sale', () => as(vendorA).patch(roomUrl, { rates: { refundable: { pricePerNight: 555, isActive: false } } }), 200],
      ['room count', () => as(vendorA).patch(roomUrl, { totalRooms: 25 }), 200],
      ['minimum nights', () => as(vendorA).patch(roomUrl, { minNights: 3 }), 200],
      ['kids policy', () => as(vendorA).patch(hotelUrl, { kidsFreeUnderAge: 12, freeKidsDontCount: true }), 200],
      ['breakfast', () => as(vendorA).patch(hotelUrl, { breakfastPrice: 60 }), 200],
      ['no breakfast', () => as(vendorA).patch(hotelUrl, { breakfastPrice: null }), 200],
      ['extra bed', () => as(vendorA).patch(hotelUrl, { extraBedPrice: 150 }), 200],
      ['free cancellation', () => as(vendorA).patch(hotelUrl, { freeCancelHours: 72 }), 200],
      ['order', () => as(vendorA).put(`${hotelUrl}/room-types/order`, { ids: [second.id, roomId] }), 200],
      ['pause', () => as(vendorA).patch(`${roomUrl}/status`, { status: 'INACTIVE' }), 200],
      ['resume', () => as(vendorA).patch(`${roomUrl}/status`, { status: 'ACTIVE' }), 200],
      ['date price', () => as(vendorA).put(`${roomUrl}/date-prices`, { dates: [qatarDay(7)], nonRefundablePrice: 700, minNights: 2 }), 200],
      ['block', () => as(vendorA).post(`${roomUrl}/blocks`, { startDate: qatarDay(9), endDate: qatarDay(10) }), 201],
      // The values that are already saved, sent again: nothing changed.
      ['same text again', () => as(vendorA).patch(hotelUrl, { descriptionEn: READY_DETAILS.descriptionEn, coverImage: READY_DETAILS.coverImage, gallery: [], amenities: [] }), 200],
      ['same room again', () => as(vendorA).patch(roomUrl, { nameEn: 'Deluxe King', photos: ['/uploads/rooms/deluxe-1.webp'], bedType: 'KING', sizeSqm: 42, maxKids: 2 }), 200],
    ];
    for (const [what, edit, status] of quiet) {
      const res = await edit();
      expect({ what, status: res.status }).toEqual({ what, status });
      expect({ what, told: (await adminNotifications()).length + (await notificationsOf(secondAdmin.id)).length }).toEqual({ what, told: 0 });
    }
    expect(await hotelStatus(hotelId)).toBe('ACTIVE');
    expect(ok(await as(vendorA).get(hotelUrl)).roomTypes.map((room: Json) => room.status)).toEqual(['ACTIVE', 'ACTIVE']);
  });

  test('an admin edit is never reported to the admins', async () => {
    const { hotelId, roomId } = await liveHotel();

    ok(await as(admin).patch(`/admin/hotels/${hotelId}`, { titleEn: 'Pearl Bay Grand', descriptionEn: 'Edited by the office.', coverImage: '/uploads/hotels/office.webp', starRating: 5 }));
    ok(await as(admin).patch(`/admin/hotels/${hotelId}/room-types/${roomId}`, { nameEn: 'Office Room', photos: [], bedType: 'TWIN' }));
    ok(await as(admin).patch(`/admin/hotels/${hotelId}/commission`, { commissionPct: 9 }));

    expect(await adminNotifications()).toHaveLength(0);
    expect(await notificationsOf(secondAdmin.id)).toHaveLength(0);
    expect(await hotelStatus(hotelId)).toBe('ACTIVE');
    expect((await ctx.prisma.hotelRoomType.findUniqueOrThrow({ where: { id: roomId } })).status).toBe('ACTIVE');
  });

  test('a vendor edit of a refused room type sends it back to PENDING and tells the admins; the reason stays', async () => {
    const { hotelId, roomId } = await liveHotel();
    ok(await setRoomStatus(hotelId, roomId, { status: 'BLOCKED', reason: 'The photos show another hotel.' }));
    await ctx.prisma.notification.deleteMany();
    const url = `/vendor/hotels/${hotelId}/room-types/${roomId}`;

    // What is not a save of the room type leaves it refused: an empty save, the calendar, the order, a refused save.
    const stays: [string, () => request.Test, number][] = [
      ['nothing sent', () => as(vendorA).patch(url, {}), 200],
      ['no rate named', () => as(vendorA).patch(url, { rates: {} }), 200],
      ['date price', () => as(vendorA).put(`${url}/date-prices`, { dates: [qatarDay(7)], minNights: 2 }), 200],
      ['closed nights', () => as(vendorA).post(`${url}/blocks`, { startDate: qatarDay(9), endDate: qatarDay(10) }), 201],
      ['order', () => as(vendorA).put(`/vendor/hotels/${hotelId}/room-types/order`, { ids: [roomId] }), 200],
      ['a save that is refused', () => as(vendorA).patch(url, { maxAdults: 9 }), 400],
      ['a save of the hotel', () => as(vendorA).patch(`/vendor/hotels/${hotelId}`, { breakfastPrice: 40 }), 200],
    ];
    for (const [what, act, status] of stays) {
      expect({ what, status: (await act()).status }).toEqual({ what, status });
      expect({ what, status: (await ctx.prisma.hotelRoomType.findUniqueOrThrow({ where: { id: roomId } })).status }).toEqual({ what, status: 'BLOCKED' });
      expect({ what, told: (await adminNotifications()).length }).toEqual({ what, told: 0 });
    }

    // ANY save of the room type by its vendor sends it back for review: a new price is enough.
    const priced = ok(await as(vendorA).patch(url, { rates: rates(480, 430) }));
    expect(priced).toMatchObject({ status: 'PENDING', statusReason: 'The photos show another hotel.' });
    const [note] = await adminNotifications();
    expect(note).toMatchObject({ title: 'Room type to review again' });
    // No field a guest sees changed, so the note names none.
    expect(note.message).toBe('The vendor edited the refused room type "Deluxe King" of the hotel "Pearl Bay Hotel". It is waiting for review again.');
    await expectAdminsToldOnce(hotelId);
    // Waiting again: it is not on sale and the vendor cannot switch it on.
    expect((await rowNumbers(hotelId)).pricePerPerson).toBe(0);
    expectHotelError(await as(vendorA).patch(`${url}/status`, { status: 'ACTIVE' }), 409, 'ROOM_NOT_APPROVED');
    // The admins were told at the change. More saves while it waits tell nobody.
    expect(ok(await as(vendorA).patch(url, { totalRooms: 9, minNights: 2 }))).toMatchObject({ status: 'PENDING', statusReason: 'The photos show another hotel.' });
    expect(await adminNotifications()).toHaveLength(0);

    // The same for the room count, for values that are saved already, and for a photo.
    for (const [payload, named] of [[{ totalRooms: 8 }, ''], [{ nameEn: 'Deluxe King', bedType: 'KING' }, ''], [{ photos: ['/uploads/rooms/real-room.webp'] }, ' (photos)']] as [Json, string][]) {
      ok(await setRoomStatus(hotelId, roomId, { status: 'BLOCKED', reason: 'The photos show another hotel.' }));
      await ctx.prisma.notification.deleteMany();
      expect(ok(await as(vendorA).patch(url, payload))).toMatchObject({ status: 'PENDING', statusReason: 'The photos show another hotel.', ...payload });
      expect((await adminNotifications())[0].message).toBe(`The vendor edited the refused room type "Deluxe King" of the hotel "Pearl Bay Hotel"${named}. It is waiting for review again.`);
      await expectAdminsToldOnce(hotelId);
    }

    // An admin's own edit of a refused room type leaves the decision as it is.
    ok(await setRoomStatus(hotelId, roomId, { status: 'BLOCKED', reason: 'Still the wrong photos.' }));
    await ctx.prisma.notification.deleteMany();
    expect(ok(await as(admin).patch(`/admin/hotels/${hotelId}/room-types/${roomId}`, { nameEn: 'Renamed By Office' }))).toMatchObject({ status: 'BLOCKED' });
    expect(await adminNotifications()).toHaveLength(0);
  });

  test('a vendor edit of a refused hotel sends the hotel back to PENDING and tells the admins', async () => {
    const { hotelId, roomId } = await liveHotel();
    ok(await setHotelStatus(hotelId, { status: 'BLOCKED', reason: 'The address is wrong.' }));
    await ctx.prisma.notification.deleteMany();

    const hotelUrl = `/vendor/hotels/${hotelId}`;
    const roomUrl = `${hotelUrl}/room-types/${roomId}`;
    const refuse = async () => {
      ok(await setHotelStatus(hotelId, { status: 'BLOCKED', reason: 'The address is wrong.' }));
      await ctx.prisma.notification.deleteMany();
    };

    // What is not a save of the hotel's details or of a room type leaves it refused.
    const stays: [string, () => request.Test, number][] = [
      ['nothing sent', () => as(vendorA).patch(hotelUrl, {}), 200],
      ['a save that is refused', () => as(vendorA).patch(hotelUrl, { gallery: Array.from({ length: 10 }, (_, i) => `/uploads/hotels/p-${i}.webp`) }), 400],
      ['a field that is not the vendor\'s', () => as(vendorA).patch(hotelUrl, { starRating: 5 }), 400],
      ['a room type edit with nothing sent', () => as(vendorA).patch(roomUrl, {}), 200],
      ['a room type edit that is refused', () => as(vendorA).patch(roomUrl, { totalRooms: 0 }), 400],
      ['an admin room type edit', () => as(admin).patch(`/admin/hotels/${hotelId}/room-types/${roomId}`, { totalRooms: 7 }), 200],
      ['date price', () => as(vendorA).put(`${roomUrl}/date-prices`, { dates: [qatarDay(7)], minNights: 2 }), 200],
      ['closed nights', () => as(vendorA).post(`${roomUrl}/blocks`, { startDate: qatarDay(9), endDate: qatarDay(10) }), 201],
      ['order', () => as(vendorA).put(`${hotelUrl}/room-types/order`, { ids: [roomId] }), 200],
      ['pause', () => as(vendorA).patch(`${roomUrl}/status`, { status: 'INACTIVE' }), 200],
      ['an admin edit', () => as(admin).patch(`/admin/hotels/${hotelId}`, { descriptionEn: 'Edited by the office.' }), 200],
    ];
    for (const [what, act, status] of stays) {
      expect({ what, status: (await act()).status }).toEqual({ what, status });
      expect({ what, status: await hotelStatus(hotelId) }).toEqual({ what, status: 'BLOCKED' });
      expect({ what, told: (await adminNotifications()).length + (await notificationsOf(secondAdmin.id)).length }).toEqual({ what, told: 0 });
    }

    // ANY save of the details by the vendor sends the hotel back for review: the breakfast price is enough.
    expect(ok(await as(vendorA).patch(hotelUrl, { breakfastPrice: 55 })).status).toBe('PENDING');
    expect(await hotelStatus(hotelId)).toBe('PENDING');
    const [note] = await adminNotifications();
    expect(note).toMatchObject({ title: 'Hotel to review again' });
    // No field a guest sees changed, so the note names none.
    expect(note.message).toBe('The vendor edited the blocked hotel "Pearl Bay Hotel". It is waiting for review again.');
    await expectAdminsToldOnce(hotelId);
    // The admins were told at the change. More saves while it waits tell nobody.
    expect(ok(await as(vendorA).patch(hotelUrl, { locationAddress: 'Marina Walk 12, The Pearl' })).status).toBe('PENDING');
    expect(await adminNotifications()).toHaveLength(0);

    // A field a guest sees is named in the note. Values that are saved already are a save too.
    await refuse();
    expect(ok(await as(vendorA).patch(hotelUrl, { locationAddress: 'Marina Walk 14, The Pearl', kidsFreeUnderAge: 6 })).status).toBe('PENDING');
    expect((await adminNotifications())[0].message).toBe('The vendor edited the blocked hotel "Pearl Bay Hotel" (address). It is waiting for review again.');
    await expectAdminsToldOnce(hotelId);
    await refuse();
    expect(ok(await as(vendorA).patch(hotelUrl, { titleEn: 'Pearl Bay Hotel' })).status).toBe('PENDING');
    await expectAdminsToldOnce(hotelId);
  });

  test('a vendor who changes, adds or removes a room type of a refused hotel sends the hotel back for review', async () => {
    const { hotelId, roomId } = await liveHotel();
    const roomsUrl = `/vendor/hotels/${hotelId}/room-types`;
    const refuse = async () => {
      ok(await setHotelStatus(hotelId, { status: 'BLOCKED', reason: 'The room photos are not of this hotel.' }));
      await ctx.prisma.notification.deleteMany();
    };
    const hotelNote = { title: 'Hotel to review again', message: 'The vendor edited the blocked hotel "Pearl Bay Hotel". It is waiting for review again.' };

    // A price is enough: the reason may have been about a room, and the vendor was told to change it and save.
    await refuse();
    expect(ok(await as(vendorA).patch(`${roomsUrl}/${roomId}`, { rates: rates(480, 430) })).status).toBe('ACTIVE');
    expect(await hotelStatus(hotelId)).toBe('PENDING');
    expect((await adminNotifications())[0]).toMatchObject(hotelNote);
    await expectAdminsToldOnce(hotelId);
    // While it waits, more saves tell nobody.
    ok(await as(vendorA).patch(`${roomsUrl}/${roomId}`, { totalRooms: 9 }));
    expect(await adminNotifications()).toHaveLength(0);

    // A new room type: the admins hear about the room type and about the hotel.
    await refuse();
    const added = await addRoom(hotelId, { nameEn: 'Garden Twin', nameAr: 'غرفة توأم على الحديقة' });
    expect(await hotelStatus(hotelId)).toBe('PENDING');
    expect((await adminNotifications()).map((n) => n.title).sort()).toEqual(['Hotel to review again', 'New room type to review']);
    await ctx.prisma.notification.deleteMany();

    // A removed room type.
    await refuse();
    ok(await as(vendorA).delete(`${roomsUrl}/${added.id}`));
    expect(await hotelStatus(hotelId)).toBe('PENDING');
    expect((await adminNotifications())[0]).toMatchObject(hotelNote);
    await expectAdminsToldOnce(hotelId);

    // An admin's own room type changes never resubmit the hotel.
    await refuse();
    ok(await as(admin).patch(`/admin/hotels/${hotelId}/room-types/${roomId}`, { totalRooms: 6 }));
    const byAdmin = await addRoom(hotelId, { nameEn: 'Office Room', nameAr: 'غرفة المكتب' }, admin);
    ok(await as(admin).delete(`/admin/hotels/${hotelId}/room-types/${byAdmin.id}`));
    expect(await hotelStatus(hotelId)).toBe('BLOCKED');
    expect(await adminNotifications()).toHaveLength(0);

    // A hotel that is not refused is left as it is.
    ok(await setHotelStatus(hotelId, { status: 'INACTIVE' }));
    ok(await as(vendorA).patch(`${roomsUrl}/${roomId}`, { totalRooms: 8 }));
    expect(await hotelStatus(hotelId)).toBe('INACTIVE');
  });

  test('values that are already saved are not a change, in whatever form they are sent again', async () => {
    const pearl = await addArea(seed.city.id, 'The Pearl');
    const { hotelId } = await liveHotel();
    const hotelUrl = `/vendor/hotels/${hotelId}`;
    const gallery = ['/uploads/hotels/lobby.webp', '/uploads/hotels/pool.webp'];
    const filled = { amenities: ['POOL', 'WIFI', 'GYM'], gallery, areaId: pearl.id, locationLat: 25.37, locationLng: 51.55, checkInTime: '14:00', checkOutTime: '11:00' };
    const saved = ok(await as(vendorA).patch(hotelUrl, filled));
    await expectAdminsToldOnce(hotelId);

    const again: Json[] = [
      // Amenities are a set: the answer lists them in one fixed order, whatever order was sent.
      { amenities: ['GYM', 'POOL', 'WIFI'] }, { amenities: saved.hotel.amenities },
      { locationLat: 25.37, locationLng: 51.55 }, { checkInTime: '14:00', checkOutTime: '11:00' },
      { cityId: seed.city.id }, { cityId: seed.city.id, areaId: pearl.id }, { gallery },
      { titleEn: 'Pearl Bay Hotel', titleAr: 'فندق خليج اللؤلؤة', locationAddress: READY_DETAILS.locationAddress }, filled,
    ];
    for (const payload of again) {
      const after = ok(await as(vendorA).patch(hotelUrl, payload));
      expect({ payload, hotel: after.hotel, gallery: after.gallery }).toEqual({ payload, hotel: saved.hotel, gallery });
      expect({ payload, told: (await adminNotifications()).length + (await notificationsOf(secondAdmin.id)).length }).toEqual({ payload, told: 0 });
    }

    // The order of the photos is what a guest sees: a new order is a change.
    ok(await as(vendorA).patch(hotelUrl, { gallery: [...gallery].reverse() }));
    await expectAdminsToldOnce(hotelId);
  });

  test('edits before the first approval tell nobody; an approved room type the vendor paused is still reported', async () => {
    const { hotelId, roomId } = await hotelWithRoom();
    const roomUrl = `/vendor/hotels/${hotelId}/room-types/${roomId}`;
    await ctx.prisma.notification.deleteMany();

    // The hotel and the room type both wait for an admin, who will read them anyway.
    ok(await as(vendorA).patch(`/vendor/hotels/${hotelId}`, { titleEn: 'Pearl Bay Resort', descriptionEn: 'A first text.', coverImage: '/uploads/hotels/first.webp' }));
    expect(ok(await as(vendorA).patch(roomUrl, { nameEn: 'Deluxe King Sea View', photos: ['/uploads/rooms/first.webp'] })).status).toBe('PENDING');
    expect(await hotelStatus(hotelId)).toBe('PENDING');
    expect(await adminNotifications()).toHaveLength(0);
    expect(await notificationsOf(secondAdmin.id)).toHaveLength(0);

    // Approved once, then paused by the vendor: it can go back on sale with no review, so the admins hear.
    await approveRoom(hotelId, roomId);
    ok(await as(vendorA).patch(`${roomUrl}/status`, { status: 'INACTIVE' }));
    await ctx.prisma.notification.deleteMany();
    expect(ok(await as(vendorA).patch(roomUrl, { descriptionEn: 'A new room text.' })).status).toBe('INACTIVE');
    await expectAdminsToldOnce(hotelId);
  });

  test('a live hotel keeps what it needed to go live: emptying one of those fields is refused (HOTEL.NOT_READY)', async () => {
    // The contract asks for these fields when a hotel goes live. This is the
    // module's own rule on top of it: a live hotel cannot lose them later.
    const { hotelId } = await liveHotel();
    const before = await hotelSnapshot(hotelId);

    const refused: [Actor, string, Json, string][] = [
      [vendorA, '/vendor/hotels', { descriptionEn: '' }, 'DESCRIPTION'],
      [vendorA, '/vendor/hotels', { descriptionAr: '   ' }, 'DESCRIPTION'],
      [vendorA, '/vendor/hotels', { locationAddress: '' }, 'ADDRESS'],
      [vendorA, '/vendor/hotels', { coverImage: null }, 'PHOTO'],
      [admin, '/admin/hotels', { starRating: null }, 'STARS'],
      [admin, '/admin/hotels', { coverImage: null, descriptionEn: '', titleEn: 'Pearl Bay Grand' }, 'DESCRIPTION,PHOTO'],
    ];
    for (const [who, base, payload, missing] of refused) {
      expectHotelError(await as(who).patch(`${base}/${hotelId}`, payload), 409, 'NOT_READY', { missing });
    }
    expect(await hotelSnapshot(hotelId)).toEqual(before);
    expect(await adminNotifications()).toHaveLength(0);

    // Switched off by an admin, the same fields may be emptied, and the editor says what is missing.
    ok(await setHotelStatus(hotelId, { status: 'INACTIVE' }));
    const emptied = ok(await as(vendorA).patch(`/vendor/hotels/${hotelId}`, { coverImage: null, descriptionEn: '' }));
    expect(emptied).toMatchObject({ status: 'INACTIVE', coverImage: null, descriptionEn: '', goLive: { canGoLive: false, missing: ['DESCRIPTION', 'PHOTO'] } });
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// 7. Prices on chosen dates
// ═══════════════════════════════════════════════════════════════════════════

describe('7. date prices', () => {
  let hotelId: string;
  let roomId: string;
  let url: string;
  const range = (from: string, to: string) => `${url}?from=${from}&to=${to}`;
  const rowCount = () => ctx.prisma.hotelRoomDatePrice.count({ where: { roomTypeId: roomId } });

  beforeEach(async () => {
    ({ hotelId, roomId } = await hotelWithRoom());
    url = `/vendor/hotels/${hotelId}/room-types/${roomId}/date-prices`;
  });

  test('set for several dates, then read back by range', async () => {
    const [d1, d2, d3] = [qatarDay(10), qatarDay(11), qatarDay(40)];
    // Sent out of order and with today in it: the answer is in date order.
    const saved = ok(await as(vendorA).put(url, { dates: [d3, d1, d2, qatarDay(0)], refundablePrice: 800, nonRefundablePrice: 720.5, minNights: 3 }));
    const row = (date: string) => ({ date, refundablePrice: '800.00', nonRefundablePrice: '720.50', minNights: 3 });
    expect(saved).toEqual([row(qatarDay(0)), row(d1), row(d2), row(d3)]);
    expect(await rowCount()).toBe(4);

    expect(ok(await as(vendorA).get(range(qatarDay(0), qatarDay(60))))).toEqual(saved);
    expect(ok(await as(vendorA).get(range(d1, d2)))).toEqual([row(d1), row(d2)]);
    expect(ok(await as(vendorA).get(range(d2, d2)))).toEqual([row(d2)]);
    expect(ok(await as(vendorA).get(range(qatarDay(12), qatarDay(39))))).toEqual([]);
    // The admin reads the same rows on the admin route.
    expect(ok(await as(admin).get(`/admin/hotels/${hotelId}/room-types/${roomId}/date-prices?from=${d1}&to=${d2}`))).toEqual([row(d1), row(d2)]);

    // A price on a date is not the hotel's usual lowest price.
    await approveRoom(hotelId, roomId);
    ok(await as(vendorA).put(url, { dates: [d1], nonRefundablePrice: 99 }));
    expect((await rowNumbers(hotelId)).pricePerPerson).toBe(450);
  });

  test('a partial update changes only what is sent; null clears one value; a row with nothing left is deleted', async () => {
    const [d1, d2] = [qatarDay(10), qatarDay(11)];
    ok(await as(vendorA).put(url, { dates: [d1, d2], refundablePrice: 800, nonRefundablePrice: 720 }));

    // Only the minimum stay: the prices stay.
    expect(ok(await as(vendorA).put(url, { dates: [d1], minNights: 4 }))).toEqual([
      { date: d1, refundablePrice: '800.00', nonRefundablePrice: '720.00', minNights: 4 },
    ]);
    // null clears that value and nothing else.
    expect(ok(await as(vendorA).put(url, { dates: [d1], refundablePrice: null }))).toEqual([
      { date: d1, refundablePrice: null, nonRefundablePrice: '720.00', minNights: 4 },
    ]);
    expect(ok(await as(vendorA).put(url, { dates: [d1], nonRefundablePrice: null, minNights: 5 }))).toEqual([
      { date: d1, refundablePrice: null, nonRefundablePrice: null, minNights: 5 },
    ]);
    expect(ok(await as(vendorA).get(range(d1, d2)))).toEqual([
      { date: d1, refundablePrice: null, nonRefundablePrice: null, minNights: 5 },
      { date: d2, refundablePrice: '800.00', nonRefundablePrice: '720.00', minNights: null },
    ]);

    // The last value goes: the row goes. The answer holds the rows those dates still have.
    expect(ok(await as(vendorA).put(url, { dates: [d1], minNights: null }))).toEqual([]);
    expect(await rowCount()).toBe(1);
    expect(ok(await as(vendorA).put(url, { dates: [d1, d2], refundablePrice: null, nonRefundablePrice: null, minNights: null }))).toEqual([]);
    expect(await rowCount()).toBe(0);

    // Clearing a date that has no row adds none. A date gets one row at most.
    expect(ok(await as(vendorA).put(url, { dates: [d1], refundablePrice: null }))).toEqual([]);
    ok(await as(vendorA).put(url, { dates: [d1], refundablePrice: 810 }));
    ok(await as(vendorA).put(url, { dates: [d1, d2], refundablePrice: 820 }));
    expect(await rowCount()).toBe(2);
  });

  test('refused: a past date, a date too far ahead, a date that does not exist', async () => {
    expectHotelError(await as(vendorA).put(url, { dates: [qatarDay(-1)], refundablePrice: 800 }), 400, 'DATE_IN_PAST');
    // One bad date refuses the whole request.
    expectHotelError(await as(vendorA).put(url, { dates: [qatarDay(5), qatarDay(-30)], refundablePrice: 800 }), 400, 'DATE_IN_PAST');
    expectHotelError(await as(vendorA).put(url, { dates: [qatarDay(HOTEL_LIMITS.maxDaysAhead + 1)], refundablePrice: 800 }), 400, 'DATE_TOO_FAR');
    expect((await as(vendorA).put(url, { dates: ['2031-02-30'], refundablePrice: 800 })).status).toBe(400);
    for (const dates of [['10/01/2031'], ['2031-1-5'], [20310105], 'tomorrow', [], undefined, [null]]) {
      expectInvalid(await as(vendorA).put(url, { dates, refundablePrice: 800 }), /dates|Dates/);
    }
    expect(await rowCount()).toBe(0);

    // Today and the last allowed day are fine.
    ok(await as(vendorA).put(url, { dates: [qatarDay(0), qatarDay(HOTEL_LIMITS.maxDaysAhead)], refundablePrice: 800 }));
    expect(await rowCount()).toBe(2);
  });

  test('refused: more dates than the limit, and the same date twice', async () => {
    const days = (count: number) => Array.from({ length: count }, (_, i) => qatarDay(i + 1));

    expectInvalid(await as(vendorA).put(url, { dates: days(HOTEL_LIMITS.maxDatesPerRequest + 1), minNights: 2 }), /dates/);
    expectInvalid(await as(vendorA).put(url, { dates: [qatarDay(3), qatarDay(4), qatarDay(3)], minNights: 2 }), /dates/);
    expect(await rowCount()).toBe(0);

    expect(ok(await as(vendorA).put(url, { dates: days(HOTEL_LIMITS.maxDatesPerRequest), minNights: 2 }))).toHaveLength(HOTEL_LIMITS.maxDatesPerRequest);
    expect(await rowCount()).toBe(HOTEL_LIMITS.maxDatesPerRequest);
  });

  test('refused: a price for a rate the room type does not have (HOTEL.RATE_MISSING)', async () => {
    const onlyRefundable = await addRoom(hotelId, { nameEn: 'Flexible Only', rates: { refundable: { pricePerNight: 500, isActive: true } } });
    const bare = await addRoom(hotelId, { nameEn: 'No Price Yet', rates: undefined });
    const pricesOf = (id: string) => `/vendor/hotels/${hotelId}/room-types/${id}/date-prices`;
    const dates = [qatarDay(10)];

    expectHotelError(await as(vendorA).put(pricesOf(onlyRefundable.id), { dates, nonRefundablePrice: 400 }), 400, 'RATE_MISSING');
    expectHotelError(await as(vendorA).put(pricesOf(onlyRefundable.id), { dates, refundablePrice: 600, nonRefundablePrice: 400 }), 400, 'RATE_MISSING');
    expectHotelError(await as(vendorA).put(pricesOf(bare.id), { dates, refundablePrice: 600 }), 400, 'RATE_MISSING');
    expectHotelError(await as(admin).put(`/admin/hotels/${hotelId}/room-types/${bare.id}/date-prices`, { dates, nonRefundablePrice: 600 }), 400, 'RATE_MISSING');
    expect(await ctx.prisma.hotelRoomDatePrice.count()).toBe(0);

    // The rate that exists takes a price, and a minimum stay needs no rate at all.
    expect(ok(await as(vendorA).put(pricesOf(onlyRefundable.id), { dates, refundablePrice: 600 }))).toEqual([
      { date: dates[0], refundablePrice: '600.00', nonRefundablePrice: null, minNights: null },
    ]);
    expect(ok(await as(vendorA).put(pricesOf(bare.id), { dates, minNights: 2 }))).toEqual([
      { date: dates[0], refundablePrice: null, nonRefundablePrice: null, minNights: 2 },
    ]);
    // A rate that is off sale still exists, so its price on a date can be set.
    ok(await as(vendorA).patch(`/vendor/hotels/${hotelId}/room-types/${roomId}`, { rates: { nonRefundable: { pricePerNight: 450, isActive: false } } }));
    ok(await as(vendorA).put(url, { dates, nonRefundablePrice: 300 }));
  });

  test('refused: a body with nothing to set (HOTEL.NOTHING_TO_SET), and prices or nights out of range', async () => {
    const dates = [qatarDay(10)];
    expectHotelError(await as(vendorA).put(url, { dates }), 400, 'NOTHING_TO_SET');
    expectInvalid(await as(vendorA).put(url, {}), /dates/);

    const bad: Json[] = [
      { refundablePrice: 0 }, { refundablePrice: -5 }, { refundablePrice: 10.999 }, { refundablePrice: '800' }, { refundablePrice: HOTEL_LIMITS.maxPricePerNight + 1 },
      { nonRefundablePrice: 0 }, { nonRefundablePrice: -0.01 }, { nonRefundablePrice: 1.001 }, { refundablePrice: TINY }, { nonRefundablePrice: TINY },
      { minNights: 0 }, { minNights: HOTEL_LIMITS.maxMinNights + 1 }, { minNights: 1.5 }, { minNights: '2' },
      { refundablePrice: 800, price: 800 }, { minNights: 2, roomTypeId: crypto.randomUUID() },
    ];
    for (const values of bad) {
      const res = await as(vendorA).put(url, { dates, ...values });
      expect({ values, status: res.status }).toEqual({ values, status: 400 });
    }
    expect(await rowCount()).toBe(0);

    ok(await as(vendorA).put(url, { dates, refundablePrice: HOTEL_LIMITS.maxPricePerNight, nonRefundablePrice: 0.01, minNights: HOTEL_LIMITS.maxMinNights }));
    expect(await rowCount()).toBe(1);
  });

  test('reading needs both ends of a range that is in order and not too wide', async () => {
    for (const query of ['', `?from=${qatarDay(0)}`, `?to=${qatarDay(5)}`, '?from=today&to=tomorrow', `?from=2031-02-30&to=2031-03-05`]) {
      expect({ query, status: (await as(vendorA).get(`${url}${query}`)).status }).toEqual({ query, status: 400 });
    }
    expect((await as(vendorA).get(range(qatarDay(5), qatarDay(4)))).status).toBe(400);
    // maxCalendarRangeDays days, both ends counted, is the widest read.
    expect((await as(vendorA).get(range(qatarDay(0), qatarDay(HOTEL_LIMITS.maxCalendarRangeDays)))).status).toBe(400);
    expect((await as(vendorA).get(range(qatarDay(0), qatarDay(HOTEL_LIMITS.maxCalendarRangeDays - 1)))).status).toBe(200);
    // Past dates may be read.
    expect(ok(await as(vendorA).get(range(qatarDay(-30), qatarDay(-1))))).toEqual([]);
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// 8. Closed nights
// ═══════════════════════════════════════════════════════════════════════════

describe('8. blocks', () => {
  let hotelId: string;
  let roomId: string;
  let url: string;
  const blockCount = () => ctx.prisma.hotelRoomBlock.count({ where: { roomTypeId: roomId } });

  beforeEach(async () => {
    ({ hotelId, roomId } = await hotelWithRoom({ totalRooms: 10 }));
    url = `/vendor/hotels/${hotelId}/room-types/${roomId}/blocks`;
  });

  test('create: all rooms of the type, or some of them', async () => {
    const all = ok(await as(vendorA).post(url, { startDate: qatarDay(10), endDate: qatarDay(12) }), 201);
    expect(all).toEqual({ id: expect.any(String), startDate: qatarDay(10), endDate: qatarDay(12), rooms: null, note: null, createdAt: expect.any(String) });

    const allAgain = ok(await as(vendorA).post(url, { startDate: qatarDay(0), endDate: qatarDay(0), rooms: null, note: '  Private event  ' }), 201);
    expect(allAgain).toMatchObject({ startDate: qatarDay(0), endDate: qatarDay(0), rooms: null, note: 'Private event' });

    const some = ok(await as(vendorA).post(url, { startDate: qatarDay(20), endDate: qatarDay(25), rooms: 3, note: 'Painting the third floor' }), 201);
    expect(some).toMatchObject({ startDate: qatarDay(20), endDate: qatarDay(25), rooms: 3, note: 'Painting the third floor' });

    // Every room of the type, by number, is allowed too. The admin can close nights as well.
    ok(await as(vendorA).post(url, { startDate: qatarDay(30), endDate: qatarDay(30), rooms: 10 }), 201);
    ok(await as(admin).post(`/admin/hotels/${hotelId}/room-types/${roomId}/blocks`, { startDate: qatarDay(31), endDate: qatarDay(31), rooms: 1 }), 201);
    expect(await blockCount()).toBe(5);

    const stored = await ctx.prisma.hotelRoomBlock.findUniqueOrThrow({ where: { id: some.id } });
    expect(stored).toMatchObject({ roomTypeId: roomId, startDate: dbDate(qatarDay(20)), endDate: dbDate(qatarDay(25)), rooms: 3 });
    // Closed nights change neither the hotel's price nor its capacity.
    expect(await rowNumbers(hotelId)).toEqual({ pricePerPerson: 0, capacity: 50 });
  });

  test('list: by range, and with no range the blocks that are not over yet', async () => {
    // A block that ended last week can only come from the past, so it is written directly.
    const past = await ctx.prisma.hotelRoomBlock.create({ data: { roomTypeId: roomId, startDate: dbDate(qatarDay(-9)), endDate: dbDate(qatarDay(-7)) } });
    const running = await ctx.prisma.hotelRoomBlock.create({ data: { roomTypeId: roomId, startDate: dbDate(qatarDay(-2)), endDate: dbDate(qatarDay(0)), rooms: 2 } });
    const soon = ok(await as(vendorA).post(url, { startDate: qatarDay(10), endDate: qatarDay(12) }), 201);
    const later = ok(await as(vendorA).post(url, { startDate: qatarDay(40), endDate: qatarDay(45), rooms: 4 }), 201);
    const idsOf = async (query = '') => ok(await as(vendorA).get(`${url}${query}`)).map((b: Json) => b.id);

    // No range: everything that ends today or later, first night first.
    expect(await idsOf()).toEqual([running.id, soon.id, later.id]);
    expect(ok(await as(vendorA).get(url))[1]).toEqual(soon);
    expect(ok(await as(admin).get(`/admin/hotels/${hotelId}/room-types/${roomId}/blocks`)).map((b: Json) => b.id)).toEqual([running.id, soon.id, later.id]);

    // A range: every block with at least one night inside it.
    expect(await idsOf(`?from=${qatarDay(12)}&to=${qatarDay(40)}`)).toEqual([soon.id, later.id]);
    expect(await idsOf(`?from=${qatarDay(13)}&to=${qatarDay(39)}`)).toEqual([]);
    expect(await idsOf(`?from=${qatarDay(11)}&to=${qatarDay(11)}`)).toEqual([soon.id]);
    expect(await idsOf(`?from=${qatarDay(-30)}&to=${qatarDay(-7)}`)).toEqual([past.id]);
    expect(await idsOf(`?from=${qatarDay(-30)}&to=${qatarDay(60)}`)).toEqual([past.id, running.id, soon.id, later.id]);

    expect((await as(vendorA).get(`${url}?from=${qatarDay(5)}&to=${qatarDay(4)}`)).status).toBe(400);
    expect((await as(vendorA).get(`${url}?from=soon&to=later`)).status).toBe(400);
    // Half a range is a mistake, not "no range".
    expect((await as(vendorA).get(`${url}?from=${qatarDay(5)}`)).status).toBe(400);
    expect((await as(vendorA).get(`${url}?to=${qatarDay(5)}`)).status).toBe(400);
    // Blocks of another room type are not in this list.
    const otherRoom = await addRoom(hotelId, { nameEn: 'Other Room' });
    expect(ok(await as(vendorA).get(`/vendor/hotels/${hotelId}/room-types/${otherRoom.id}/blocks`))).toEqual([]);
  });

  test('delete', async () => {
    const block = ok(await as(vendorA).post(url, { startDate: qatarDay(10), endDate: qatarDay(12) }), 201);
    const kept = ok(await as(vendorA).post(url, { startDate: qatarDay(20), endDate: qatarDay(22) }), 201);

    expect(ok(await as(vendorA).delete(`${url}/${block.id}`))).toEqual({ success: true });
    expect(ok(await as(vendorA).get(url)).map((b: Json) => b.id)).toEqual([kept.id]);
    expect((await as(vendorA).delete(`${url}/${block.id}`)).status).toBe(404);

    expect(ok(await as(admin).delete(`/admin/hotels/${hotelId}/room-types/${roomId}/blocks/${kept.id}`))).toEqual({ success: true });
    expect(await blockCount()).toBe(0);
  });

  test('refused: more rooms than the room type has (HOTEL.BLOCK_EXCEEDS_ROOMS)', async () => {
    const dates = { startDate: qatarDay(10), endDate: qatarDay(12) };
    expectHotelError(await as(vendorA).post(url, { ...dates, rooms: 11 }), 400, 'BLOCK_EXCEEDS_ROOMS');
    expectHotelError(await as(admin).post(`/admin/hotels/${hotelId}/room-types/${roomId}/blocks`, { ...dates, rooms: 500 }), 400, 'BLOCK_EXCEEDS_ROOMS');
    for (const rooms of [0, -1, 2.5, '3', HOTEL_LIMITS.maxRoomsPerType + 1]) {
      expect({ rooms, status: (await as(vendorA).post(url, { ...dates, rooms })).status }).toEqual({ rooms, status: 400 });
    }
    expect(await blockCount()).toBe(0);

    // Fewer rooms later is allowed; the block that closes more is still read.
    const block = ok(await as(vendorA).post(url, { ...dates, rooms: 8 }), 201);
    expect(ok(await as(vendorA).patch(`/vendor/hotels/${hotelId}/room-types/${roomId}`, { totalRooms: 5 })).totalRooms).toBe(5);
    expect(ok(await as(vendorA).get(url))).toEqual([block]);
    expectHotelError(await as(vendorA).post(url, { startDate: qatarDay(20), endDate: qatarDay(20), rooms: 6 }), 400, 'BLOCK_EXCEEDS_ROOMS');
  });

  test('refused: a first night after the last night, in the past, too far ahead or too long, and a long note', async () => {
    const res = await as(vendorA).post(url, { startDate: qatarDay(12), endDate: qatarDay(10) });
    expect({ status: res.status, code: res.body.errorCode }).toEqual({ status: 400, code: expect.stringMatching(/^HOTEL\./) });

    expectHotelError(await as(vendorA).post(url, { startDate: qatarDay(-1), endDate: qatarDay(3) }), 400, 'DATE_IN_PAST');
    expectHotelError(await as(vendorA).post(url, { startDate: qatarDay(-5), endDate: qatarDay(-3) }), 400, 'DATE_IN_PAST');
    expect((await as(vendorA).post(url, { startDate: qatarDay(HOTEL_LIMITS.maxDaysAhead), endDate: qatarDay(HOTEL_LIMITS.maxDaysAhead + 1) })).status).toBe(400);
    // maxBlockNights nights is the longest block: one more is refused.
    expect((await as(vendorA).post(url, { startDate: qatarDay(1), endDate: qatarDay(1 + HOTEL_LIMITS.maxBlockNights) })).status).toBe(400);

    const dates = { startDate: qatarDay(10), endDate: qatarDay(12) };
    const bad: Json[] = [
      { ...dates, note: 'x'.repeat(201) }, { ...dates, note: 5 }, { startDate: qatarDay(10) }, { endDate: qatarDay(10) }, {},
      { startDate: '10-01-2031', endDate: '12-01-2031' }, { startDate: '2031-02-30', endDate: '2031-03-02' }, { ...dates, roomTypeId: crypto.randomUUID() },
    ];
    for (const payload of bad) {
      expect({ payload, status: (await as(vendorA).post(url, payload)).status }).toEqual({ payload, status: 400 });
    }
    expect(await blockCount()).toBe(0);

    // The edges that are allowed: one night today, the longest block, the last day, a 200 character note.
    ok(await as(vendorA).post(url, { startDate: qatarDay(0), endDate: qatarDay(0), note: 'x'.repeat(200) }), 201);
    ok(await as(vendorA).post(url, { startDate: qatarDay(1), endDate: qatarDay(HOTEL_LIMITS.maxBlockNights) }), 201);
    ok(await as(vendorA).post(url, { startDate: qatarDay(HOTEL_LIMITS.maxDaysAhead), endDate: qatarDay(HOTEL_LIMITS.maxDaysAhead) }), 201);
  });

  test('a block id of another room type or another hotel answers 404 and the block stays', async () => {
    const mine = ok(await as(vendorA).post(url, { startDate: qatarDay(10), endDate: qatarDay(12) }), 201);
    const otherRoom = await addRoom(hotelId, { nameEn: 'Other Room' });
    const otherRoomBlock = ok(await as(vendorA).post(`/vendor/hotels/${hotelId}/room-types/${otherRoom.id}/blocks`, { startDate: qatarDay(10), endDate: qatarDay(12) }), 201);
    const foreign = await addVendor('Second Biz');
    const foreignHotel = await addHotel({ vendorId: foreign.vendor.id, titleEn: 'Desert Rose Inn', titleAr: 'نزل وردة الصحراء' });
    const foreignRoom = await addRoom(foreignHotel.id, {}, admin);
    const foreignBlock = ok(await as(foreign.actor).post(`/vendor/hotels/${foreignHotel.id}/room-types/${foreignRoom.id}/blocks`, { startDate: qatarDay(10), endDate: qatarDay(12) }), 201);

    for (const blockId of [otherRoomBlock.id, foreignBlock.id, crypto.randomUUID()]) {
      expect((await as(vendorA).delete(`${url}/${blockId}`)).status).toBe(404);
      expect((await as(admin).delete(`/admin/hotels/${hotelId}/room-types/${roomId}/blocks/${blockId}`)).status).toBe(404);
    }
    // And the vendor's own block through the other vendor's address.
    expect((await as(foreign.actor).delete(`/vendor/hotels/${foreignHotel.id}/room-types/${foreignRoom.id}/blocks/${mine.id}`)).status).toBe(404);
    expect(await ctx.prisma.hotelRoomBlock.count()).toBe(3);
  });

  test('refused: one more block than a room type may have ahead (HOTEL.TOO_MANY_BLOCKS)', async () => {
    const day = dbDate(qatarDay(50));
    await ctx.prisma.hotelRoomBlock.createMany({
      data: Array.from({ length: HOTEL_LIMITS.maxBlocksPerRoomType - 1 }, () => ({ roomTypeId: roomId, startDate: day, endDate: day, rooms: 1 })),
    });
    // Blocks that are over do not count.
    await ctx.prisma.hotelRoomBlock.create({ data: { roomTypeId: roomId, startDate: dbDate(qatarDay(-9)), endDate: dbDate(qatarDay(-7)) } });

    ok(await as(vendorA).post(url, { startDate: qatarDay(10), endDate: qatarDay(12) }), 201);
    expectHotelError(await as(vendorA).post(url, { startDate: qatarDay(20), endDate: qatarDay(22) }), 409, 'TOO_MANY_BLOCKS');
    expect(await blockCount()).toBe(HOTEL_LIMITS.maxBlocksPerRoomType + 1);
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// 9. Areas
// ═══════════════════════════════════════════════════════════════════════════

describe('9. areas', () => {
  test('an admin adds, lists, edits and deletes areas', async () => {
    const wakra = await addCity('Al Wakrah');
    const westBay = ok(await as(admin).post('/admin/areas', { cityId: seed.city.id, nameEn: 'West Bay', nameAr: 'الخليج الغربي', sortOrder: 2 }), 201);
    expect(westBay).toEqual({ id: expect.any(String), cityId: seed.city.id, nameEn: 'West Bay', nameAr: 'الخليج الغربي', sortOrder: 2, hotelCount: 0 });
    const pearl = await addArea(seed.city.id, 'The Pearl', { sortOrder: 1 });
    const lusail = await addArea(seed.city.id, 'Lusail', { sortOrder: 2 });
    const souq = await addArea(wakra.id, 'Wakrah Souq'); // no sortOrder: 0

    await addHotel({ areaId: pearl.id });
    await addHotel({ areaId: pearl.id });
    const gone = await addHotel({ areaId: lusail.id });
    await ctx.prisma.activity.update({ where: { id: gone.id }, data: { deletedAt: new Date() } });

    // By sortOrder, then by name. hotelCount counts the hotels that still exist.
    const inDoha = ok(await as(admin).get(`/admin/areas?cityId=${seed.city.id}`));
    expect(inDoha.map((a: Json) => [a.nameEn, a.sortOrder, a.hotelCount])).toEqual([['The Pearl', 1, 2], ['Lusail', 2, 0], ['West Bay', 2, 0]]);
    const everywhere = ok(await as(admin).get('/admin/areas'));
    expect(everywhere.map((a: Json) => a.nameEn)).toEqual(['Wakrah Souq', 'The Pearl', 'Lusail', 'West Bay']);
    expect(everywhere[0]).toEqual({ id: souq.id, cityId: wakra.id, nameEn: 'Wakrah Souq', nameAr: 'منطقة', sortOrder: 0, hotelCount: 0 });
    expect((await as(admin).get('/admin/areas?cityId=doha')).status).toBe(400);

    const edited = ok(await as(admin).patch(`/admin/areas/${westBay.id}`, { nameEn: 'West Bay Lagoon', nameAr: 'بحيرة الخليج الغربي', sortOrder: 0 }));
    expect(edited).toMatchObject({ id: westBay.id, cityId: seed.city.id, nameEn: 'West Bay Lagoon', nameAr: 'بحيرة الخليج الغربي', sortOrder: 0 });
    expect(ok(await as(admin).patch(`/admin/areas/${westBay.id}`, { sortOrder: 5 }))).toMatchObject({ nameEn: 'West Bay Lagoon', sortOrder: 5 });
    expect(ok(await as(admin).get(`/admin/areas?cityId=${seed.city.id}`)).map((a: Json) => a.nameEn)).toEqual(['The Pearl', 'Lusail', 'West Bay Lagoon']);

    expect(ok(await as(admin).delete(`/admin/areas/${westBay.id}`))).toEqual({ success: true });
    // An area only a deleted hotel pointed at can go too.
    expect(ok(await as(admin).delete(`/admin/areas/${lusail.id}`))).toEqual({ success: true });
    expect(ok(await as(admin).get(`/admin/areas?cityId=${seed.city.id}`)).map((a: Json) => a.nameEn)).toEqual(['The Pearl']);

    for (const missing of [westBay.id, crypto.randomUUID()]) {
      expect((await as(admin).patch(`/admin/areas/${missing}`, { nameEn: 'Nowhere' })).status).toBe(404);
      expect((await as(admin).delete(`/admin/areas/${missing}`)).status).toBe(404);
    }
  });

  test('an area name is used once per city (HOTEL.AREA_EXISTS)', async () => {
    const wakra = await addCity('Al Wakrah');
    const pearl = await addArea(seed.city.id, 'The Pearl');
    const westBay = await addArea(seed.city.id, 'West Bay');

    expectHotelError(await as(admin).post('/admin/areas', { cityId: seed.city.id, nameEn: 'The Pearl', nameAr: 'اللؤلؤة' }), 409, 'AREA_EXISTS');
    expectHotelError(await as(admin).patch(`/admin/areas/${westBay.id}`, { nameEn: 'The Pearl' }), 409, 'AREA_EXISTS');
    expect(await ctx.prisma.area.count()).toBe(2);
    expect((await ctx.prisma.area.findUniqueOrThrow({ where: { id: westBay.id } })).nameEn).toBe('West Bay');

    // The same name in another city is another area. Saving an area under its own name is fine.
    await addArea(wakra.id, 'The Pearl');
    expect(ok(await as(admin).patch(`/admin/areas/${pearl.id}`, { nameEn: 'The Pearl', sortOrder: 3 }))).toMatchObject({ nameEn: 'The Pearl', sortOrder: 3 });
  });

  test('spaces do not make a new name: a run of spaces is saved as one', async () => {
    const pearl = await addArea(seed.city.id, 'The Pearl');
    const westBay = await addArea(seed.city.id, 'West Bay');

    for (const nameEn of ['West  Bay', 'West     Bay', '  west   BAY  ']) {
      expectHotelError(await as(admin).post('/admin/areas', { cityId: seed.city.id, nameEn, nameAr: 'الخليج الغربي' }), 409, 'AREA_EXISTS');
    }
    expectHotelError(await as(admin).patch(`/admin/areas/${pearl.id}`, { nameEn: 'West  Bay' }), 409, 'AREA_EXISTS');
    expect(await ctx.prisma.area.count()).toBe(2);

    // A new name with spare spaces is saved clean, in both languages.
    const created = ok(await as(admin).post('/admin/areas', { cityId: seed.city.id, nameEn: 'Lusail    Marina', nameAr: 'مارينا   لوسيل' }), 201);
    expect(created).toMatchObject({ nameEn: 'Lusail Marina', nameAr: 'مارينا لوسيل' });
    expect(await ctx.prisma.area.findUniqueOrThrow({ where: { id: created.id } })).toMatchObject({ nameEn: 'Lusail Marina', nameAr: 'مارينا لوسيل' });

    // The same on a rename. An area's own name with spare spaces is still its own name.
    expect(ok(await as(admin).patch(`/admin/areas/${westBay.id}`, { nameEn: 'West   Bay', nameAr: 'الخليج   الغربي' }))).toMatchObject({ nameEn: 'West Bay', nameAr: 'الخليج الغربي' });
    expect(ok(await as(admin).patch(`/admin/areas/${westBay.id}`, { nameEn: 'West  Bay  Lagoon' }))).toMatchObject({ nameEn: 'West Bay Lagoon' });
    expect((await ctx.prisma.area.findMany({ orderBy: { nameEn: 'asc' } })).map((area) => area.nameEn)).toEqual(['Lusail Marina', 'The Pearl', 'West Bay Lagoon']);
  });

  test('the body is checked, the city must exist, and a city holds a limited number of areas', async () => {
    const good = { cityId: seed.city.id, nameEn: 'The Pearl', nameAr: 'اللؤلؤة' };
    const bad: Json[] = [
      { ...good, nameEn: '' }, { ...good, nameAr: undefined }, { ...good, nameEn: 'x'.repeat(HOTEL_LIMITS.areaNameMax + 1) }, { ...good, nameEn: 'Pearl <3' },
      { ...good, cityId: 'doha' }, { nameEn: 'The Pearl', nameAr: 'اللؤلؤة' }, { ...good, sortOrder: -1 }, { ...good, sortOrder: 1.5 }, { ...good, hotelCount: 3 },
    ];
    for (const payload of bad) {
      expect({ payload, status: (await as(admin).post('/admin/areas', payload)).status }).toEqual({ payload, status: 400 });
    }
    expect((await as(admin).post('/admin/areas', { ...good, cityId: crypto.randomUUID() })).status).toBe(404);
    expect(await ctx.prisma.area.count()).toBe(0);

    const area = await addArea(seed.city.id, 'The Pearl');
    for (const payload of [{ nameEn: '' }, { nameAr: null }, { cityId: seed.city.id }, { sortOrder: '1' }]) {
      expect({ payload, status: (await as(admin).patch(`/admin/areas/${area.id}`, payload)).status }).toEqual({ payload, status: 400 });
    }

    await ctx.prisma.area.createMany({
      data: Array.from({ length: HOTEL_LIMITS.maxAreasPerCity - 1 }, (_, i) => ({ cityId: seed.city.id, nameEn: `Area ${i + 1}`, nameAr: 'منطقة' })),
    });
    const res = await as(admin).post('/admin/areas', { cityId: seed.city.id, nameEn: 'One Too Many', nameAr: 'منطقة' });
    expect({ status: res.status, code: res.body.errorCode }).toEqual({ status: 409, code: expect.stringMatching(/^HOTEL\./) });
    expect(await ctx.prisma.area.count()).toBe(HOTEL_LIMITS.maxAreasPerCity);
  });

  test('an area a hotel uses cannot be deleted (HOTEL.AREA_IN_USE)', async () => {
    const pearl = await addArea(seed.city.id, 'The Pearl');
    const hotel = await addHotel({ areaId: pearl.id });

    expectHotelError(await as(admin).delete(`/admin/areas/${pearl.id}`), 409, 'AREA_IN_USE');
    expect(await ctx.prisma.area.count()).toBe(1);
    expect(ok(await as(admin).get(`/admin/hotels/${hotel.id}`)).hotel.areaId).toBe(pearl.id);

    // A hotel that was deleted holds no area: it is not counted and does not stop the delete.
    const lusail = await addArea(seed.city.id, 'Lusail');
    const closed = await addHotel({ areaId: lusail.id, titleEn: 'Closed Hotel' });
    await ctx.prisma.activity.update({ where: { id: closed.id }, data: { deletedAt: new Date() } });
    const listed = ok(await as(admin).get(`/admin/areas?cityId=${seed.city.id}`)).map((area: Json) => [area.nameEn, area.hotelCount]);
    expect(listed).toEqual([['Lusail', 0], ['The Pearl', 1]]);
    expect(ok(await as(admin).delete(`/admin/areas/${lusail.id}`))).toEqual({ success: true });

    // Once the hotel has left the area, it can go.
    ok(await as(vendorA).patch(`/vendor/hotels/${hotel.id}`, { areaId: null }));
    expect(ok(await as(admin).delete(`/admin/areas/${pearl.id}`))).toEqual({ success: true });
    expect(await ctx.prisma.area.count()).toBe(0);
  });

  test('a vendor lists the areas of a city, in order, without the hotel count', async () => {
    const wakra = await addCity('Al Wakrah');
    const oman = await addCountry();
    const muscat = await addCity('Muscat', oman.id);
    const westBay = await addArea(seed.city.id, 'West Bay', { sortOrder: 2 });
    const pearl = await addArea(seed.city.id, 'The Pearl', { sortOrder: 1 });
    await addArea(wakra.id, 'Wakrah Souq');
    await addArea(muscat.id, 'Muttrah');
    await addHotel({ areaId: pearl.id });

    const inDoha = ok(await as(vendorA).get(`/vendor/hotel-areas?cityId=${seed.city.id}`));
    expect(inDoha).toEqual([
      { id: pearl.id, cityId: seed.city.id, nameEn: 'The Pearl', nameAr: 'منطقة', sortOrder: 1 },
      { id: westBay.id, cityId: seed.city.id, nameEn: 'West Bay', nameAr: 'منطقة', sortOrder: 2 },
    ]);
    expect(ok(await as(vendorA).get(`/vendor/hotel-areas?cityId=${wakra.id}`)).map((a: Json) => a.nameEn)).toEqual(['Wakrah Souq']);
    expect(ok(await as(vendorA).get(`/vendor/hotel-areas?cityId=${crypto.randomUUID()}`))).toEqual([]);
    expect((await as(vendorA).get('/vendor/hotel-areas?cityId=doha')).status).toBe(400);
    // No vendor route changes areas.
    expect((await as(vendorA).post('/vendor/hotel-areas', { cityId: seed.city.id, nameEn: 'My Area', nameAr: 'منطقتي' })).status).toBe(404);
    expect((await as(vendorA).delete(`/vendor/hotel-areas/${pearl.id}`)).status).toBe(404);
  });

  test('a hotel\'s area must be in its city, and is cleared when the city changes without a new area', async () => {
    const wakra = await addCity('Al Wakrah');
    const oman = await addCountry();
    const muscat = await addCity('Muscat', oman.id);
    const pearl = await addArea(seed.city.id, 'The Pearl');
    const souq = await addArea(wakra.id, 'Wakrah Souq');
    const hotel = await addHotel();
    const url = `/vendor/hotels/${hotel.id}`;
    const place = async () => {
      const read = ok(await as(vendorA).get(url));
      return { cityId: read.cityId, areaId: read.hotel.areaId, area: read.hotel.area?.nameEn ?? null };
    };

    // An area of another city, and an area that does not exist.
    expectHotelError(await as(vendorA).patch(url, { areaId: souq.id }), 400, 'AREA_NOT_IN_CITY');
    expectHotelError(await as(admin).patch(`/admin/hotels/${hotel.id}`, { areaId: souq.id }), 400, 'AREA_NOT_IN_CITY');
    expectHotelError(await as(vendorA).patch(url, { areaId: crypto.randomUUID() }), 400, 'AREA_NOT_IN_CITY');
    expect(await place()).toEqual({ cityId: seed.city.id, areaId: null, area: null });

    ok(await as(vendorA).patch(url, { areaId: pearl.id }));
    expect(await place()).toEqual({ cityId: seed.city.id, areaId: pearl.id, area: 'The Pearl' });

    // A new city with the old city's area, or with nothing that fits: refused, nothing moves.
    expectHotelError(await as(vendorA).patch(url, { cityId: wakra.id, areaId: pearl.id }), 400, 'AREA_NOT_IN_CITY');
    expectHotelError(await as(vendorA).patch(url, { cityId: muscat.id }), 400, 'CITY_NOT_IN_COUNTRY');
    expectHotelError(await as(admin).patch(`/admin/hotels/${hotel.id}`, { cityId: muscat.id }), 400, 'CITY_NOT_IN_COUNTRY');
    expectHotelError(await as(vendorA).patch(url, { cityId: crypto.randomUUID() }), 400, 'CITY_NOT_IN_COUNTRY');
    expect(await place()).toEqual({ cityId: seed.city.id, areaId: pearl.id, area: 'The Pearl' });

    // The same city sent again keeps the area.
    ok(await as(vendorA).patch(url, { cityId: seed.city.id, titleEn: 'Pearl Bay Hotel' }));
    expect(await place()).toEqual({ cityId: seed.city.id, areaId: pearl.id, area: 'The Pearl' });

    // A new city and no area: the old area is left behind.
    const moved = ok(await as(vendorA).patch(url, { cityId: wakra.id }));
    expect(moved).toMatchObject({ cityId: wakra.id, city: { id: wakra.id, nameEn: 'Al Wakrah' }, hotel: { areaId: null, area: null } });
    expect(await place()).toEqual({ cityId: wakra.id, areaId: null, area: null });

    // A new city together with one of its areas.
    ok(await as(vendorA).patch(url, { cityId: seed.city.id, areaId: pearl.id }));
    expect(await place()).toEqual({ cityId: seed.city.id, areaId: pearl.id, area: 'The Pearl' });
    ok(await as(admin).patch(`/admin/hotels/${hotel.id}`, { cityId: wakra.id, areaId: souq.id }));
    expect(await place()).toEqual({ cityId: wakra.id, areaId: souq.id, area: 'Wakrah Souq' });

    // null takes the hotel out of its area.
    ok(await as(vendorA).patch(url, { areaId: null }));
    expect(await place()).toEqual({ cityId: wakra.id, areaId: null, area: null });
    // The country of the hotel row never changes.
    expect((await ctx.prisma.activity.findUniqueOrThrow({ where: { id: hotel.id } })).countryId).toBe(seed.country.id);
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// 10. The Stays switch
// ═══════════════════════════════════════════════════════════════════════════

describe('10. platform settings: staysEnabled', () => {
  const url = '/admin/settings/platform';

  test('off by default, on a fresh database too', async () => {
    expect(ok(await as(admin).get(url)).staysEnabled).toBe(false);
    // No settings row at all: the first read makes it, still off.
    await ctx.prisma.platformSettings.deleteMany();
    expect(ok(await as(admin).get(url)).staysEnabled).toBe(false);
    expect((await ctx.prisma.platformSettings.findUniqueOrThrow({ where: { id: 'default' } })).staysEnabled).toBe(false);
  });

  test('an admin switches it on and off, and the read returns it', async () => {
    expect(ok(await as(admin).patch(url, { staysEnabled: true })).staysEnabled).toBe(true);
    expect(ok(await as(admin).get(url))).toMatchObject({ staysEnabled: true, platformName: 'Jadwal Test' });

    // Another setting saved on its own leaves the switch alone.
    ok(await as(admin).patch(url, { platformName: 'Jadwal' }));
    expect(ok(await as(admin).get(url))).toMatchObject({ staysEnabled: true, platformName: 'Jadwal' });

    expect(ok(await as(admin).patch(url, { staysEnabled: false })).staysEnabled).toBe(false);
    expect(ok(await as(admin).get(url)).staysEnabled).toBe(false);
  });

  test('only true or false is accepted, an unknown key is still refused, and only an admin may change it', async () => {
    ok(await as(admin).patch(url, { staysEnabled: true }));

    for (const payload of [{ staysEnabled: 'yes' }, { staysEnabled: 1 }, { staysEnabled: 'false' }, { staysEnabled: true, hotelsEnabled: true }, { staysOn: true }, { staysEnabled: false, reviewAskFloor: null }]) {
      const res = await as(admin).patch(url, payload);
      expect({ payload, status: res.status }).toEqual({ payload, status: 400 });
    }
    // null is not "off": it is refused as a wrong value, and never reaches the database.
    for (const payload of [{ staysEnabled: null }, { platformName: 'Jadwal', staysEnabled: null }]) {
      const res = await as(admin).patch(url, payload);
      expect({ payload, status: res.status, about: [res.body.message].flat().join(' | ') }).toEqual({ payload, status: 400, about: expect.stringContaining('staysEnabled') });
    }
    expect(ok(await as(admin).get(url))).toMatchObject({ staysEnabled: true, platformName: 'Jadwal Test' });
    expect((await as(vendorA).patch(url, { staysEnabled: false })).status).toBe(403);
    expect((await as(customer).patch(url, { staysEnabled: false })).status).toBe(403);
    expect((await as(null).patch(url, { staysEnabled: false })).status).toBe(401);
    expect((await as(vendorA).get(url)).status).toBe(403);

    expect(ok(await as(admin).get(url)).staysEnabled).toBe(true);
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// 11. Validation edges
// ═══════════════════════════════════════════════════════════════════════════

describe('11. validation edges', () => {
  test('occupancy: a room cannot hold more adults than the price covers plus its extra beds (HOTEL.ROOM_OCCUPANCY)', async () => {
    const hotel = await addHotel();
    const url = `/vendor/hotels/${hotel.id}/room-types`;

    expectHotelError(await as(vendorA).post(url, roomBody({ baseAdults: 2, maxAdults: 4, maxExtraBeds: 1 })), 400, 'ROOM_OCCUPANCY');
    expectHotelError(await as(vendorA).post(url, roomBody({ baseAdults: 2, maxAdults: 3, maxExtraBeds: 0 })), 400, 'ROOM_OCCUPANCY');
    expectHotelError(await as(admin).post(`/admin/hotels/${hotel.id}/room-types`, roomBody({ baseAdults: 1, maxAdults: 2, maxExtraBeds: 0 })), 400, 'ROOM_OCCUPANCY');
    // The price cannot cover more adults than the room holds.
    expect((await as(vendorA).post(url, roomBody({ baseAdults: 3, maxAdults: 2, maxExtraBeds: 1 }))).status).toBe(400);
    expect(await ctx.prisma.hotelRoomType.count()).toBe(0);

    // Exactly full is fine.
    const room = ok(await as(vendorA).post(url, roomBody({ baseAdults: 2, maxAdults: 4, maxExtraBeds: 2 })), 201);
    const roomUrl = `${url}/${room.id}`;

    // An edit is judged on the room as it would be afterwards.
    expectHotelError(await as(vendorA).patch(roomUrl, { maxExtraBeds: 1 }), 400, 'ROOM_OCCUPANCY');
    expectHotelError(await as(vendorA).patch(roomUrl, { maxAdults: 5 }), 400, 'ROOM_OCCUPANCY');
    expectHotelError(await as(vendorA).patch(roomUrl, { baseAdults: 1 }), 400, 'ROOM_OCCUPANCY');
    expect((await as(vendorA).patch(roomUrl, { baseAdults: 5 })).status).toBe(400);
    expect(await ctx.prisma.hotelRoomType.findUniqueOrThrow({ where: { id: room.id } })).toMatchObject({ baseAdults: 2, maxAdults: 4, maxExtraBeds: 2 });

    expect(ok(await as(vendorA).patch(roomUrl, { maxAdults: 3, maxExtraBeds: 1 }))).toMatchObject({ baseAdults: 2, maxAdults: 3, maxExtraBeds: 1 });
    expect(ok(await as(vendorA).patch(roomUrl, { baseAdults: 3, maxExtraBeds: 0 }))).toMatchObject({ baseAdults: 3, maxAdults: 3, maxExtraBeds: 0 });
  });

  test('photos: a hotel has at most 10 with the cover (HOTEL.TOO_MANY_PHOTOS), a room type at most 10', async () => {
    const { hotelId, roomId } = await hotelWithRoom();
    const photos = (count: number) => Array.from({ length: count }, (_, i) => `/uploads/hotels/photo-${i + 1}.webp`);
    const hotelUrl = `/vendor/hotels/${hotelId}`;

    expectHotelError(await as(vendorA).patch(hotelUrl, { gallery: photos(10) }), 400, 'TOO_MANY_PHOTOS', { max: 10 });
    expectHotelError(await as(admin).patch(`/admin/hotels/${hotelId}`, { coverImage: '/uploads/hotels/cover.webp', gallery: photos(10) }), 400, 'TOO_MANY_PHOTOS');
    expect((await as(vendorA).patch(hotelUrl, { gallery: photos(60) })).status).toBe(400);
    expect((await ctx.prisma.activity.findUniqueOrThrow({ where: { id: hotelId } })).gallery).toEqual([]);

    // Cover + 9 is the most.
    expect(ok(await as(vendorA).patch(hotelUrl, { coverImage: '/uploads/hotels/cover.webp', gallery: photos(9) })).gallery).toHaveLength(9);

    const roomUrl = `${hotelUrl}/room-types/${roomId}`;
    expectInvalid(await as(vendorA).patch(roomUrl, { photos: photos(11) }), /photos/);
    expectInvalid(await as(vendorA).post(`${hotelUrl}/room-types`, roomBody({ photos: photos(11) })), /photos/);
    expect(ok(await as(vendorA).patch(roomUrl, { photos: photos(10) })).photos).toHaveLength(10);

    // A photo is an address: an upload path or an http(s) link.
    for (const photo of ['not a photo', 'ftp://files.example.com/a.webp', '//evil.example.com/a.webp', '', 5]) {
      expect({ photo, status: (await as(vendorA).patch(hotelUrl, { coverImage: photo })).status }).toEqual({ photo, status: 400 });
      expect({ photo, status: (await as(vendorA).patch(hotelUrl, { gallery: [photo] })).status }).toEqual({ photo, status: 400 });
      expect({ photo, status: (await as(vendorA).patch(roomUrl, { photos: [photo] })).status }).toEqual({ photo, status: 400 });
    }
    // null removes the cover photo of a hotel that is not live.
    expect(ok(await as(vendorA).patch(hotelUrl, { coverImage: null })).coverImage).toBeNull();
  });

  test('each photo is stored once: a repeat is dropped, the first one kept, and the cover is not in the gallery', async () => {
    const { hotelId, roomId } = await hotelWithRoom();
    const photo = (name: string) => `/uploads/hotels/${name}.webp`;
    const hotelUrl = `/vendor/hotels/${hotelId}`;
    const storedHotel = async () => {
      const row = await ctx.prisma.activity.findUniqueOrThrow({ where: { id: hotelId } });
      return { coverImage: row.coverImage, gallery: row.gallery };
    };

    // The gallery: no photo twice, and never the cover.
    const first = ok(await as(vendorA).patch(hotelUrl, { coverImage: photo('cover'), gallery: [photo('a'), photo('b'), photo('a'), photo('cover'), photo('c'), photo('b')] }));
    expect({ coverImage: first.coverImage, gallery: first.gallery }).toEqual({ coverImage: photo('cover'), gallery: [photo('a'), photo('b'), photo('c')] });
    expect(await storedHotel()).toEqual({ coverImage: photo('cover'), gallery: [photo('a'), photo('b'), photo('c')] });

    // A gallery photo that becomes the cover leaves the gallery, for the vendor and for the admin.
    expect(ok(await as(vendorA).patch(hotelUrl, { coverImage: photo('b') })).gallery).toEqual([photo('a'), photo('c')]);
    expect(await storedHotel()).toEqual({ coverImage: photo('b'), gallery: [photo('a'), photo('c')] });
    expect(ok(await as(admin).patch(`/admin/hotels/${hotelId}`, { gallery: [photo('b'), photo('d'), photo('d')] })).gallery).toEqual([photo('d')]);
    // A new cover that is not in the gallery leaves the gallery alone.
    expect(ok(await as(vendorA).patch(hotelUrl, { coverImage: photo('e') })).gallery).toEqual([photo('d')]);

    // The limit counts what is kept: the cover and 9 others, however often they are named.
    const nine = Array.from({ length: 9 }, (_, i) => photo(`n-${i + 1}`));
    expect(ok(await as(vendorA).patch(hotelUrl, { gallery: [...nine, ...nine, photo('e')] })).gallery).toEqual(nine);
    expectHotelError(await as(vendorA).patch(hotelUrl, { gallery: [...nine, photo('one-too-many')] }), 400, 'TOO_MANY_PHOTOS', { max: 10 });
    expect(await storedHotel()).toEqual({ coverImage: photo('e'), gallery: nine });

    // A room type: no photo twice, on a new one and on an edit.
    const room = await addRoom(hotelId, { nameEn: 'Twin Room', photos: [photo('r1'), photo('r2'), photo('r1')] });
    expect(room.photos).toEqual([photo('r1'), photo('r2')]);
    const roomUrl = `${hotelUrl}/room-types/${roomId}`;
    expect(ok(await as(vendorA).patch(roomUrl, { photos: [photo('r3'), photo('r3'), photo('r4'), photo('r3')] })).photos).toEqual([photo('r3'), photo('r4')]);
    const ten = Array.from({ length: 10 }, (_, i) => photo(`t-${i + 1}`));
    expect(ok(await as(admin).patch(`/admin/hotels/${hotelId}/room-types/${roomId}`, { photos: [...ten, ten[0], ten[9]] })).photos).toEqual(ten);
    expect((await ctx.prisma.hotelRoomType.findUniqueOrThrow({ where: { id: roomId } })).photos).toEqual(ten);
    expectInvalid(await as(vendorA).patch(roomUrl, { photos: [...ten, photo('one-too-many')] }), /photos/);
  });

  test('amenities come from the fixed list, each once; the bed type comes from its list', async () => {
    const { hotelId, roomId } = await hotelWithRoom();
    const hotelUrl = `/vendor/hotels/${hotelId}`;

    for (const amenities of [['WIFI', 'JACUZZI'], ['wifi'], ['WIFI', 'WIFI'], 'WIFI', [5], [null]]) {
      expectInvalid(await as(vendorA).patch(hotelUrl, { amenities }), /amenities/);
      expectInvalid(await as(admin).patch(`/admin/hotels/${hotelId}`, { amenities }), /amenities/);
    }
    expect((await ctx.prisma.hotelDetails.findUniqueOrThrow({ where: { activityId: hotelId } })).amenities).toEqual([]);
    expect(ok(await as(vendorA).patch(hotelUrl, { amenities: ['RECEPTION_24H', 'WIFI'] })).hotel.amenities.sort()).toEqual(['RECEPTION_24H', 'WIFI']);
    expect(ok(await as(vendorA).patch(hotelUrl, { amenities: [] })).hotel.amenities).toEqual([]);

    for (const bedType of ['WATERBED', 'king', '', null, 5]) {
      expectInvalid(await as(vendorA).post(`${hotelUrl}/room-types`, roomBody({ bedType })), /bedType/);
      expectInvalid(await as(vendorA).patch(`${hotelUrl}/room-types/${roomId}`, { bedType }), /bedType/);
    }
    expect(await ctx.prisma.hotelRoomType.count()).toBe(1);
    for (const bedType of ['KING', 'QUEEN', 'DOUBLE', 'TWIN', 'SINGLE', 'MIXED']) {
      expect(ok(await as(vendorA).patch(`${hotelUrl}/room-types/${roomId}`, { bedType })).bedType).toBe(bedType);
    }
  });

  test('a nightly price is above 0, at most the limit, with at most 2 decimals', async () => {
    const { hotelId, roomId } = await hotelWithRoom();
    const roomsUrl = `/vendor/hotels/${hotelId}/room-types`;
    const before = await hotelSnapshot(hotelId);

    for (const pricePerNight of [0, -1, -0.01, 99.999, 0.001, TINY, HOTEL_LIMITS.maxPricePerNight + 0.01, '500', null]) {
      for (const kind of ['refundable', 'nonRefundable']) {
        const sent = { rates: { [kind]: { pricePerNight, isActive: true } } };
        expect({ sent, status: (await as(vendorA).patch(`${roomsUrl}/${roomId}`, sent)).status }).toEqual({ sent, status: 400 });
        expect({ sent, status: (await as(vendorA).post(roomsUrl, roomBody(sent))).status }).toEqual({ sent, status: 400 });
        expect({ sent, status: (await as(admin).patch(`/admin/hotels/${hotelId}/room-types/${roomId}`, sent)).status }).toEqual({ sent, status: 400 });
      }
    }
    // A rate is a price and an on/off switch, nothing else, and not half of it.
    for (const refundable of [{ pricePerNight: 500 }, { isActive: true }, { pricePerNight: 500, isActive: 'yes' }, { pricePerNight: 500, isActive: true, currency: 'USD' }, 500]) {
      expect({ refundable, status: (await as(vendorA).patch(`${roomsUrl}/${roomId}`, { rates: { refundable } })).status }).toEqual({ refundable, status: 400 });
    }
    expect((await as(vendorA).patch(`${roomsUrl}/${roomId}`, { rates: { halfBoard: { pricePerNight: 500, isActive: true } } })).status).toBe(400);
    // Rates are one object with up to two rate objects in it. A list, a text or null in their place is refused.
    const oneRate = { pricePerNight: 500, isActive: true };
    const wrongShapes: unknown[] = [[], [{ refundable: oneRate }], 'cheap', null, 500, { refundable: [] }, { refundable: [oneRate] }, { nonRefundable: [oneRate, oneRate] }, { refundable: 'cheap' }, { refundable: null }];
    const answers: Json[] = [];
    for (const wrong of wrongShapes) {
      answers.push({
        wrong,
        patch: (await as(vendorA).patch(`${roomsUrl}/${roomId}`, { rates: wrong })).status,
        post: (await as(vendorA).post(roomsUrl, roomBody({ rates: wrong }))).status,
      });
    }
    expect(answers).toEqual(wrongShapes.map((wrong) => ({ wrong, patch: 400, post: 400 })));
    expect(await hotelSnapshot(hotelId)).toEqual(before);

    // The hotel-wide prices follow the same rule; null means "not offered".
    for (const price of [0, -10, 12.345, TINY, HOTEL_LIMITS.maxPricePerNight + 1, '60']) {
      expect({ price, status: (await as(vendorA).patch(`/vendor/hotels/${hotelId}`, { breakfastPrice: price })).status }).toEqual({ price, status: 400 });
      expect({ price, status: (await as(vendorA).patch(`/vendor/hotels/${hotelId}`, { extraBedPrice: price })).status }).toEqual({ price, status: 400 });
    }
    expect(await hotelSnapshot(hotelId)).toEqual(before);

    const saved = ok(await as(vendorA).patch(`${roomsUrl}/${roomId}`, { rates: rates(HOTEL_LIMITS.maxPricePerNight, 0.01) }));
    expect(saved.rates).toEqual({ refundable: { pricePerNight: '1000000.00', isActive: true }, nonRefundable: { pricePerNight: '0.01', isActive: true } });
    expect(ok(await as(vendorA).patch(`/vendor/hotels/${hotelId}`, { breakfastPrice: 0.5, extraBedPrice: HOTEL_LIMITS.maxPricePerNight })).hotel)
      .toMatchObject({ breakfastPrice: '0.50', extraBedPrice: '1000000.00' });
    expect(ok(await as(vendorA).patch(`/vendor/hotels/${hotelId}`, { breakfastPrice: null, extraBedPrice: null })).hotel)
      .toMatchObject({ breakfastPrice: null, extraBedPrice: null });
  });

  test('the 31st room type is refused (HOTEL.TOO_MANY_ROOM_TYPES); removed ones do not count', async () => {
    const hotel = await addHotel();
    const first = await addRoom(hotel.id, { nameEn: 'Room 1' });
    await ctx.prisma.hotelRoomType.createMany({
      data: Array.from({ length: HOTEL_LIMITS.maxRoomTypes - 2 }, (_, i) => ({
        activityId: hotel.id, nameEn: `Room ${i + 2}`, nameAr: 'غرفة', descriptionEn: '', descriptionAr: '', bedType: 'KING', totalRooms: 1, sortOrder: i + 1,
      })),
    });
    const last = await addRoom(hotel.id, { nameEn: 'Room 30' });
    expect(last.sortOrder).toBe(HOTEL_LIMITS.maxRoomTypes - 1);
    expect(ok(await as(vendorA).get(`/vendor/hotels/${hotel.id}`)).roomTypes).toHaveLength(30);

    expectHotelError(await as(vendorA).post(`/vendor/hotels/${hotel.id}/room-types`, roomBody({ nameEn: 'Room 31' })), 409, 'TOO_MANY_ROOM_TYPES');
    expectHotelError(await as(admin).post(`/admin/hotels/${hotel.id}/room-types`, roomBody({ nameEn: 'Room 31' })), 409, 'TOO_MANY_ROOM_TYPES');
    expect(await ctx.prisma.hotelRoomType.count({ where: { activityId: hotel.id } })).toBe(30);

    ok(await as(vendorA).delete(`/vendor/hotels/${hotel.id}/room-types/${first.id}`));
    const again = await addRoom(hotel.id, { nameEn: 'Room 31' });
    // A new room type goes to the end of the list.
    expect(again.sortOrder).toBeGreaterThan(last.sortOrder);
    expect(ok(await as(vendorA).get(`/vendor/hotels/${hotel.id}`)).roomTypes.at(-1).id).toBe(again.id);
  });

  test('room type numbers and texts stay inside their limits', async () => {
    const { hotelId, roomId } = await hotelWithRoom();
    const roomsUrl = `/vendor/hotels/${hotelId}/room-types`;
    const before = await hotelSnapshot(hotelId);

    const bad: Json[] = [
      { nameEn: '' }, { nameEn: 'x'.repeat(HOTEL_LIMITS.nameMax + 1) }, { nameAr: '' }, { nameAr: 'x'.repeat(HOTEL_LIMITS.nameMax + 1) },
      // Only spaces is no name. null is not "leave it as it is".
      { nameEn: '   ' }, { nameAr: '   ' }, { nameEn: null }, { bedType: null }, { photos: null }, { totalRooms: null }, { minNights: null }, { maxKids: null }, { descriptionEn: null },
      { descriptionEn: 'x'.repeat(HOTEL_LIMITS.roomDescriptionMax + 1) }, { descriptionAr: 'x'.repeat(HOTEL_LIMITS.roomDescriptionMax + 1) }, { descriptionEn: 5 },
      { sizeSqm: 0 }, { sizeSqm: 10001 }, { sizeSqm: 20.5 },
      { baseAdults: 0 }, { maxAdults: 0 }, { maxAdults: HOTEL_LIMITS.maxAdultsPerRoom + 1, maxExtraBeds: 5, baseAdults: 6 }, { baseAdults: 1.5 },
      { maxKids: -1 }, { maxKids: HOTEL_LIMITS.maxKidsPerRoom + 1 }, { maxExtraBeds: -1 }, { maxExtraBeds: HOTEL_LIMITS.maxExtraBedsPerRoom + 1 },
      { totalRooms: 0 }, { totalRooms: HOTEL_LIMITS.maxRoomsPerType + 1 }, { totalRooms: 2.5 }, { totalRooms: '10' },
      { minNights: 0 }, { minNights: HOTEL_LIMITS.maxMinNights + 1 },
      { status: 'ACTIVE' }, { approvedAt: new Date().toISOString() }, { sortOrder: 0 }, { statusReason: 'none' }, { deletedAt: null }, { activityId: hotelId },
    ];
    for (const fields of bad) {
      expect({ fields, status: (await as(vendorA).patch(`${roomsUrl}/${roomId}`, fields)).status }).toEqual({ fields, status: 400 });
      expect({ fields, status: (await as(vendorA).post(roomsUrl, roomBody(fields))).status }).toEqual({ fields, status: 400 });
    }
    // A new room type needs its name, bed type, adults and room count.
    for (const missing of ['nameEn', 'nameAr', 'bedType', 'baseAdults', 'maxAdults', 'totalRooms']) {
      expect({ missing, status: (await as(vendorA).post(roomsUrl, roomBody({ [missing]: undefined }))).status }).toEqual({ missing, status: 400 });
    }
    expect(await hotelSnapshot(hotelId)).toEqual(before);

    // The widest room the limits allow, with empty descriptions and no size.
    const widest = {
      nameEn: 'x'.repeat(HOTEL_LIMITS.nameMax), nameAr: 'ع'.repeat(HOTEL_LIMITS.nameMax), descriptionEn: '', descriptionAr: 'ع'.repeat(HOTEL_LIMITS.roomDescriptionMax),
      sizeSqm: null, baseAdults: 5, maxAdults: HOTEL_LIMITS.maxAdultsPerRoom, maxKids: HOTEL_LIMITS.maxKidsPerRoom, maxExtraBeds: HOTEL_LIMITS.maxExtraBedsPerRoom,
      totalRooms: HOTEL_LIMITS.maxRoomsPerType, minNights: HOTEL_LIMITS.maxMinNights,
    };
    expect(ok(await as(vendorA).patch(`${roomsUrl}/${roomId}`, widest))).toMatchObject(widest);
    expect((await rowNumbers(hotelId)).capacity).toBe(1000 * (10 + 10));
  });

  test('hotel details stay inside their limits', async () => {
    const hotel = await addHotel();
    const url = `/vendor/hotels/${hotel.id}`;
    const before = await hotelSnapshot(hotel.id);

    const bad: Json[] = [
      { titleEn: '' }, { titleEn: 'x'.repeat(201) }, { titleAr: '' }, { titleEn: 'Hotel {best}' }, { titleEn: null },
      { descriptionEn: 'x'.repeat(5001) }, { descriptionAr: 'x'.repeat(5001) }, { descriptionEn: null }, { locationAddress: 'x'.repeat(501) }, { locationAddress: null },
      { locationLat: 91 }, { locationLat: -91 }, { locationLng: 181 }, { locationLng: '51.5' }, { locationLat: null },
      { checkInTime: '25:00' }, { checkInTime: '3pm' }, { checkOutTime: '12:60' }, { checkOutTime: '9:00' },
      { kidsFreeUnderAge: -1 }, { kidsFreeUnderAge: HOTEL_LIMITS.kidsFreeUnderAgeMax + 1 }, { kidsFreeUnderAge: 2.5 }, { freeKidsDontCount: 'yes' }, { freeKidsDontCount: null },
      { freeCancelHours: -1 }, { freeCancelHours: HOTEL_LIMITS.freeCancelHoursMax + 1 }, { freeCancelHours: 1.5 },
      { cityId: 'doha' }, { areaId: 'pearl' },
      { vendorId: crypto.randomUUID() }, { categoryId: seed.category.id }, { slug: 'my-slug' }, { listingType: 'ACTIVITY' }, { bookingType: 'HOURLY' }, { isFeatured: true }, { countryId: seed.country.id },
    ];
    for (const fields of bad) {
      expect({ fields, status: (await as(vendorA).patch(url, fields)).status }).toEqual({ fields, status: 400 });
      expect({ fields, status: (await as(admin).patch(`/admin/hotels/${hotel.id}`, fields)).status }).toEqual({ fields, status: 400 });
    }
    expect(await hotelSnapshot(hotel.id)).toEqual(before);

    const edges = {
      kidsFreeUnderAge: HOTEL_LIMITS.kidsFreeUnderAgeMax, freeCancelHours: HOTEL_LIMITS.freeCancelHoursMax, checkInTime: '00:00', checkOutTime: '23:59',
      locationLat: -90, locationLng: 180, descriptionEn: 'x'.repeat(5000), locationAddress: 'x'.repeat(500),
    };
    const saved = ok(await as(vendorA).patch(url, edges));
    expect(saved).toMatchObject({ checkInTime: '00:00', checkOutTime: '23:59', locationLat: -90, locationLng: 180, descriptionEn: edges.descriptionEn, locationAddress: edges.locationAddress });
    expect(saved.hotel).toMatchObject({ kidsFreeUnderAge: 17, freeCancelHours: 2160 });
    expect(ok(await as(vendorA).patch(url, { kidsFreeUnderAge: 0, freeCancelHours: 0 })).hotel).toMatchObject({ kidsFreeUnderAge: 0, freeCancelHours: 0 });
    // An empty body changes nothing and answers with the hotel.
    expect(ok(await as(vendorA).patch(url, {})).id).toBe(hotel.id);
  });

  test('a new order names every room type of the hotel exactly once (HOTEL.ORDER_MISMATCH)', async () => {
    const hotel = await addHotel();
    const a = await addRoom(hotel.id, { nameEn: 'Room A' });
    const b = await addRoom(hotel.id, { nameEn: 'Room B' });
    const c = await addRoom(hotel.id, { nameEn: 'Room C' });
    const removed = await addRoom(hotel.id, { nameEn: 'Room D' });
    ok(await as(vendorA).delete(`/vendor/hotels/${hotel.id}/room-types/${removed.id}`));
    const url = `/vendor/hotels/${hotel.id}/room-types/order`;
    const order = async () => ok(await as(vendorA).get(`/vendor/hotels/${hotel.id}`)).roomTypes.map((room: Json) => room.nameEn);

    for (const ids of [[a.id, b.id], [a.id, b.id, b.id], [a.id, b.id, c.id, c.id], [a.id, b.id, c.id, removed.id], [a.id, b.id, crypto.randomUUID()], []]) {
      expectHotelError(await as(vendorA).put(url, { ids }), 409, 'ORDER_MISMATCH');
    }
    for (const payload of [{}, { ids: 'all' }, { ids: [a.id, 'b', c.id] }, { ids: [a.id, b.id, c.id], extra: true }]) {
      expectInvalid(await as(vendorA).put(url, payload));
    }
    expect(await order()).toEqual(['Room A', 'Room B', 'Room C']);

    ok(await as(vendorA).put(url, { ids: [c.id, a.id, b.id] }));
    expect(await order()).toEqual(['Room C', 'Room A', 'Room B']);
    // The admin reorders through the admin route.
    ok(await as(admin).put(`/admin/hotels/${hotel.id}/room-types/order`, { ids: [b.id, c.id, a.id] }));
    expect(await order()).toEqual(['Room B', 'Room C', 'Room A']);
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// The audit log
// ═══════════════════════════════════════════════════════════════════════════

describe('audit log', () => {
  test('every hotel change is written with its own action name; a commission change and a new hotel are FINANCIAL', async () => {
    const area = await addArea(seed.city.id, 'The Pearl');
    const hotel = await addHotel();
    const adminUrl = `/admin/hotels/${hotel.id}`;
    const vendorUrl = `/vendor/hotels/${hotel.id}`;
    ok(await as(admin).patch(adminUrl, READY_DETAILS));
    ok(await as(admin).patch(`${adminUrl}/commission`, { commissionPct: 12 }));
    const room = await addRoom(hotel.id);
    const second = await addRoom(hotel.id, { nameEn: 'Second Room' }, admin);
    ok(await as(vendorA).patch(vendorUrl, { breakfastPrice: 60 }));
    ok(await as(vendorA).patch(`${vendorUrl}/room-types/${room.id}`, { totalRooms: 12 }));
    ok(await as(admin).patch(`${adminUrl}/room-types/${second.id}`, { totalRooms: 3 }));
    await approveRoom(hotel.id, room.id);
    ok(await as(vendorA).patch(`${vendorUrl}/room-types/${room.id}/status`, { status: 'INACTIVE' }));
    ok(await as(vendorA).put(`${vendorUrl}/room-types/order`, { ids: [second.id, room.id] }));
    ok(await as(admin).put(`${adminUrl}/room-types/order`, { ids: [room.id, second.id] }));
    ok(await as(vendorA).put(`${vendorUrl}/room-types/${room.id}/date-prices`, { dates: [qatarDay(3)], minNights: 2 }));
    ok(await as(admin).put(`${adminUrl}/room-types/${room.id}/date-prices`, { dates: [qatarDay(4)], minNights: 2 }));
    const vendorBlock = ok(await as(vendorA).post(`${vendorUrl}/room-types/${room.id}/blocks`, { startDate: qatarDay(5), endDate: qatarDay(6) }), 201);
    const adminBlock = ok(await as(admin).post(`${adminUrl}/room-types/${room.id}/blocks`, { startDate: qatarDay(7), endDate: qatarDay(8) }), 201);
    ok(await as(vendorA).delete(`${vendorUrl}/room-types/${room.id}/blocks/${vendorBlock.id}`));
    ok(await as(admin).delete(`${adminUrl}/room-types/${room.id}/blocks/${adminBlock.id}`));
    ok(await as(vendorA).delete(`${vendorUrl}/room-types/${room.id}`));
    ok(await as(admin).delete(`${adminUrl}/room-types/${second.id}`));
    ok(await setHotelStatus(hotel.id, { status: 'INACTIVE' }));
    ok(await as(admin).patch(`/admin/areas/${area.id}`, { sortOrder: 4 }));
    ok(await as(admin).delete(`/admin/areas/${area.id}`));
    // Reads are not audited.
    ok(await as(admin).get(adminUrl));
    ok(await as(vendorA).get(vendorUrl));
    await auditWritten();

    const rows = await ctx.prisma.auditLog.findMany({ orderBy: { createdAt: 'asc' } });
    const actionsOf = (actorType: 'ADMIN' | 'VENDOR') => rows.filter((r) => r.actorType === actorType).map((r) => r.action).sort();
    expect(actionsOf('ADMIN')).toEqual([
      'CREATE_AREA', 'CREATE_HOTEL', 'CREATE_HOTEL_ROOM_BLOCK', 'CREATE_HOTEL_ROOM_TYPE', 'DELETE_AREA', 'DELETE_HOTEL_ROOM_BLOCK', 'DELETE_HOTEL_ROOM_TYPE',
      'REORDER_HOTEL_ROOM_TYPES', 'SET_HOTEL_DATE_PRICES', 'UPDATE_AREA', 'UPDATE_HOTEL', 'UPDATE_HOTEL_COMMISSION', 'UPDATE_HOTEL_ROOM_TYPE',
      'UPDATE_HOTEL_ROOM_TYPE_STATUS', 'UPDATE_HOTEL_STATUS',
    ]);
    expect(actionsOf('VENDOR')).toEqual([
      'CREATE_HOTEL_ROOM_BLOCK', 'CREATE_HOTEL_ROOM_TYPE', 'DELETE_HOTEL_ROOM_BLOCK', 'DELETE_HOTEL_ROOM_TYPE', 'REORDER_HOTEL_ROOM_TYPES',
      'SET_HOTEL_DATE_PRICES', 'UPDATE_HOTEL', 'UPDATE_HOTEL_ROOM_TYPE', 'UPDATE_HOTEL_ROOM_TYPE_STATUS',
    ]);

    const commission = rows.find((r) => r.action === 'UPDATE_HOTEL_COMMISSION');
    expect(commission).toMatchObject({ actorType: 'ADMIN', actorId: admin.id, entity: 'Hotel', entityId: hotel.id, actionCategory: 'FINANCIAL' });
    // A new hotel may carry a commission, so its row is kept as long as a commission change.
    expect(rows.filter((r) => r.actionCategory === 'FINANCIAL').map((r) => r.action).sort()).toEqual(['CREATE_HOTEL', 'UPDATE_HOTEL_COMMISSION']);
    // Every row of a hotel route points at the hotel, the row of the request that made it too.
    for (const r of rows.filter((x) => x.action.includes('HOTEL'))) {
      expect({ action: r.action, entityId: r.entityId }).toEqual({ action: r.action, entityId: hotel.id });
    }

    // A change to one room type or one closed period says which one, first in the details.
    const detailsOf = (actorType: 'ADMIN' | 'VENDOR', action: string) =>
      rows.filter((r) => r.actorType === actorType && r.action === action).map((r) => r.details);
    expect(detailsOf('VENDOR', 'UPDATE_HOTEL_ROOM_TYPE')).toEqual([JSON.stringify({ roomTypeId: room.id, totalRooms: 12 })]);
    expect(detailsOf('ADMIN', 'UPDATE_HOTEL_ROOM_TYPE')).toEqual([JSON.stringify({ roomTypeId: second.id, totalRooms: 3 })]);
    expect(detailsOf('ADMIN', 'UPDATE_HOTEL_ROOM_TYPE_STATUS')).toEqual([JSON.stringify({ roomTypeId: room.id, status: 'ACTIVE' })]);
    expect(detailsOf('VENDOR', 'UPDATE_HOTEL_ROOM_TYPE_STATUS')).toEqual([JSON.stringify({ roomTypeId: room.id, status: 'INACTIVE' })]);
    expect(detailsOf('VENDOR', 'SET_HOTEL_DATE_PRICES')).toEqual([JSON.stringify({ roomTypeId: room.id, dates: [qatarDay(3)], minNights: 2 })]);
    expect(detailsOf('ADMIN', 'CREATE_HOTEL_ROOM_BLOCK')).toEqual([JSON.stringify({ roomTypeId: room.id, startDate: qatarDay(7), endDate: qatarDay(8) })]);
    expect(detailsOf('VENDOR', 'DELETE_HOTEL_ROOM_BLOCK')).toEqual([JSON.stringify({ roomTypeId: room.id, blockId: vendorBlock.id })]);
    expect(detailsOf('ADMIN', 'DELETE_HOTEL_ROOM_BLOCK')).toEqual([JSON.stringify({ roomTypeId: room.id, blockId: adminBlock.id })]);
    expect(detailsOf('VENDOR', 'DELETE_HOTEL_ROOM_TYPE')).toEqual([JSON.stringify({ roomTypeId: room.id })]);
    expect(detailsOf('ADMIN', 'DELETE_HOTEL_ROOM_TYPE')).toEqual([JSON.stringify({ roomTypeId: second.id })]);
    // Routes that name no room type write the request as before.
    expect(detailsOf('ADMIN', 'UPDATE_HOTEL_COMMISSION')).toEqual([JSON.stringify({ commissionPct: 12 })]);
    expect(detailsOf('ADMIN', 'UPDATE_HOTEL_STATUS')).toEqual([JSON.stringify({ status: 'INACTIVE' })]);
    expect(detailsOf('VENDOR', 'UPDATE_HOTEL')).toEqual([JSON.stringify({ breakfastPrice: 60 })]);
    expect(detailsOf('VENDOR', 'REORDER_HOTEL_ROOM_TYPES')).toEqual([JSON.stringify({ ids: [second.id, room.id] })]);
    expect(detailsOf('ADMIN', 'UPDATE_AREA')).toEqual([JSON.stringify({ sortOrder: 4 })]);
  });

  test('a hotel added with a commission: the row is FINANCIAL and names the new hotel; a refused request names none', async () => {
    const hotel = await addHotel({ starRating: 4, commissionPct: 12.5 });
    expectHotelError(await as(admin).post('/admin/hotels', { vendorId: seed.vendor.id, titleEn: 'No Such City Hotel', titleAr: 'فندق', cityId: crypto.randomUUID(), commissionPct: 3 }), 400, 'CITY_NOT_IN_COUNTRY');
    // A change that fails keeps the id of the room type as well.
    const room = await addRoom(hotel.id);
    expectHotelError(await as(vendorA).patch(`/vendor/hotels/${hotel.id}/room-types/${room.id}/status`, { status: 'ACTIVE' }), 409, 'ROOM_NOT_APPROVED');
    // A body that names another room type does not replace the one in the address.
    expectInvalid(await as(vendorA).patch(`/vendor/hotels/${hotel.id}/room-types/${room.id}`, { roomTypeId: crypto.randomUUID(), totalRooms: 4 }));
    await auditWritten();

    const rows = await ctx.prisma.auditLog.findMany({ orderBy: { createdAt: 'asc' } });
    const created = rows.filter((r) => r.action === 'CREATE_HOTEL');
    expect(created).toHaveLength(2);
    const [added, refused] = created[0].details!.startsWith('FAILED') ? [created[1], created[0]] : created;
    expect(added).toMatchObject({ actorType: 'ADMIN', actorId: admin.id, entity: 'Hotel', entityId: hotel.id, actionCategory: 'FINANCIAL' });
    expect(JSON.parse(added.details!)).toMatchObject({ vendorId: seed.vendor.id, starRating: 4, commissionPct: 12.5 });
    expect(refused).toMatchObject({ entity: 'Hotel', entityId: null, actionCategory: 'FINANCIAL' });
    expect(refused.details).toMatch(/^FAILED: /);

    const toggle = rows.find((r) => r.action === 'UPDATE_HOTEL_ROOM_TYPE_STATUS')!;
    expect(toggle).toMatchObject({ actorType: 'VENDOR', entityId: hotel.id, actionCategory: 'OPERATIONAL' });
    expect(toggle.details).toMatch(/^FAILED: /);
    expect(toggle.details).toContain(`{"roomTypeId":"${room.id}","status":"ACTIVE"}`);
    const edit = rows.find((r) => r.action === 'UPDATE_HOTEL_ROOM_TYPE')!;
    expect(edit.details).toContain(`{"roomTypeId":"${room.id}",`);
    expect(edit.details!.match(/roomTypeId/g)).toHaveLength(1);
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// 12. Changes that arrive at the same moment
// ═══════════════════════════════════════════════════════════════════════════
// Every change to a hotel first locks the hotel's row, so two changes to one
// hotel run one after the other and the second decides on what the first
// left. These tests send requests together on purpose. Without the lock most
// of them fail within a few rounds.

describe('12. changes that arrive at the same moment', () => {
  /** What the hotel's row must hold, worked out from the room types and rates as they are stored. */
  async function trueNumbers(hotelId: string) {
    const rooms = await ctx.prisma.hotelRoomType.findMany({
      where: { activityId: hotelId, deletedAt: null },
      select: { status: true, totalRooms: true, maxAdults: true, maxKids: true, rates: { select: { pricePerNight: true, isActive: true } } },
    });
    const onSale = rooms.filter((r) => r.status === 'ACTIVE').flatMap((r) => r.rates.filter((rate) => rate.isActive).map((rate) => Number(rate.pricePerNight)));
    return {
      pricePerPerson: onSale.length > 0 ? Math.min(...onSale) : 0,
      capacity: Math.max(1, rooms.reduce((sum, r) => sum + r.totalRooms * (r.maxAdults + r.maxKids), 0)),
    };
  }

  /** The app writes an error line for a request that is refused. Some are expected here. */
  async function quietly<T>(run: () => Promise<T>): Promise<T> {
    app.useLogger(false);
    try { return await run(); } finally { app.useLogger(new ConsoleLogger()); }
  }

  test('two price edits on two room types of one hotel: the price on the hotel row is the lowest rate on sale', async () => {
    const { hotelId, roomId } = await liveHotel();
    const second = await addRoom(hotelId, { nameEn: 'Second Room' });
    await approveRoom(hotelId, second.id);
    expect(await rowNumbers(hotelId)).toEqual(await trueNumbers(hotelId));

    for (let round = 0; round < 12; round += 1) {
      // The lowest price moves from one room type to the other every round.
      const [low, high] = [150 + round, 600 + round];
      const [mine, theirs] = round % 2 === 0 ? [low, high] : [high, low];
      const [byVendor, byAdmin] = await Promise.all([
        as(vendorA).patch(`/vendor/hotels/${hotelId}/room-types/${roomId}`, { rates: rates(mine + 50, mine), totalRooms: 10 + round }),
        as(admin).patch(`/admin/hotels/${hotelId}/room-types/${second.id}`, { rates: rates(theirs + 50, theirs), totalRooms: 20 + round }),
      ]);
      expect({ round, vendor: byVendor.status, admin: byAdmin.status }).toEqual({ round, vendor: 200, admin: 200 });
      const numbers = await rowNumbers(hotelId);
      expect({ round, ...numbers }).toEqual({ round, ...(await trueNumbers(hotelId)) });
      expect({ round, pricePerPerson: numbers.pricePerPerson }).toEqual({ round, pricePerPerson: low });
    }
    // The list reads the same column.
    const listed = ok(await as(vendorA).get('/vendor/hotels')).find((h: Json) => h.id === hotelId);
    expect(Number(listed.fromPrice)).toBe((await trueNumbers(hotelId)).pricePerPerson);
  }, 60_000);

  test('a pause, a removal and a price edit sent together still leave the right price and capacity', async () => {
    const { hotelId, roomId } = await liveHotel();
    const second = await addRoom(hotelId, { nameEn: 'Second Room', rates: rates(300, 250) });
    const third = await addRoom(hotelId, { nameEn: 'Third Room', rates: rates(200, 180) });
    await approveRoom(hotelId, second.id);
    await approveRoom(hotelId, third.id);

    const answers = await Promise.all([
      as(vendorA).patch(`/vendor/hotels/${hotelId}/room-types/${third.id}/status`, { status: 'INACTIVE' }),
      as(vendorA).delete(`/vendor/hotels/${hotelId}/room-types/${second.id}`),
      as(admin).patch(`/admin/hotels/${hotelId}/room-types/${roomId}`, { rates: rates(420, 390), totalRooms: 4 }),
      as(vendorA).patch(`/vendor/hotels/${hotelId}`, { kidsFreeUnderAge: 6 }),
    ]);
    expect(answers.map((res) => res.status)).toEqual([200, 200, 200, 200]);
    expect(await rowNumbers(hotelId)).toEqual(await trueNumbers(hotelId));
    expect((await rowNumbers(hotelId)).pricePerPerson).toBe(390);
  });

  test('a removal sent together with a price edit on another room type, round after round: the hotel row follows both', async () => {
    const { hotelId, roomId } = await liveHotel();

    for (let round = 0; round < 10; round += 1) {
      // A cheaper room type that is on sale: while it is there, the hotel's "from" price is its price.
      const extra = await addRoom(hotelId, { nameEn: `Extra Room ${round + 1}`, rates: rates(120, 100), totalRooms: 3 });
      await approveRoom(hotelId, extra.id);
      expect({ round, price: (await rowNumbers(hotelId)).pricePerPerson }).toEqual({ round, price: 100 });

      const price = 400 + round;
      const [removal, edit] = await Promise.all([
        as(round % 2 === 0 ? vendorA : admin).delete(`/${round % 2 === 0 ? 'vendor' : 'admin'}/hotels/${hotelId}/room-types/${extra.id}`),
        as(admin).patch(`/admin/hotels/${hotelId}/room-types/${roomId}`, { rates: rates(price + 60, price), totalRooms: 5 + round }),
      ]);
      expect({ round, removal: removal.status, edit: edit.status }).toEqual({ round, removal: 200, edit: 200 });
      // One room type is left, with the new price and the new number of rooms (3 adults + 2 kids each).
      expect({ round, ...(await rowNumbers(hotelId)) }).toEqual({ round, ...(await trueNumbers(hotelId)) });
      expect({ round, ...(await rowNumbers(hotelId)) }).toEqual({ round, pricePerPerson: price, capacity: (5 + round) * 5 });
    }
  }, 60_000);

  test('room types added together near the limit: never more than 30, and no place in the order used twice', async () => {
    const hotel = await addHotel();
    await addRoom(hotel.id, { nameEn: 'Room 1' });
    await ctx.prisma.hotelRoomType.createMany({
      data: Array.from({ length: HOTEL_LIMITS.maxRoomTypes - 3 }, (_, i) => ({
        activityId: hotel.id, nameEn: `Room ${i + 2}`, nameAr: 'غرفة', descriptionEn: '', descriptionAr: '', bedType: 'KING', totalRooms: 1, sortOrder: i + 1,
      })),
    });
    expect(await ctx.prisma.hotelRoomType.count({ where: { activityId: hotel.id } })).toBe(28);

    // Six at once, from the vendor and from the admin. Two places are left.
    const answers = await quietly(() => Promise.all(Array.from({ length: 6 }, (_, i) => {
      const who = i % 2 === 0 ? vendorA : admin;
      const base = who === admin ? '/admin/hotels' : '/vendor/hotels';
      return as(who).post(`${base}/${hotel.id}/room-types`, roomBody({ nameEn: `Late Room ${i + 1}` }));
    })));

    const statuses = answers.map((res) => res.status).sort();
    expect(statuses).toEqual([201, 201, 409, 409, 409, 409]);
    for (const res of answers.filter((r) => r.status === 409)) expectHotelError(res, 409, 'TOO_MANY_ROOM_TYPES', { max: 30 });

    const rooms = await ctx.prisma.hotelRoomType.findMany({ where: { activityId: hotel.id, deletedAt: null }, select: { sortOrder: true } });
    expect(rooms).toHaveLength(HOTEL_LIMITS.maxRoomTypes);
    expect(new Set(rooms.map((r) => r.sortOrder)).size).toBe(HOTEL_LIMITS.maxRoomTypes);
    expect(answers.filter((r) => r.status === 201).map((r) => r.body.sortOrder).sort()).toEqual([28, 29]);
    expect(await rowNumbers(hotel.id)).toEqual(await trueNumbers(hotel.id));
  }, 30_000);

  test('room types added together to a new hotel: each gets its own place in the order', async () => {
    const hotel = await addHotel();
    const answers = await Promise.all(Array.from({ length: 5 }, (_, i) =>
      as(vendorA).post(`/vendor/hotels/${hotel.id}/room-types`, roomBody({ nameEn: `Room ${i + 1}`, totalRooms: i + 1 }))));
    expect(answers.map((res) => res.status)).toEqual([201, 201, 201, 201, 201]);
    expect(answers.map((res) => res.body.sortOrder).sort()).toEqual([0, 1, 2, 3, 4]);
    expect(await rowNumbers(hotel.id)).toEqual(await trueNumbers(hotel.id));
    // 1 + 2 + 3 + 4 + 5 rooms, each for 3 adults and 2 children.
    expect((await rowNumbers(hotel.id)).capacity).toBe(75);
  });

  test('an approval and a vendor edit that empties the description: a live hotel never ends up without one', async () => {
    const { hotelId } = await liveHotel();

    for (let round = 0; round < 8; round += 1) {
      // Complete and switched off, as before every round.
      ok(await setHotelStatus(hotelId, { status: 'INACTIVE' }));
      ok(await as(admin).patch(`/admin/hotels/${hotelId}`, { descriptionEn: READY_DETAILS.descriptionEn }));

      const [goLive, emptied] = await quietly(() => Promise.all([
        setHotelStatus(hotelId, { status: 'ACTIVE' }),
        as(vendorA).patch(`/vendor/hotels/${hotelId}`, { descriptionEn: '' }),
      ]));

      // One of the two came first. The other is refused: the hotel is not ready, or may not lose its text.
      expect({ round, statuses: [goLive.status, emptied.status].sort() }).toEqual({ round, statuses: [200, 409] });
      expectHotelError(goLive.status === 409 ? goLive : emptied, 409, 'NOT_READY', { missing: 'DESCRIPTION' });
      const row = await ctx.prisma.activity.findUniqueOrThrow({ where: { id: hotelId }, select: { status: true, descriptionEn: true } });
      expect({ round, ...row }).toEqual(
        goLive.status === 200
          ? { round, status: 'ACTIVE', descriptionEn: READY_DETAILS.descriptionEn }
          : { round, status: 'INACTIVE', descriptionEn: '' },
      );
    }
  }, 60_000);

  test('the same for the cover photo, the address and the last room type on sale', async () => {
    const { hotelId, roomId } = await liveHotel();
    const hotelUrl = `/vendor/hotels/${hotelId}`;
    const edits: [string, () => request.Test, () => Promise<unknown>][] = [
      ['PHOTO', () => as(vendorA).patch(hotelUrl, { coverImage: null }), async () => ok(await as(admin).patch(`/admin/hotels/${hotelId}`, { coverImage: READY_DETAILS.coverImage }))],
      ['ADDRESS', () => as(vendorA).patch(hotelUrl, { locationAddress: '' }), async () => ok(await as(admin).patch(`/admin/hotels/${hotelId}`, { locationAddress: READY_DETAILS.locationAddress }))],
    ];
    for (const [missing, edit, restore] of edits) {
      for (let round = 0; round < 3; round += 1) {
        // Complete and switched off, as before every round.
        ok(await setHotelStatus(hotelId, { status: 'INACTIVE' }));
        await restore();
        const [goLive, emptied] = await quietly(() => Promise.all([setHotelStatus(hotelId, { status: 'ACTIVE' }), edit()]));
        expect({ missing, round, statuses: [goLive.status, emptied.status].sort() }).toEqual({ missing, round, statuses: [200, 409] });
        expectHotelError(goLive.status === 409 ? goLive : emptied, 409, 'NOT_READY', { missing });
        const detail = ok(await as(admin).get(`/admin/hotels/${hotelId}`));
        // Live means complete, whichever request came first.
        expect({ missing, round, live: detail.status === 'ACTIVE', complete: detail.goLive.missing.length === 0 }).toEqual({ missing, round, live: goLive.status === 200, complete: goLive.status === 200 });
      }
    }

    // Going live needs a room type on sale. A pause that lands with the approval is seen by it, or comes after it.
    for (let round = 0; round < 3; round += 1) {
      ok(await setHotelStatus(hotelId, { status: 'INACTIVE' }));
      await edits[0][2]();
      await edits[1][2]();
      await ctx.prisma.hotelRoomType.update({ where: { id: roomId }, data: { status: 'ACTIVE' } });
      const [goLive, paused] = await quietly(() => Promise.all([
        setHotelStatus(hotelId, { status: 'ACTIVE' }),
        as(vendorA).patch(`${hotelUrl}/room-types/${roomId}/status`, { status: 'INACTIVE' }),
      ]));
      expect({ round, paused: paused.status }).toEqual({ round, paused: 200 });
      // The approval either saw the room type on sale (200) or saw it paused (409). It never answered 200 on a guess.
      expect([200, 409]).toContain(goLive.status);
      if (goLive.status === 409) expectHotelError(goLive, 409, 'NOT_READY', { missing: 'ROOM_TYPE' });
      expect(await rowNumbers(hotelId)).toEqual(await trueNumbers(hotelId));
    }
  }, 60_000);

  test('a refusal and a pause of the same room type: the refusal stands and the room type cannot go back on sale', async () => {
    const { hotelId, roomId } = await liveHotel();
    const url = `/vendor/hotels/${hotelId}/room-types/${roomId}`;

    for (let round = 0; round < 8; round += 1) {
      await approveRoom(hotelId, roomId);
      const reason = `Not this room, round ${round}.`;
      const next = round % 2 === 0 ? 'INACTIVE' : 'ACTIVE';
      const [refusal, toggle] = await quietly(() => Promise.all([
        setRoomStatus(hotelId, roomId, { status: 'BLOCKED', reason }),
        as(vendorA).patch(`${url}/status`, { status: next }),
      ]));
      expect({ round, refusal: refusal.status }).toEqual({ round, refusal: 200 });
      // The pause came first (200) or after the refusal (409). Either way the refusal is what is stored.
      expect([200, 409]).toContain(toggle.status);
      if (toggle.status === 409) expectHotelError(toggle, 409, 'ROOM_NOT_APPROVED');
      const row = await ctx.prisma.hotelRoomType.findUniqueOrThrow({ where: { id: roomId } });
      expect({ round, status: row.status, statusReason: row.statusReason }).toEqual({ round, status: 'BLOCKED', statusReason: reason });
      expectHotelError(await as(vendorA).patch(`${url}/status`, { status: 'ACTIVE' }), 409, 'ROOM_NOT_APPROVED');
      expect((await rowNumbers(hotelId)).pricePerPerson).toBe(0);
    }
  }, 60_000);

  test('closed periods added together near the limit never pass it, and a date keeps one price row', async () => {
    const { hotelId, roomId } = await hotelWithRoom();
    const roomUrl = `/vendor/hotels/${hotelId}/room-types/${roomId}`;
    await ctx.prisma.hotelRoomBlock.createMany({
      data: Array.from({ length: HOTEL_LIMITS.maxBlocksPerRoomType - 2 }, (_, i) => ({ roomTypeId: roomId, startDate: dbDate(qatarDay(30 + i)), endDate: dbDate(qatarDay(30 + i)) })),
    });
    const blocks = await quietly(() => Promise.all(Array.from({ length: 5 }, (_, i) =>
      as(i % 2 === 0 ? vendorA : admin).post(`${i % 2 === 0 ? '/vendor/hotels' : '/admin/hotels'}/${hotelId}/room-types/${roomId}/blocks`, { startDate: qatarDay(10 + i), endDate: qatarDay(10 + i) }))));
    expect(blocks.map((res) => res.status).sort()).toEqual([201, 201, 409, 409, 409]);
    for (const res of blocks.filter((r) => r.status === 409)) expectHotelError(res, 409, 'TOO_MANY_BLOCKS');
    expect(await ctx.prisma.hotelRoomBlock.count({ where: { roomTypeId: roomId } })).toBe(HOTEL_LIMITS.maxBlocksPerRoomType);

    // The same dates set from two places at once: one row per date, never two.
    const dates = [qatarDay(3), qatarDay(4), qatarDay(5)];
    const saves = await Promise.all([
      as(vendorA).put(`${roomUrl}/date-prices`, { dates, refundablePrice: 700 }),
      as(admin).put(`/admin/hotels/${hotelId}/room-types/${roomId}/date-prices`, { dates, minNights: 3 }),
      as(vendorA).put(`${roomUrl}/date-prices`, { dates, nonRefundablePrice: 640 }),
    ]);
    expect(saves.map((res) => res.status)).toEqual([200, 200, 200]);
    const stored = await ctx.prisma.hotelRoomDatePrice.findMany({ where: { roomTypeId: roomId }, orderBy: { date: 'asc' } });
    expect(stored.map((row) => ({ refundablePrice: Number(row.refundablePrice), nonRefundablePrice: Number(row.nonRefundablePrice), minNights: row.minNights })))
      .toEqual(dates.map(() => ({ refundablePrice: 700, nonRefundablePrice: 640, minNights: 3 })));
  }, 30_000);
});
