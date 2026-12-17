/**
 * HotelsService with the database replaced by a test double.
 *
 * Covers the rules of the hotel itself: who reaches which hotel, creation by
 * an admin, the go-live check, and which vendor edits an admin hears about.
 * The room types, the calendar and the areas have their own spec files.
 */

import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { Prisma } from '@prisma/client';
import { makePrismaMock as makeDb } from '../../test/mocks/prisma.mock'; // the shared Prisma test double
import { NotificationService } from '../common/services/notification.service';
import { PrismaService } from '../prisma/prisma.service';
import { HotelAccessService } from './hotel-access.service';
import { HOTEL_LIMITS, HOTEL_ROW_FIXED, HOTELS_CATEGORY, HOTELS_CATEGORY_ID } from './hotel-constants';
import { ADMIN_HOTEL_SELECT, HOTEL_WORK_SELECT, VENDOR_HOTEL_SELECT, VENDOR_SUMMARY_SELECT } from './hotel-mappers';
import { HotelNotifier } from './hotel-notifier.service';
import { HotelsService } from './hotels.service';

const HOTEL = 'hotel-1';
const USER = 'user-1';

/** What a jest.fn() was called with: the first argument of call number `call`. */
const argOf = (fn: jest.Mock, call = 0) => fn.mock.calls[call][0]; // reads the test double

const dec = (value: string) => new Prisma.Decimal(value);

const VENDOR = {
  id: 'vendor-1',
  userId: USER,
  slug: 'sea-hotels',
  countryId: 'country-1',
  status: 'ACTIVE',
  deletedAt: null,
  businessNameEn: 'Sea Hotels',
  businessNameAr: 'فنادق البحر',
};

const sellableRoom = (over: Record<string, unknown> = {}) => ({
  id: 'room-1',
  nameEn: 'Deluxe King',
  nameAr: 'غرفة ديلوكس',
  descriptionEn: '',
  descriptionAr: '',
  photos: [],
  bedType: 'KING',
  sizeSqm: null,
  baseAdults: 2,
  maxAdults: 2,
  maxKids: 1,
  maxExtraBeds: 0,
  totalRooms: 10,
  minNights: 1,
  sortOrder: 0,
  status: 'ACTIVE',
  statusReason: null,
  approvedAt: new Date('2027-01-05T10:00:00.000Z'),
  rates: [{ kind: 'REFUNDABLE', pricePerNight: dec('650'), isActive: true }],
  ...over,
});

/** A hotel as the database returns it. Ready to go live unless a test says otherwise. */
const hotelRow = (over: Record<string, unknown> = {}) => ({
  id: HOTEL,
  slug: 'sea-hotel',
  status: 'ACTIVE',
  titleEn: 'Sea Hotel',
  titleAr: 'فندق البحر',
  descriptionEn: 'A quiet hotel by the sea.',
  descriptionAr: 'فندق هادئ على البحر.',
  cityId: 'city-1',
  city: { id: 'city-1', nameEn: 'Doha', nameAr: 'الدوحة', countryId: 'country-1', country: { currencyCode: 'QAR' } },
  locationAddress: 'Street 1, Doha',
  locationLat: 25.3,
  locationLng: 51.5,
  coverImage: '/cover.webp',
  gallery: ['/a.webp', '/b.webp'],
  checkInTime: '15:00',
  checkOutTime: '12:00',
  createdAt: new Date('2027-01-01T08:00:00.000Z'),
  updatedAt: new Date('2027-01-02T08:00:00.000Z'),
  hotelDetails: {
    starRating: 4,
    amenities: ['WIFI', 'POOL'],
    kidsFreeUnderAge: 0,
    freeKidsDontCount: false,
    extraBedPrice: null,
    breakfastPrice: null,
    freeCancelHours: 24,
    areaId: 'area-1',
    area: { id: 'area-1', nameEn: 'The Pearl', nameAr: 'اللؤلؤة' },
    // Only the admin select reads this. It is here to prove a vendor answer drops it.
    commissionPct: dec('12.5'),
  },
  hotelRoomTypes: [sellableRoom()],
  vendorId: VENDOR.id,
  countryId: VENDOR.countryId,
  vendor: VENDOR,
  ...over,
});

async function build() {
  const prisma = makeDb();
  const notifications = {
    send: jest.fn().mockResolvedValue(undefined),
    notifyAdmins: jest.fn().mockResolvedValue(undefined),
  };
  const mod = await Test.createTestingModule({
    providers: [
      HotelsService,
      HotelAccessService,
      HotelNotifier,
      { provide: PrismaService, useValue: prisma },
      { provide: NotificationService, useValue: notifications },
    ],
  }).compile();

  const db = prisma._client;
  db.vendor.findUnique.mockResolvedValue(VENDOR);
  db.activity.findFirst.mockResolvedValue(hotelRow());
  db.city.findUnique.mockResolvedValue({ id: 'city-1', countryId: 'country-1', lat: 25.28, lng: 51.53 });
  db.area.findUnique.mockResolvedValue({ id: 'area-1', cityId: 'city-1' });
  return { sut: mod.get(HotelsService), db, notifications, prisma };
}

type Db = Awaited<ReturnType<typeof build>>['db'];
type Write = { where: unknown; data: Record<string, unknown>; select?: unknown };

/** Every write to the hotel's own row, in the order it was sent. */
const hotelRowWrites = (db: Db): Write[] => db.activity.update.mock.calls.map(([write]) => write as Write); // reads the test double

/** The lock: the first statement of every change to a hotel. It only moves updatedAt. */
const LOCK = { where: { id: HOTEL }, data: { updatedAt: expect.any(Date) }, select: { id: true } };
const isLock = (write: Write) => write.select !== undefined && Object.keys(write.data).join() === 'updatedAt';

/** The writes to the hotel's row after the lock. */
const writesAfterLock = (db: Db) => hotelRowWrites(db).filter((write) => !isLock(write));

/**
 * The data of the write to the hotel's own columns (not the lock, not the
 * price and capacity sync). {} when a save needed no such write.
 */
function rowWrite(db: Db): Record<string, unknown> {
  return writesAfterLock(db).find((write) => !('pricePerPerson' in write.data))?.data ?? {};
}

type Spy = jest.Mock; // a jest test double

/**
 * The order in which the test double was called: "$transaction", then
 * "activity.update" and so on. Proves what a transaction does first.
 */
function callOrder(prisma: { $transaction: Spy; _client: Record<string, Record<string, Spy>> }) {
  const calls: [order: number, name: string][] = prisma.$transaction.mock.invocationCallOrder.map((order) => [order, '$transaction']); // reads the test double
  for (const [model, methods] of Object.entries(prisma._client)) {
    for (const [method, fn] of Object.entries(methods)) {
      for (const order of fn.mock.invocationCallOrder) calls.push([order, `${model}.${method}`]); // reads the test double
    }
  }
  return calls.sort((a, b) => a[0] - b[0]).map(([, name]) => name);
}

// ─── Who reaches which hotel ─────────────────────────────────────────────────

describe('HotelsService: access', () => {
  it('reads a vendor hotel only among that vendor hotels', async () => {
    const { sut, db } = await build();
    await sut.getForVendor(USER, HOTEL);
    expect(db.activity.findFirst).toHaveBeenCalledWith({
      where: { id: HOTEL, listingType: 'HOTEL', deletedAt: null, vendorId: 'vendor-1' },
      select: VENDOR_HOTEL_SELECT,
    });
  });

  it('reads any hotel for an admin, but never an activity or a deleted hotel', async () => {
    const { sut, db } = await build();
    await sut.getForAdmin(HOTEL);
    expect(db.activity.findFirst).toHaveBeenCalledWith({
      where: { id: HOTEL, listingType: 'HOTEL', deletedAt: null },
      select: ADMIN_HOTEL_SELECT,
    });
  });

  it('answers 404 for a hotel the caller cannot reach', async () => {
    const { sut, db } = await build();
    db.activity.findFirst.mockResolvedValue(null);
    await expect(sut.getForVendor(USER, HOTEL)).rejects.toBeInstanceOf(NotFoundException);
    await expect(sut.getForAdmin(HOTEL)).rejects.toBeInstanceOf(NotFoundException);
    await expect(sut.updateForVendor(USER, HOTEL, { titleEn: 'New name' })).rejects.toBeInstanceOf(NotFoundException);
    await expect(sut.updateForAdmin(HOTEL, { titleEn: 'New name' }, undefined)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    await expect(sut.setStatus(HOTEL, { status: 'INACTIVE' })).rejects.toBeInstanceOf(NotFoundException);
    await expect(sut.setCommission(HOTEL, 10)).rejects.toBeInstanceOf(NotFoundException);
    expect(db.activity.update).not.toHaveBeenCalled();
    expect(db.hotelDetails.upsert).not.toHaveBeenCalled();
  });

  it('answers 404 to a user with no vendor profile and 403 to a suspended vendor', async () => {
    const { sut, db } = await build();
    db.vendor.findUnique.mockResolvedValue(null);
    await expect(sut.listForVendor(USER)).rejects.toBeInstanceOf(NotFoundException);
    await expect(sut.getForVendor(USER, HOTEL)).rejects.toBeInstanceOf(NotFoundException);

    db.vendor.findUnique.mockResolvedValue({ ...VENDOR, status: 'SUSPENDED' });
    await expect(sut.listForVendor(USER)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(sut.getForVendor(USER, HOTEL)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(sut.updateForVendor(USER, HOTEL, { titleEn: 'New name' })).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect(db.activity.findFirst).not.toHaveBeenCalled();
    expect(db.activity.findMany).not.toHaveBeenCalled();
  });

  it('never gives a vendor the commission or the vendor block', async () => {
    const { sut } = await build();
    const detail = await sut.getForVendor(USER, HOTEL);
    expect(JSON.stringify(detail)).not.toContain('commission');
    expect(detail).not.toHaveProperty('vendor');

    const afterEdit = await sut.updateForVendor(USER, HOTEL, { freeCancelHours: 48 });
    expect(JSON.stringify(afterEdit)).not.toContain('commission');
    expect(afterEdit).not.toHaveProperty('vendor');
  });

  it('gives an admin both', async () => {
    const { sut } = await build();
    const detail = await sut.getForAdmin(HOTEL);
    expect(detail.hotel.commissionPct).toBe('12.50');
    expect(detail.vendor).toMatchObject({ id: 'vendor-1', slug: 'sea-hotels' });
  });
});

// ─── Lists ───────────────────────────────────────────────────────────────────

describe('HotelsService: lists', () => {
  const summaryRow = {
    id: HOTEL,
    slug: 'sea-hotel',
    status: 'ACTIVE',
    titleEn: 'Sea Hotel',
    titleAr: 'فندق البحر',
    coverImage: null,
    city: { id: 'city-1', nameEn: 'Doha', nameAr: 'الدوحة', countryId: 'country-1', country: { currencyCode: 'QAR' } },
    pricePerPerson: dec('650'),
    createdAt: new Date('2027-01-01T08:00:00.000Z'),
    hotelRoomTypes: [{ status: 'ACTIVE' }, { status: 'PENDING' }],
    hotelDetails: { starRating: 4, commissionPct: dec('12.5'), area: null },
    vendor: VENDOR,
  };

  it('lists a vendor hotels, newest first, without the commission', async () => {
    const { sut, db } = await build();
    db.activity.findMany.mockResolvedValue([summaryRow]);
    const list = await sut.listForVendor(USER);
    expect(db.activity.findMany).toHaveBeenCalledWith({
      where: { vendorId: 'vendor-1', listingType: 'HOTEL', deletedAt: null },
      select: VENDOR_SUMMARY_SELECT,
      orderBy: { createdAt: 'desc' },
    });
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ id: HOTEL, roomTypeCount: 2, pendingRoomTypes: 1, fromPrice: '650.00' });
    expect(JSON.stringify(list)).not.toContain('commission');
    expect(list[0]).not.toHaveProperty('vendor');
  });

  it('lists hotels only, in pages, for an admin', async () => {
    const { sut, db } = await build();
    db.activity.findMany.mockResolvedValue([summaryRow]);
    db.activity.count.mockResolvedValue(41);
    const result = await sut.listForAdmin({ page: 3, limit: 20 });
    const query = argOf(db.activity.findMany);
    expect(query.where).toEqual({ listingType: 'HOTEL', deletedAt: null });
    expect(query.skip).toBe(40);
    expect(query.take).toBe(20);
    expect(result).toMatchObject({ total: 41, page: 3, limit: 20, totalPages: 3 });
    expect(result.data[0]).toMatchObject({ commissionPct: '12.50', vendor: { id: 'vendor-1' } });
  });

  it('filters by status and vendor and searches the hotel and the vendor name', async () => {
    const { sut, db } = await build();
    await sut.listForAdmin({ status: 'PENDING', vendorId: 'vendor-9', search: 'sea' });
    const where = argOf(db.activity.findMany).where;
    expect(where).toMatchObject({ listingType: 'HOTEL', deletedAt: null, status: 'PENDING', vendorId: 'vendor-9' });
    expect(where.OR).toEqual([
      { titleEn: { contains: 'sea', mode: 'insensitive' } },
      { titleAr: { contains: 'sea', mode: 'insensitive' } },
      { vendor: { businessNameEn: { contains: 'sea', mode: 'insensitive' } } },
      { vendor: { businessNameAr: { contains: 'sea', mode: 'insensitive' } } },
    ]);
    // The count uses the same filter, so the page numbers are right.
    expect(argOf(db.activity.count).where).toEqual(where);
  });
});

// ─── Create ──────────────────────────────────────────────────────────────────

describe('HotelsService: create', () => {
  const dto = { vendorId: 'vendor-1', titleEn: 'Sea Hotel', titleAr: 'فندق البحر', cityId: 'city-1' };

  async function buildForCreate() {
    const built = await build();
    built.db.activity.create.mockResolvedValue({ id: HOTEL });
    built.db.activity.findUnique.mockResolvedValue(null); // the slug is free
    return built;
  }

  it('refuses a vendor that is missing, deleted or not approved', async () => {
    const { sut, db } = await buildForCreate();
    const cases = [null, { ...VENDOR, status: 'PENDING' }, { ...VENDOR, status: 'SUSPENDED' }, { ...VENDOR, deletedAt: new Date() }];
    for (const vendor of cases) {
      db.vendor.findUnique.mockResolvedValue(vendor);
      const attempt = sut.create(dto);
      await expect(attempt).rejects.toBeInstanceOf(BadRequestException);
      await expect(attempt).rejects.toMatchObject({ errorCode: 'HOTEL.VENDOR_NOT_ACTIVE' });
    }
    expect(db.activity.create).not.toHaveBeenCalled();
  });

  it('refuses a city outside the vendor country, and a city that does not exist', async () => {
    const { sut, db } = await buildForCreate();
    db.city.findUnique.mockResolvedValue({ id: 'city-1', countryId: 'country-2', lat: null, lng: null });
    await expect(sut.create(dto)).rejects.toMatchObject({ errorCode: 'HOTEL.CITY_NOT_IN_COUNTRY' });
    db.city.findUnique.mockResolvedValue(null);
    await expect(sut.create(dto)).rejects.toMatchObject({ errorCode: 'HOTEL.CITY_NOT_IN_COUNTRY' });
    expect(db.activity.create).not.toHaveBeenCalled();
  });

  it('refuses an area of another city', async () => {
    const { sut, db } = await buildForCreate();
    db.area.findUnique.mockResolvedValue({ id: 'area-9', cityId: 'city-2' });
    const attempt = sut.create({ ...dto, areaId: 'area-9' });
    await expect(attempt).rejects.toBeInstanceOf(BadRequestException);
    await expect(attempt).rejects.toMatchObject({ errorCode: 'HOTEL.AREA_NOT_IN_CITY' });
    db.area.findUnique.mockResolvedValue(null);
    await expect(sut.create({ ...dto, areaId: 'area-9' })).rejects.toMatchObject({
      errorCode: 'HOTEL.AREA_NOT_IN_CITY',
    });
    expect(db.activity.create).not.toHaveBeenCalled();
  });

  it('writes a HOTEL row that waits for an admin, with the fixed values', async () => {
    const { sut, db } = await buildForCreate();
    await sut.create({ ...dto, areaId: 'area-1', starRating: 5, commissionPct: 12.5 });

    const data = argOf(db.activity.create).data;
    expect(data).toMatchObject({
      ...HOTEL_ROW_FIXED,
      listingType: 'HOTEL',
      vendorId: 'vendor-1',
      countryId: 'country-1',
      categoryId: HOTELS_CATEGORY_ID,
      subCategoryId: null,
      cityId: 'city-1',
      titleEn: 'Sea Hotel',
      titleAr: 'فندق البحر',
      slug: 'sea-hotel',
      status: 'PENDING',
      descriptionEn: '',
      descriptionAr: '',
      locationAddress: '',
      coverImage: null,
      gallery: [],
      checkInTime: '15:00',
      checkOutTime: '12:00',
      pricePerPerson: 0,
      capacity: 1,
      hotelDetails: { create: { starRating: 5, commissionPct: 12.5, areaId: 'area-1' } },
    });
    // Columns that belong to activities stay empty on a hotel.
    expect(data).not.toHaveProperty('extraServices');
    expect(data).not.toHaveProperty('guestTypes');
  });

  it('makes the Hotels category by its fixed id in the same transaction', async () => {
    const { sut, db } = await buildForCreate();
    await sut.create(dto);
    expect(db.category.upsert).toHaveBeenCalledWith({
      where: { id: HOTELS_CATEGORY_ID },
      update: {},
      create: { id: HOTELS_CATEGORY_ID, ...HOTELS_CATEGORY },
    });
  });

  it('refuses when another category already has the name or the slug of the Hotels category', async () => {
    const { sut, db, notifications } = await buildForCreate();
    db.category.findMany.mockResolvedValue([{ id: 'category-7' }]);
    const attempt = sut.create(dto);
    await expect(attempt).rejects.toBeInstanceOf(ConflictException);
    await expect(attempt).rejects.toMatchObject({
      errorCode: 'HOTEL.CATEGORY_NAME_TAKEN',
      message:
        'Another category already uses the name or the slug of the Hotels category ("Hotels (Stays)"). Rename that category first.',
    });
    expect(db.category.findMany).toHaveBeenCalledWith({
      where: {
        OR: [
          { id: HOTELS_CATEGORY_ID },
          { nameEn: HOTELS_CATEGORY.nameEn },
          { nameAr: HOTELS_CATEGORY.nameAr },
          { slug: HOTELS_CATEGORY.slug },
        ],
      },
      select: { id: true },
    });
    expect(db.category.upsert).not.toHaveBeenCalled();
    expect(db.activity.create).not.toHaveBeenCalled();
    expect(notifications.send).not.toHaveBeenCalled();
  });

  it('adds the hotel when the Hotels category is already there, or when its names are free', async () => {
    const { sut, db } = await buildForCreate();
    db.category.findMany.mockResolvedValue([{ id: HOTELS_CATEGORY_ID }]);
    await expect(sut.create(dto)).resolves.toMatchObject({ id: HOTEL });
    db.category.findMany.mockResolvedValue([]);
    await expect(sut.create(dto)).resolves.toMatchObject({ id: HOTEL });
    expect(db.activity.create).toHaveBeenCalledTimes(2);
  });

  it('leaves the star class, the commission and the area empty when not sent', async () => {
    const { sut, db } = await buildForCreate();
    await sut.create(dto);
    expect(argOf(db.activity.create).data.hotelDetails).toEqual({
      create: { starRating: null, commissionPct: null, areaId: null },
    });
    expect(db.area.findUnique).not.toHaveBeenCalled();
  });

  it('puts the pin on the city, or on central Doha when the city has no position', async () => {
    const { sut, db } = await buildForCreate();
    await sut.create(dto);
    expect(argOf(db.activity.create).data).toMatchObject({ locationLat: 25.28, locationLng: 51.53 });

    db.city.findUnique.mockResolvedValue({ id: 'city-1', countryId: 'country-1', lat: null, lng: null });
    await sut.create(dto);
    expect(argOf(db.activity.create, 1).data).toMatchObject({ locationLat: 25.2854, locationLng: 51.531 });
  });

  it('numbers the slug when the plain one is taken', async () => {
    const { sut, db } = await buildForCreate();
    db.activity.findUnique.mockResolvedValueOnce({ id: 'other' }).mockResolvedValueOnce({ id: 'other-2' });
    await sut.create(dto);
    expect(argOf(db.activity.create).data.slug).toBe('sea-hotel-3');
  });

  it('never uses a word the site keeps for its own pages', async () => {
    const { sut, db } = await buildForCreate();
    await sut.create({ ...dto, titleEn: 'Admin' });
    expect(argOf(db.activity.create).data.slug).toBe('admin-2');
    expect(db.activity.findUnique).not.toHaveBeenCalledWith(expect.objectContaining({ where: { slug: 'admin' } }));
  });

  it('tells the vendor, with a link to the hotel in the vendor portal', async () => {
    const { sut, notifications } = await buildForCreate();
    await sut.create(dto);
    expect(notifications.send).toHaveBeenCalledTimes(1);
    expect(notifications.send).toHaveBeenCalledWith({
      userId: USER,
      type: 'SYSTEM',
      title: 'Hotel added',
      message: expect.stringContaining('Sea Hotel'),
      link: `/vendor/sea-hotels/hotels/${HOTEL}`,
    });
    expect(notifications.notifyAdmins).not.toHaveBeenCalled();
  });

  it('still answers when the notification cannot be sent', async () => {
    const { sut, notifications } = await buildForCreate();
    const logged = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    notifications.send.mockRejectedValue(new Error('down'));
    await expect(sut.create(dto)).resolves.toMatchObject({ id: HOTEL });
    expect(logged).toHaveBeenCalledTimes(1);
    logged.mockRestore();
  });
});

// ─── Vendor edits: what an admin hears about ─────────────────────────────────

describe('HotelsService: a vendor edits a live hotel', () => {
  it('saves a new name at once and tells admins once', async () => {
    const { sut, db, notifications } = await build();
    await sut.updateForVendor(USER, HOTEL, { titleEn: 'Sea Hotel Doha' });

    expect(rowWrite(db)).toMatchObject({ titleEn: 'Sea Hotel Doha' });
    expect(rowWrite(db)).not.toHaveProperty('status'); // it stays live
    expect(notifications.notifyAdmins).toHaveBeenCalledTimes(1);
    expect(notifications.notifyAdmins).toHaveBeenCalledWith({
      type: 'SYSTEM',
      title: 'Live hotel edited',
      message: expect.stringContaining('English name'),
      link: `/admin/hotels/${HOTEL}`,
    });
    expect(notifications.send).not.toHaveBeenCalled();
  });

  it('names every changed field in one notification', async () => {
    const { sut, notifications } = await build();
    await sut.updateForVendor(USER, HOTEL, {
      descriptionAr: 'وصف جديد',
      gallery: ['/a.webp'],
      checkInTime: '14:00',
      locationLat: 25.31,
      locationLng: 51.52,
    });
    expect(notifications.notifyAdmins).toHaveBeenCalledTimes(1);
    const message = argOf(notifications.notifyAdmins).message as string;
    expect(message).toContain('Arabic description');
    expect(message).toContain('photos');
    expect(message).toContain('check-in time');
    // Latitude and longitude are one thing to a reader.
    expect(message.match(/map location/g)).toHaveLength(1);
  });

  it('tells nobody when the same values are saved again', async () => {
    const { sut, db, notifications } = await build();
    await sut.updateForVendor(USER, HOTEL, {
      titleEn: 'Sea Hotel',
      titleAr: 'فندق البحر',
      descriptionEn: 'A quiet hotel by the sea.',
      coverImage: '/cover.webp',
      gallery: ['/a.webp', '/b.webp'],
      amenities: ['POOL', 'WIFI'], // the same set, sent in another order
      locationAddress: 'Street 1, Doha',
      locationLat: 25.3,
      locationLng: 51.5,
      cityId: 'city-1',
      areaId: 'area-1',
      checkInTime: '15:00',
      checkOutTime: '12:00',
    });
    expect(rowWrite(db)).toMatchObject({ titleEn: 'Sea Hotel', checkOutTime: '12:00' });
    expect(notifications.notifyAdmins).not.toHaveBeenCalled();
  });

  it('tells nobody about prices and policies', async () => {
    const { sut, db, notifications } = await build();
    await sut.updateForVendor(USER, HOTEL, {
      kidsFreeUnderAge: 6,
      freeKidsDontCount: true,
      extraBedPrice: 150,
      breakfastPrice: 60,
      freeCancelHours: 48,
    });
    expect(argOf(db.hotelDetails.upsert).update).toEqual({
      kidsFreeUnderAge: 6,
      freeKidsDontCount: true,
      extraBedPrice: 150,
      breakfastPrice: 60,
      freeCancelHours: 48,
    });
    expect(notifications.notifyAdmins).not.toHaveBeenCalled();
    expect(notifications.send).not.toHaveBeenCalled();
  });

  it('tells admins when the amenities, the area or the city really change', async () => {
    const changes = [{ amenities: ['WIFI'] }, { areaId: null }, { cityId: 'city-2' }, { coverImage: '/new.webp' }];
    for (const change of changes) {
      const { sut, db, notifications } = await build();
      db.city.findUnique.mockResolvedValue({ id: 'city-2', countryId: 'country-1', lat: null, lng: null });
      await sut.updateForVendor(USER, HOTEL, change);
      expect(notifications.notifyAdmins).toHaveBeenCalledTimes(1);
    }
  });

  it('writes nothing and tells nobody for an empty request', async () => {
    const { sut, db, notifications } = await build();
    const detail = await sut.updateForVendor(USER, HOTEL, {});
    expect(detail.id).toBe(HOTEL);
    expect(db.activity.update).not.toHaveBeenCalled();
    expect(db.hotelDetails.upsert).not.toHaveBeenCalled();
    expect(notifications.notifyAdmins).not.toHaveBeenCalled();
  });

  it('still answers when the notification cannot be sent', async () => {
    const { sut, notifications } = await build();
    const logged = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    notifications.notifyAdmins.mockRejectedValue(new Error('down'));
    await expect(sut.updateForVendor(USER, HOTEL, { titleEn: 'Sea Hotel Doha' })).resolves.toMatchObject({
      id: HOTEL,
    });
    expect(logged).toHaveBeenCalledTimes(1);
    logged.mockRestore();
  });
});

describe('HotelsService: a vendor edits a hotel that is not live', () => {
  it('sends a blocked hotel back to PENDING and tells admins', async () => {
    const { sut, db, notifications } = await build();
    db.activity.findFirst.mockResolvedValue(hotelRow({ status: 'BLOCKED' }));
    await sut.updateForVendor(USER, HOTEL, { descriptionEn: 'New photos and a new text.' });

    expect(rowWrite(db)).toMatchObject({ descriptionEn: 'New photos and a new text.', status: 'PENDING' });
    expect(notifications.notifyAdmins).toHaveBeenCalledTimes(1);
    expect(notifications.notifyAdmins).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'SYSTEM', title: 'Hotel to review again', link: `/admin/hotels/${HOTEL}` }),
    );
  });

  it('sends a blocked hotel back on ANY save: a price or a setting is enough', async () => {
    const saves = [{ breakfastPrice: 60 }, { freeCancelHours: 48 }, { kidsFreeUnderAge: 6 }, { titleEn: 'Sea Hotel' }];
    for (const save of saves) {
      const { sut, db, notifications } = await build();
      db.activity.findFirst.mockResolvedValue(hotelRow({ status: 'BLOCKED' }));
      await sut.updateForVendor(USER, HOTEL, save);

      expect(rowWrite(db)).toMatchObject({ status: 'PENDING' });
      // Admins are told once, and the sentence has no empty brackets.
      expect(notifications.notifyAdmins).toHaveBeenCalledTimes(1);
      const note = argOf(notifications.notifyAdmins);
      expect(note.title).toBe('Hotel to review again');
      expect(note.message).toBe('The vendor edited the blocked hotel "Sea Hotel". It is waiting for review again.');
    }
  });

  it('names the changed fields a guest sees when a blocked hotel is sent back', async () => {
    const { sut, db, notifications } = await build();
    db.activity.findFirst.mockResolvedValue(hotelRow({ status: 'BLOCKED' }));
    await sut.updateForVendor(USER, HOTEL, { titleEn: 'Sea Hotel Doha', breakfastPrice: 60 });
    expect(argOf(notifications.notifyAdmins).message).toBe(
      'The vendor edited the blocked hotel "Sea Hotel" (English name). It is waiting for review again.',
    );
  });

  it('leaves a blocked hotel blocked for a request that carries nothing', async () => {
    const { sut, db, notifications } = await build();
    db.activity.findFirst.mockResolvedValue(hotelRow({ status: 'BLOCKED' }));
    await sut.updateForVendor(USER, HOTEL, {});
    expect(db.activity.update).not.toHaveBeenCalled();
    expect(notifications.notifyAdmins).not.toHaveBeenCalled();
  });

  it('decides on the status read after the lock: a hotel refused a moment ago goes back for review', async () => {
    const { sut, db, notifications } = await build();
    // The first read only checks the hotel is there. The read inside the transaction is the truth.
    db.activity.findFirst
      .mockResolvedValueOnce({ id: HOTEL })
      .mockResolvedValueOnce(hotelRow({ status: 'BLOCKED' }))
      .mockResolvedValue(hotelRow({ status: 'PENDING' }));
    await sut.updateForVendor(USER, HOTEL, { extraBedPrice: 150 });
    expect(rowWrite(db)).toEqual({ status: 'PENDING' });
    expect(notifications.notifyAdmins).toHaveBeenCalledTimes(1);
  });

  it('tells nobody while the hotel waits or is switched off', async () => {
    for (const status of ['PENDING', 'INACTIVE']) {
      const { sut, db, notifications } = await build();
      db.activity.findFirst.mockResolvedValue(hotelRow({ status }));
      await sut.updateForVendor(USER, HOTEL, { titleEn: 'Another name', coverImage: null, descriptionEn: '' });
      expect(rowWrite(db)).not.toHaveProperty('status');
      expect(notifications.notifyAdmins).not.toHaveBeenCalled();
    }
  });
});

describe('HotelsService: an admin edits a hotel', () => {
  it('never notifies admins, whatever changed', async () => {
    for (const status of ['ACTIVE', 'BLOCKED']) {
      const { sut, db, notifications } = await build();
      db.activity.findFirst.mockResolvedValue(hotelRow({ status }));
      await sut.updateForAdmin(HOTEL, { titleEn: 'Renamed by admin', gallery: [] }, undefined);
      expect(rowWrite(db)).toMatchObject({ titleEn: 'Renamed by admin' });
      expect(rowWrite(db)).not.toHaveProperty('status');
      expect(notifications.notifyAdmins).not.toHaveBeenCalled();
      expect(notifications.send).not.toHaveBeenCalled();
    }
  });

  it('may set and clear the star class', async () => {
    const { sut, db } = await build();
    db.activity.findFirst.mockResolvedValue(hotelRow({ status: 'PENDING' }));
    await sut.updateForAdmin(HOTEL, {}, 5);
    expect(argOf(db.hotelDetails.upsert)).toEqual({
      where: { activityId: HOTEL },
      update: { starRating: 5 },
      create: { activityId: HOTEL, starRating: 5 },
    });
    await sut.updateForAdmin(HOTEL, {}, null);
    expect(argOf(db.hotelDetails.upsert, 1).update).toEqual({ starRating: null });
  });
});

// ─── Details: what is written ────────────────────────────────────────────────

describe('HotelsService: saving details', () => {
  it('never writes a star class or a commission on the vendor path', async () => {
    const { sut, db } = await build();
    await sut.updateForVendor(USER, HOTEL, { amenities: ['WIFI'], freeCancelHours: 12, titleEn: 'Sea Hotel Doha' });
    const settings = argOf(db.hotelDetails.upsert);
    for (const part of [settings.update, settings.create, rowWrite(db)]) {
      expect(part).not.toHaveProperty('starRating');
      expect(part).not.toHaveProperty('commissionPct');
    }
  });

  it('never takes the price, the capacity or the status from the request', async () => {
    const { sut, db } = await build();
    await sut.updateForVendor(USER, HOTEL, {
      titleEn: 'Sea Hotel Doha',
      // What a tampered request would carry if the body check let it through.
      ...({ pricePerPerson: 1, capacity: 999, status: 'ACTIVE', slug: 'x', vendorId: 'v' } as object),
    });
    expect(rowWrite(db)).toEqual({ titleEn: 'Sea Hotel Doha' });
    expect(db.hotelDetails.upsert).not.toHaveBeenCalled();
  });

  it('stores amenities in the order of the fixed list', async () => {
    const { sut, db } = await build();
    await sut.updateForVendor(USER, HOTEL, { amenities: ['SPA', 'WIFI', 'GYM'] });
    expect(argOf(db.hotelDetails.upsert).update).toEqual({ amenities: ['WIFI', 'GYM', 'SPA'] });
  });

  it('moves updatedAt when only the settings changed', async () => {
    const { sut, db } = await build();
    await sut.updateForVendor(USER, HOTEL, { freeCancelHours: 12 });
    // The lock is a write of updatedAt, so no second write is needed.
    expect(hotelRowWrites(db)).toEqual([LOCK]);
    expect(argOf(db.hotelDetails.upsert).update).toEqual({ freeCancelHours: 12 });
  });

  it('works out price and capacity again when the kids policy changes', async () => {
    const { sut, db } = await build();
    db.hotelRoomType.findMany.mockResolvedValue([sellableRoom()]); // 10 rooms, 2 adults, 1 child
    db.hotelDetails.findUnique.mockResolvedValue({ freeKidsDontCount: true });
    await sut.updateForVendor(USER, HOTEL, { freeKidsDontCount: true });
    expect(db.activity.update).toHaveBeenLastCalledWith({
      where: { id: HOTEL },
      data: { pricePerPerson: '650.00', capacity: 40 },
    });
  });

  it('does not work them out for other changes', async () => {
    const { sut, db } = await build();
    await sut.updateForVendor(USER, HOTEL, { titleEn: 'Sea Hotel Doha', extraBedPrice: 150 });
    expect(db.hotelRoomType.findMany).not.toHaveBeenCalled();
    expect(writesAfterLock(db)).toEqual([{ where: { id: HOTEL }, data: { titleEn: 'Sea Hotel Doha' } }]);
  });

  it('takes the hotel out of its area when the city changes', async () => {
    const { sut, db } = await build();
    db.city.findUnique.mockResolvedValue({ id: 'city-2', countryId: 'country-1', lat: null, lng: null });
    await sut.updateForVendor(USER, HOTEL, { cityId: 'city-2' });
    expect(db.city.findUnique).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'city-2' } }));
    expect(rowWrite(db)).toMatchObject({ cityId: 'city-2' });
    expect(argOf(db.hotelDetails.upsert).update).toEqual({ areaId: null });
    expect(db.area.findUnique).not.toHaveBeenCalled();
  });

  it('keeps the area when the same city is sent again', async () => {
    const { sut, db } = await build();
    await sut.updateForVendor(USER, HOTEL, { cityId: 'city-1' });
    expect(db.hotelDetails.upsert).not.toHaveBeenCalled();
    expect(db.city.findUnique).not.toHaveBeenCalled();
  });

  it('refuses a city outside the vendor country', async () => {
    const { sut, db } = await build();
    db.city.findUnique.mockResolvedValue({ id: 'city-9', countryId: 'country-2', lat: null, lng: null });
    const attempt = sut.updateForVendor(USER, HOTEL, { cityId: 'city-9' });
    await expect(attempt).rejects.toBeInstanceOf(BadRequestException);
    await expect(attempt).rejects.toMatchObject({ errorCode: 'HOTEL.CITY_NOT_IN_COUNTRY' });
    expect(writesAfterLock(db)).toEqual([]);
  });

  it('checks a new area against the new city', async () => {
    const { sut, db } = await build();
    db.city.findUnique.mockResolvedValue({ id: 'city-2', countryId: 'country-1', lat: null, lng: null });
    db.area.findUnique.mockResolvedValue({ id: 'area-2', cityId: 'city-2' });
    await sut.updateForVendor(USER, HOTEL, { cityId: 'city-2', areaId: 'area-2' });
    expect(argOf(db.hotelDetails.upsert).update).toEqual({ areaId: 'area-2' });

    // area-1 belongs to city-1, the hotel's old city.
    db.area.findUnique.mockResolvedValue({ id: 'area-1', cityId: 'city-1' });
    await expect(sut.updateForVendor(USER, HOTEL, { cityId: 'city-2', areaId: 'area-1' })).rejects.toMatchObject({
      errorCode: 'HOTEL.AREA_NOT_IN_CITY',
    });
  });

  it('refuses an area of another city when the city stays', async () => {
    const { sut, db } = await build();
    db.area.findUnique.mockResolvedValue({ id: 'area-7', cityId: 'city-2' });
    await expect(sut.updateForVendor(USER, HOTEL, { areaId: 'area-7' })).rejects.toMatchObject({
      errorCode: 'HOTEL.AREA_NOT_IN_CITY',
    });
    expect(db.hotelDetails.upsert).not.toHaveBeenCalled();
  });

  it('refuses more photos than a hotel may have, the cover included', async () => {
    const { sut, db } = await build();
    const gallery = Array.from({ length: HOTEL_LIMITS.maxPhotos }, (_, i) => `/p${i}.webp`);
    const attempt = sut.updateForVendor(USER, HOTEL, { gallery });
    await expect(attempt).rejects.toBeInstanceOf(BadRequestException);
    await expect(attempt).rejects.toMatchObject({ errorCode: 'HOTEL.TOO_MANY_PHOTOS' });
    expect(writesAfterLock(db)).toEqual([]);

    await expect(sut.updateForVendor(USER, HOTEL, { gallery: gallery.slice(1) })).resolves.toBeDefined();
  });
});

describe('HotelsService: each photo is stored once', () => {
  it('drops a repeat in the gallery and keeps the first one', async () => {
    const { sut, db } = await build();
    await sut.updateForVendor(USER, HOTEL, { gallery: ['/a.webp', '/c.webp', '/a.webp', '/c.webp', '/d.webp'] });
    expect(rowWrite(db)).toEqual({ gallery: ['/a.webp', '/c.webp', '/d.webp'] });
  });

  it('takes the cover photo out of a gallery that names it', async () => {
    const { sut, db } = await build();
    // The hotel's cover is /cover.webp.
    await sut.updateForVendor(USER, HOTEL, { gallery: ['/cover.webp', '/a.webp'] });
    expect(rowWrite(db)).toEqual({ gallery: ['/a.webp'] });
  });

  it('takes a new cover out of the gallery sent with it', async () => {
    const { sut, db } = await build();
    await sut.updateForVendor(USER, HOTEL, { coverImage: '/new.webp', gallery: ['/new.webp', '/a.webp', '/cover.webp'] });
    // The old cover may stay in the gallery: it is no longer the cover.
    expect(rowWrite(db)).toEqual({ coverImage: '/new.webp', gallery: ['/a.webp', '/cover.webp'] });
  });

  it('takes a gallery photo that becomes the cover out of the saved gallery', async () => {
    const { sut, db, notifications } = await build();
    // Saved gallery: /a.webp and /b.webp. Only the cover is sent.
    await sut.updateForVendor(USER, HOTEL, { coverImage: '/b.webp' });
    expect(rowWrite(db)).toEqual({ coverImage: '/b.webp', gallery: ['/a.webp'] });
    expect(argOf(notifications.notifyAdmins).message).toContain('cover photo, photos');
  });

  it('leaves the saved gallery alone when the new cover is not in it', async () => {
    const { sut, db } = await build();
    await sut.updateForVendor(USER, HOTEL, { coverImage: '/new.webp' });
    expect(rowWrite(db)).toEqual({ coverImage: '/new.webp' });
  });

  it('leaves the saved gallery alone when the cover is removed', async () => {
    const { sut, db } = await build();
    // Only a hotel that is not live may lose its cover.
    db.activity.findFirst.mockResolvedValue(hotelRow({ status: 'INACTIVE' }));
    await sut.updateForVendor(USER, HOTEL, { coverImage: null });
    expect(rowWrite(db)).toEqual({ coverImage: null });
  });

  it('counts the photos after the repeats are dropped', async () => {
    const { sut, db } = await build();
    const nine = Array.from({ length: HOTEL_LIMITS.maxPhotos - 1 }, (_, i) => `/p${i}.webp`);
    // Nine photos, the cover and one repeat: eleven sent, nine to store.
    await expect(
      sut.updateForVendor(USER, HOTEL, { gallery: ['/cover.webp', ...nine, '/p0.webp'] }),
    ).resolves.toBeDefined();
    expect(rowWrite(db)).toEqual({ gallery: nine });
  });

  it('does not report a gallery that only lost its repeats as a change', async () => {
    const { sut, notifications } = await build();
    // The same two photos as saved, one of them twice.
    await sut.updateForVendor(USER, HOTEL, { gallery: ['/a.webp', '/b.webp', '/a.webp'] });
    expect(notifications.notifyAdmins).not.toHaveBeenCalled();
  });
});

describe('HotelsService: one change to a hotel at a time', () => {
  const HOTEL_WRITES: [string, (sut: HotelsService) => Promise<unknown>][] = [
    ['a vendor saves the details', (sut) => sut.updateForVendor(USER, HOTEL, { titleEn: 'Sea Hotel Doha' })],
    ['an admin saves the details', (sut) => sut.updateForAdmin(HOTEL, { descriptionEn: 'New text.' }, 5)],
    ['an admin sets the commission', (sut) => sut.setCommission(HOTEL, 10)],
    ['an admin changes the status', (sut) => sut.setStatus(HOTEL, { status: 'INACTIVE' })],
    ['an admin refuses the hotel', (sut) => sut.setStatus(HOTEL, { status: 'BLOCKED', reason: 'Not a hotel.' })],
  ];

  it.each(HOTEL_WRITES)('%s: the lock is the first statement of the transaction', async (_name, write) => {
    const { sut, db, prisma } = await build();
    await write(sut);

    const order = callOrder(prisma);
    expect(order.filter((name) => name === '$transaction')).toHaveLength(1);
    const inside = order.slice(order.indexOf('$transaction') + 1);
    expect(inside[0]).toBe('activity.update');
    expect(hotelRowWrites(db)[0]).toEqual(LOCK);
    // Nothing is written to a hotel before the lock.
    const before = order.slice(0, order.indexOf('$transaction'));
    expect(before.filter((name) => !/\.(findFirst|findUnique|findMany|count)$/.test(name))).toEqual([]);
  });

  it('reads the hotel it decides on after the lock', async () => {
    for (const write of [HOTEL_WRITES[0][1], HOTEL_WRITES[1][1], HOTEL_WRITES[3][1]]) {
      const { sut, prisma } = await build();
      await write(sut);
      const order = callOrder(prisma);
      const inside = order.slice(order.indexOf('$transaction') + 1);
      expect(inside.slice(0, 2)).toEqual(['activity.update', 'activity.findFirst']);
    }
  });

  it('keeps a live hotel complete when it went live a moment ago', async () => {
    const { sut, db } = await build();
    // The request arrived while the hotel was switched off. It is live by the time the lock is taken.
    db.activity.findFirst.mockResolvedValueOnce({ id: HOTEL }).mockResolvedValue(hotelRow({ status: 'ACTIVE' }));
    await expect(sut.updateForVendor(USER, HOTEL, { descriptionEn: '' })).rejects.toMatchObject({
      errorCode: 'HOTEL.NOT_READY',
      response: { params: { missing: 'DESCRIPTION' } },
    });
    expect(writesAfterLock(db)).toEqual([]);
  });
});

describe('HotelsService: a live hotel keeps what it needed to go live', () => {
  it('refuses to empty a field guests need', async () => {
    const cases: [Record<string, unknown>, string][] = [
      [{ coverImage: null }, 'PHOTO'],
      [{ descriptionEn: '' }, 'DESCRIPTION'],
      [{ descriptionAr: '  ' }, 'DESCRIPTION'],
      [{ locationAddress: '' }, 'ADDRESS'],
    ];
    for (const [change, missing] of cases) {
      const { sut, db } = await build();
      const attempt = sut.updateForVendor(USER, HOTEL, change);
      await expect(attempt).rejects.toBeInstanceOf(ConflictException);
      await expect(attempt).rejects.toMatchObject({ errorCode: 'HOTEL.NOT_READY' });
      await expect(attempt).rejects.toMatchObject({ response: { params: { missing } } });
      // Refused after the lock: the transaction ends there and nothing is saved.
      expect(writesAfterLock(db)).toEqual([]);
      expect(db.hotelDetails.upsert).not.toHaveBeenCalled();
    }
  });

  it('refuses an admin who removes the star class of a live hotel', async () => {
    const { sut, db } = await build();
    await expect(sut.updateForAdmin(HOTEL, {}, null)).rejects.toMatchObject({
      errorCode: 'HOTEL.NOT_READY',
      response: { params: { missing: 'STARS' } },
    });
    expect(db.hotelDetails.upsert).not.toHaveBeenCalled();
  });

  it('lets a hotel that is not live be emptied', async () => {
    const { sut, db } = await build();
    db.activity.findFirst.mockResolvedValue(hotelRow({ status: 'INACTIVE' }));
    await expect(sut.updateForAdmin(HOTEL, { coverImage: null, descriptionEn: '' }, null)).resolves.toBeDefined();
    expect(rowWrite(db)).toMatchObject({ coverImage: null, descriptionEn: '' });
  });
});

// ─── Commission ──────────────────────────────────────────────────────────────

describe('HotelsService: commission', () => {
  it('saves a percentage, or null for the vendor usual commission', async () => {
    const { sut, db } = await build();
    await sut.setCommission(HOTEL, 12.5);
    expect(db.hotelDetails.upsert).toHaveBeenCalledWith({
      where: { activityId: HOTEL },
      update: { commissionPct: 12.5 },
      create: { activityId: HOTEL, commissionPct: 12.5 },
    });
    await sut.setCommission(HOTEL, null);
    expect(argOf(db.hotelDetails.upsert, 1).update).toEqual({ commissionPct: null });
  });

  it('touches nothing else and tells nobody', async () => {
    const { sut, db, notifications } = await build();
    await sut.setCommission(HOTEL, 8);
    // Only the lock touches the hotel's row.
    expect(hotelRowWrites(db)).toEqual([LOCK]);
    expect(notifications.send).not.toHaveBeenCalled();
    expect(notifications.notifyAdmins).not.toHaveBeenCalled();
  });

  it('loads the hotel for the change without reading its commission', async () => {
    const { sut, db } = await build();
    await sut.setCommission(HOTEL, 8);
    expect(argOf(db.activity.findFirst).select).toBe(HOTEL_WORK_SELECT);
  });
});

// ─── Status ──────────────────────────────────────────────────────────────────

describe('HotelsService: going live', () => {
  const pending = (over: Record<string, unknown> = {}) => hotelRow({ status: 'PENDING', ...over });

  it('refuses a hotel that is not ready and says what is missing', async () => {
    const { sut, db, notifications } = await build();
    db.activity.findFirst.mockResolvedValue(
      pending({
        descriptionEn: '',
        locationAddress: '',
        coverImage: null,
        hotelDetails: { ...hotelRow().hotelDetails, starRating: null },
        hotelRoomTypes: [],
      }),
    );
    const attempt = sut.setStatus(HOTEL, { status: 'ACTIVE' });
    await expect(attempt).rejects.toBeInstanceOf(ConflictException);
    await expect(attempt).rejects.toMatchObject({
      errorCode: 'HOTEL.NOT_READY',
      response: { params: { missing: 'STARS,DESCRIPTION,ADDRESS,PHOTO,ROOM_TYPE' } },
    });
    expect(writesAfterLock(db)).toEqual([]);
    expect(notifications.send).not.toHaveBeenCalled();
  });

  it('refuses a hotel whose only room type still waits or has no price on sale', async () => {
    const rooms = [
      [sellableRoom({ status: 'PENDING' })],
      [sellableRoom({ rates: [{ kind: 'REFUNDABLE', pricePerNight: dec('650'), isActive: false }] })],
      [sellableRoom({ rates: [] })],
    ];
    for (const hotelRoomTypes of rooms) {
      const { sut, db } = await build();
      db.activity.findFirst.mockResolvedValue(pending({ hotelRoomTypes }));
      await expect(sut.setStatus(HOTEL, { status: 'ACTIVE' })).rejects.toMatchObject({
        errorCode: 'HOTEL.NOT_READY',
        response: { params: { missing: 'ROOM_TYPE' } },
      });
    }
  });

  it('refuses a hotel with no settings row at all', async () => {
    const { sut, db } = await build();
    db.activity.findFirst.mockResolvedValue(pending({ hotelDetails: null }));
    await expect(sut.setStatus(HOTEL, { status: 'ACTIVE' })).rejects.toMatchObject({
      response: { params: { missing: 'STARS' } },
    });
  });

  it('puts a ready hotel live and tells the vendor', async () => {
    const { sut, db, notifications } = await build();
    db.activity.findFirst.mockResolvedValue(pending());
    await sut.setStatus(HOTEL, { status: 'ACTIVE' });
    expect(db.activity.update).toHaveBeenCalledWith({ where: { id: HOTEL }, data: { status: 'ACTIVE' } });
    expect(notifications.send).toHaveBeenCalledTimes(1);
    expect(notifications.send).toHaveBeenCalledWith({
      userId: USER,
      type: 'ACTIVITY_APPROVED',
      title: 'Hotel approved',
      message: expect.stringContaining('hotel "Sea Hotel"'),
      link: `/vendor/sea-hotels/hotels/${HOTEL}`,
    });
    expect(notifications.notifyAdmins).not.toHaveBeenCalled();
  });

  it('says nothing twice: approving a live hotel again changes nothing', async () => {
    const { sut, db, notifications } = await build();
    await sut.setStatus(HOTEL, { status: 'ACTIVE' });
    expect(hotelRowWrites(db)).toEqual([LOCK]);
    expect(notifications.send).not.toHaveBeenCalled();
  });

  it('checks the hotel as it is after the lock, not as it was when the request arrived', async () => {
    const { sut, db, notifications } = await build();
    // The vendor emptied the description while the admin pressed "put live".
    db.activity.findFirst
      .mockResolvedValueOnce({ id: HOTEL })
      .mockResolvedValue(pending({ descriptionEn: '' }));
    await expect(sut.setStatus(HOTEL, { status: 'ACTIVE' })).rejects.toMatchObject({
      errorCode: 'HOTEL.NOT_READY',
      response: { params: { missing: 'DESCRIPTION' } },
    });
    expect(writesAfterLock(db)).toEqual([]);
    expect(notifications.send).not.toHaveBeenCalled();
  });
});

describe('HotelsService: blocking and switching off', () => {
  it('needs a reason to block', async () => {
    const { sut, db } = await build();
    for (const reason of [undefined, '', '   ']) {
      const attempt = sut.setStatus(HOTEL, { status: 'BLOCKED', reason });
      await expect(attempt).rejects.toBeInstanceOf(BadRequestException);
      await expect(attempt).rejects.toMatchObject({ errorCode: 'HOTEL.REASON_REQUIRED' });
    }
    expect(db.activity.update).not.toHaveBeenCalled();
  });

  it('blocks with a reason the vendor can read', async () => {
    const { sut, db, notifications } = await build();
    await sut.setStatus(HOTEL, { status: 'BLOCKED', reason: '  The photos are not of this hotel.  ' });
    expect(db.activity.update).toHaveBeenCalledWith({ where: { id: HOTEL }, data: { status: 'BLOCKED' } });
    expect(notifications.send).toHaveBeenCalledWith({
      userId: USER,
      type: 'ACTIVITY_REJECTED',
      title: 'Hotel not approved',
      message: expect.stringContaining('Reason: The photos are not of this hotel.'),
      link: `/vendor/sea-hotels/hotels/${HOTEL}`,
    });
  });

  it('blocks without the go-live check', async () => {
    const { sut, db } = await build();
    db.activity.findFirst.mockResolvedValue(hotelRow({ status: 'PENDING', coverImage: null, hotelRoomTypes: [] }));
    await expect(sut.setStatus(HOTEL, { status: 'BLOCKED', reason: 'Not a hotel.' })).resolves.toBeDefined();
    await expect(sut.setStatus(HOTEL, { status: 'INACTIVE' })).resolves.toBeDefined();
  });

  it('switches a hotel off without telling the vendor', async () => {
    const { sut, db, notifications } = await build();
    await sut.setStatus(HOTEL, { status: 'INACTIVE' });
    expect(db.activity.update).toHaveBeenCalledWith({ where: { id: HOTEL }, data: { status: 'INACTIVE' } });
    expect(notifications.send).not.toHaveBeenCalled();
    expect(notifications.notifyAdmins).not.toHaveBeenCalled();
  });
});
