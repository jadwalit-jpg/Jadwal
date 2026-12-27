/**
 * HotelRoomTypesService with the database replaced by a test double.
 *
 * Covers: occupancy and the room-type limit, the two rates, who may change a
 * room type's status, which vendor edits an admin hears about, and the price
 * and capacity kept on the hotel's row after every change.
 */

import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { Prisma } from '@prisma/client';
import { makePrismaMock as makeDb } from '../../test/mocks/prisma.mock'; // the shared Prisma test double
import { NotificationService } from '../common/services/notification.service';
import { PrismaService } from '../prisma/prisma.service';
import { HotelAccessService, HotelCaller, syncHotelRow } from './hotel-access.service';
import { HOTEL_LIMITS } from './hotel-constants';
import { ROOM_TYPE_SELECT } from './hotel-mappers';
import { HotelNotifier } from './hotel-notifier.service';
import { HotelRoomTypesService } from './hotel-room-types.service';

const HOTEL = 'hotel-1';
const ROOM = 'room-1';
const USER = 'user-1';
const AS_VENDOR: HotelCaller = { role: 'VENDOR', userId: USER };
const AS_ADMIN: HotelCaller = { role: 'ADMIN', userId: 'admin-1' };
const APPROVED_AT = new Date('2027-01-05T10:00:00.000Z');

/** What a jest.fn() was called with: the first argument of call number `call`. */
const argOf = (fn: jest.Mock, call = 0) => fn.mock.calls[call][0]; // reads the test double

const dec = (value: string) => new Prisma.Decimal(value);

const VENDOR = {
  id: 'vendor-1',
  userId: USER,
  slug: 'sea-hotels',
  countryId: 'country-1',
  status: 'ACTIVE',
  businessNameEn: 'Sea Hotels',
};

/** An approved room type on sale: 2 adults, no extra bed, 10 rooms, one rate. */
const roomRow = (over: Record<string, unknown> = {}) => ({
  id: ROOM,
  nameEn: 'Deluxe King',
  nameAr: 'غرفة ديلوكس',
  descriptionEn: 'Sea view.',
  descriptionAr: '',
  photos: ['/r1.webp'],
  bedType: 'KING',
  sizeSqm: 40,
  baseAdults: 2,
  maxAdults: 2,
  maxKids: 1,
  maxExtraBeds: 0,
  totalRooms: 10,
  minNights: 1,
  sortOrder: 0,
  status: 'ACTIVE',
  statusReason: null,
  approvedAt: APPROVED_AT,
  rates: [{ kind: 'REFUNDABLE', pricePerNight: dec('650'), isActive: true }],
  ...over,
});

const hotelRow = (rooms: unknown[] = [roomRow()]) => ({
  id: HOTEL,
  status: 'ACTIVE',
  titleEn: 'Sea Hotel',
  hotelDetails: null,
  hotelRoomTypes: rooms,
  vendorId: VENDOR.id,
  countryId: VENDOR.countryId,
  vendor: VENDOR,
});

const CREATE = {
  nameEn: 'Family Suite',
  nameAr: 'جناح عائلي',
  bedType: 'MIXED',
  baseAdults: 2,
  maxAdults: 4,
  maxExtraBeds: 2,
  totalRooms: 6,
};

async function build(room: Record<string, unknown> | null = roomRow()) {
  const prisma = makeDb();
  const notifications = {
    send: jest.fn().mockResolvedValue(undefined),
    notifyAdmins: jest.fn().mockResolvedValue(undefined),
  };
  const mod = await Test.createTestingModule({
    providers: [
      HotelRoomTypesService,
      HotelAccessService,
      HotelNotifier,
      { provide: PrismaService, useValue: prisma },
      { provide: NotificationService, useValue: notifications },
    ],
  }).compile();

  const db = prisma._client;
  db.vendor.findUnique.mockResolvedValue(VENDOR);
  db.activity.findFirst.mockResolvedValue(hotelRow(room ? [room] : []));
  // Two reads share this call: the last sortOrder (it sorts) and the room type itself.
  db.hotelRoomType.findFirst.mockImplementation(async (query: { orderBy?: unknown }) =>
    query.orderBy ? { sortOrder: 4 } : room,
  );
  db.hotelRoomType.create.mockResolvedValue({ id: ROOM });
  return { sut: mod.get(HotelRoomTypesService), db, notifications, transaction: prisma.$transaction, prisma };
}

type Db = Awaited<ReturnType<typeof build>>['db'];

/** The lock: the first statement of every change to a hotel. It only moves updatedAt. */
const LOCK = { where: { id: HOTEL }, data: { updatedAt: expect.any(Date) }, select: { id: true } };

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

/** The room type is `first` when the request arrives and `then` once the lock is taken. */
function changesMeanwhile(db: Db, first: Record<string, unknown>, then: Record<string, unknown> | null) {
  db.hotelRoomType.findFirst.mockResolvedValueOnce(first).mockResolvedValue(then);
}

/** The price and capacity sync wrote the hotel's row. */
function expectSynced(db: Db, data?: { pricePerPerson: string; capacity: number }) {
  expect(db.hotelRoomType.findMany).toHaveBeenCalledWith(
    expect.objectContaining({ where: { activityId: HOTEL, deletedAt: null } }),
  );
  expect(db.activity.update).toHaveBeenCalledWith({
    where: { id: HOTEL },
    data: data ?? { pricePerPerson: expect.any(String), capacity: expect.any(Number) },
  });
}

// ─── Price and capacity on the hotel's row ───────────────────────────────────

describe('syncHotelRow', () => {
  it('writes the lowest price on sale and the capacity', async () => {
    const { db } = await build();
    db.hotelRoomType.findMany.mockResolvedValue([
      roomRow({ totalRooms: 10, maxAdults: 2, maxKids: 1 }),
      roomRow({
        status: 'PENDING',
        totalRooms: 4,
        maxAdults: 4,
        maxKids: 2,
        rates: [{ kind: 'REFUNDABLE', pricePerNight: dec('300'), isActive: true }],
      }),
    ]);
    db.hotelDetails.findUnique.mockResolvedValue({ freeKidsDontCount: false });
    await syncHotelRow(db as unknown as Prisma.TransactionClient, HOTEL);
    // The cheaper room type still waits for an admin, so 650 is the price.
    // Capacity counts both: 10 x 3 + 4 x 6.
    expectSynced(db, { pricePerPerson: '650.00', capacity: 54 });
  });

  it('counts children twice when free children are not counted', async () => {
    const { db } = await build();
    db.hotelRoomType.findMany.mockResolvedValue([roomRow({ totalRooms: 10, maxAdults: 2, maxKids: 1 })]);
    db.hotelDetails.findUnique.mockResolvedValue({ freeKidsDontCount: true });
    await syncHotelRow(db as unknown as Prisma.TransactionClient, HOTEL);
    expectSynced(db, { pricePerPerson: '650.00', capacity: 40 });
  });

  it('writes 0.00 and 1 for a hotel with nothing on sale', async () => {
    const { db } = await build();
    await syncHotelRow(db as unknown as Prisma.TransactionClient, HOTEL);
    expectSynced(db, { pricePerPerson: '0.00', capacity: 1 });
  });

  it('leaves removed room types out of the read', async () => {
    const { db } = await build();
    await syncHotelRow(db as unknown as Prisma.TransactionClient, HOTEL);
    expect(argOf(db.hotelRoomType.findMany).where).toEqual({ activityId: HOTEL, deletedAt: null });
  });
});

// ─── Create ──────────────────────────────────────────────────────────────────

describe('HotelRoomTypesService: create', () => {
  it('refuses a room that holds more adults than its beds allow', async () => {
    const { sut, db } = await build();
    const cases = [
      { ...CREATE, baseAdults: 3, maxAdults: 2 }, // price covers more than the room holds
      { ...CREATE, baseAdults: 2, maxAdults: 3, maxExtraBeds: 0 },
      { ...CREATE, baseAdults: 2, maxAdults: 3, maxExtraBeds: undefined }, // no extra beds by default
      { ...CREATE, baseAdults: 2, maxAdults: 5, maxExtraBeds: 2 },
    ];
    for (const dto of cases) {
      const attempt = sut.create(AS_VENDOR, HOTEL, dto);
      await expect(attempt).rejects.toBeInstanceOf(BadRequestException);
      await expect(attempt).rejects.toMatchObject({ errorCode: 'HOTEL.ROOM_OCCUPANCY' });
    }
    expect(db.hotelRoomType.create).not.toHaveBeenCalled();
  });

  it('refuses one room type more than a hotel may have', async () => {
    const { sut, db } = await build();
    db.hotelRoomType.count.mockResolvedValue(HOTEL_LIMITS.maxRoomTypes);
    const attempt = sut.create(AS_VENDOR, HOTEL, CREATE);
    await expect(attempt).rejects.toBeInstanceOf(ConflictException);
    await expect(attempt).rejects.toMatchObject({
      errorCode: 'HOTEL.TOO_MANY_ROOM_TYPES',
      response: { params: { max: HOTEL_LIMITS.maxRoomTypes } },
    });
    // Removed room types do not count.
    expect(db.hotelRoomType.count).toHaveBeenCalledWith({ where: { activityId: HOTEL, deletedAt: null } });
    expect(db.hotelRoomType.create).not.toHaveBeenCalled();
  });

  it('allows the last one', async () => {
    const { sut, db } = await build();
    db.hotelRoomType.count.mockResolvedValue(HOTEL_LIMITS.maxRoomTypes - 1);
    await expect(sut.create(AS_VENDOR, HOTEL, CREATE)).resolves.toBeDefined();
  });

  it('saves a new room type as PENDING, last in the list, with the usual values', async () => {
    const { sut, db } = await build();
    await sut.create(AS_VENDOR, HOTEL, CREATE);
    expect(argOf(db.hotelRoomType.create).data).toEqual({
      activityId: HOTEL,
      nameEn: 'Family Suite',
      nameAr: 'جناح عائلي',
      descriptionEn: '',
      descriptionAr: '',
      photos: [],
      bedType: 'MIXED',
      sizeSqm: null,
      baseAdults: 2,
      maxAdults: 4,
      maxKids: 0,
      maxExtraBeds: 2,
      totalRooms: 6,
      minNights: 1,
      sortOrder: 5,
      status: 'PENDING',
      rates: { create: [] },
    });
  });

  it('stores each photo once', async () => {
    const { sut, db } = await build();
    await sut.create(AS_VENDOR, HOTEL, { ...CREATE, photos: ['/a.webp', '/b.webp', '/a.webp', '/b.webp', '/c.webp'] });
    expect(argOf(db.hotelRoomType.create).data.photos).toEqual(['/a.webp', '/b.webp', '/c.webp']);
  });

  it('counts the room types and finds the last place after the lock', async () => {
    const { sut, prisma } = await build();
    await sut.create(AS_VENDOR, HOTEL, CREATE);
    const order = callOrder(prisma);
    const inside = order.slice(order.indexOf('$transaction') + 1);
    expect(inside.slice(0, 4)).toEqual([
      'activity.update',
      'hotelRoomType.count',
      'hotelRoomType.findFirst',
      'hotelRoomType.create',
    ]);
  });

  it('is PENDING for an admin too, and never approved at creation', async () => {
    const { sut, db } = await build();
    await sut.create(AS_ADMIN, HOTEL, { ...CREATE, ...({ status: 'ACTIVE', approvedAt: new Date() } as object) });
    const data = argOf(db.hotelRoomType.create).data;
    expect(data.status).toBe('PENDING');
    expect(data).not.toHaveProperty('approvedAt');
  });

  it('puts the first room type of a hotel at place 0', async () => {
    const { sut, db } = await build(null);
    db.hotelRoomType.findFirst.mockImplementation(async (query: { orderBy?: unknown }) =>
      query.orderBy ? null : roomRow(),
    );
    await sut.create(AS_VENDOR, HOTEL, CREATE);
    expect(argOf(db.hotelRoomType.create).data.sortOrder).toBe(0);
  });

  it('saves the rates that were sent, each under its kind', async () => {
    const { sut, db } = await build();
    await sut.create(AS_VENDOR, HOTEL, {
      ...CREATE,
      rates: {
        refundable: { pricePerNight: 900, isActive: true },
        nonRefundable: { pricePerNight: 780.5, isActive: false },
      },
    });
    expect(argOf(db.hotelRoomType.create).data.rates).toEqual({
      create: [
        { kind: 'REFUNDABLE', pricePerNight: 900, isActive: true },
        { kind: 'NON_REFUNDABLE', pricePerNight: 780.5, isActive: false },
      ],
    });

    await sut.create(AS_VENDOR, HOTEL, { ...CREATE, rates: { nonRefundable: { pricePerNight: 500, isActive: true } } });
    expect(argOf(db.hotelRoomType.create, 1).data.rates).toEqual({
      create: [{ kind: 'NON_REFUNDABLE', pricePerNight: 500, isActive: true }],
    });
  });

  it('works out the hotel price and capacity in the transaction that saves the room type', async () => {
    const { sut, db, transaction } = await build();
    db.hotelRoomType.findMany.mockResolvedValue([roomRow()]);
    await sut.create(AS_VENDOR, HOTEL, CREATE);
    expect(transaction).toHaveBeenCalledTimes(1);
    expectSynced(db, { pricePerPerson: '650.00', capacity: 30 });
  });

  it('tells admins when a vendor adds a room type', async () => {
    const { sut, notifications } = await build(roomRow({ nameEn: 'Family Suite', status: 'PENDING', approvedAt: null }));
    await sut.create(AS_VENDOR, HOTEL, CREATE);
    expect(notifications.notifyAdmins).toHaveBeenCalledTimes(1);
    expect(notifications.notifyAdmins).toHaveBeenCalledWith({
      type: 'SYSTEM',
      title: 'New room type to review',
      message: expect.stringContaining('"Family Suite"'),
      link: `/admin/hotels/${HOTEL}`,
    });
  });

  it('tells nobody when an admin adds it', async () => {
    const { sut, notifications } = await build();
    await sut.create(AS_ADMIN, HOTEL, CREATE);
    expect(notifications.notifyAdmins).not.toHaveBeenCalled();
    expect(notifications.send).not.toHaveBeenCalled();
  });

  it('only reaches a hotel of the logged-in vendor', async () => {
    const { sut, db } = await build();
    await sut.create(AS_VENDOR, HOTEL, CREATE);
    expect(argOf(db.activity.findFirst).where).toEqual({
      id: HOTEL,
      listingType: 'HOTEL',
      deletedAt: null,
      vendorId: 'vendor-1',
    });

    db.activity.findFirst.mockResolvedValue(null);
    await expect(sut.create(AS_VENDOR, HOTEL, CREATE)).rejects.toBeInstanceOf(NotFoundException);
    expect(db.hotelRoomType.create).toHaveBeenCalledTimes(1);
  });
});

// ─── Update ──────────────────────────────────────────────────────────────────

describe('HotelRoomTypesService: update', () => {
  it('answers 404 for a room type of another hotel or a removed one', async () => {
    const { sut, db } = await build(null);
    await expect(sut.update(AS_VENDOR, HOTEL, ROOM, { nameEn: 'X' })).rejects.toBeInstanceOf(NotFoundException);
    expect(db.hotelRoomType.findFirst).toHaveBeenCalledWith({
      where: { id: ROOM, activityId: HOTEL, deletedAt: null },
      select: ROOM_TYPE_SELECT,
    });
    expect(db.hotelRoomType.update).not.toHaveBeenCalled();
  });

  it('judges occupancy on the room as it will be, not only on what was sent', async () => {
    // Saved: 2 adults covered, 2 at most, no extra bed.
    const { sut, db } = await build();
    await expect(sut.update(AS_ADMIN, HOTEL, ROOM, { maxAdults: 3 })).rejects.toMatchObject({
      errorCode: 'HOTEL.ROOM_OCCUPANCY',
    });
    await expect(sut.update(AS_ADMIN, HOTEL, ROOM, { baseAdults: 3 })).rejects.toMatchObject({
      errorCode: 'HOTEL.ROOM_OCCUPANCY',
    });
    expect(db.hotelRoomType.update).not.toHaveBeenCalled();

    await expect(sut.update(AS_ADMIN, HOTEL, ROOM, { maxAdults: 3, maxExtraBeds: 1 })).resolves.toBeDefined();
    await expect(sut.update(AS_ADMIN, HOTEL, ROOM, { baseAdults: 1, maxAdults: 1 })).resolves.toBeDefined();
  });

  it('refuses to take away an extra bed the room needs', async () => {
    const { sut } = await build(roomRow({ baseAdults: 2, maxAdults: 3, maxExtraBeds: 1 }));
    await expect(sut.update(AS_VENDOR, HOTEL, ROOM, { maxExtraBeds: 0 })).rejects.toMatchObject({
      errorCode: 'HOTEL.ROOM_OCCUPANCY',
    });
  });

  it('writes only what was sent', async () => {
    const { sut, db } = await build();
    await sut.update(AS_ADMIN, HOTEL, ROOM, { totalRooms: 8, sizeSqm: null });
    expect(db.hotelRoomType.update).toHaveBeenCalledWith({
      where: { id: ROOM },
      data: { totalRooms: 8, sizeSqm: null },
    });
  });

  it('adds or changes a rate by its kind and never removes one', async () => {
    const { sut, db } = await build();
    await sut.update(AS_VENDOR, HOTEL, ROOM, {
      rates: {
        refundable: { pricePerNight: 700, isActive: false },
        nonRefundable: { pricePerNight: 590, isActive: true },
      },
    });
    expect(db.hotelRoomRate.upsert).toHaveBeenCalledTimes(2);
    expect(db.hotelRoomRate.upsert).toHaveBeenCalledWith({
      where: { roomTypeId_kind: { roomTypeId: ROOM, kind: 'REFUNDABLE' } },
      update: { pricePerNight: 700, isActive: false },
      create: { roomTypeId: ROOM, kind: 'REFUNDABLE', pricePerNight: 700, isActive: false },
    });
    expect(db.hotelRoomRate.upsert).toHaveBeenCalledWith({
      where: { roomTypeId_kind: { roomTypeId: ROOM, kind: 'NON_REFUNDABLE' } },
      update: { pricePerNight: 590, isActive: true },
      create: { roomTypeId: ROOM, kind: 'NON_REFUNDABLE', pricePerNight: 590, isActive: true },
    });
    expect(db.hotelRoomRate.delete).not.toHaveBeenCalled();
    expect(db.hotelRoomRate.deleteMany).not.toHaveBeenCalled();
    // Only rates were sent, so the room type's own row is left alone.
    expect(db.hotelRoomType.update).not.toHaveBeenCalled();
  });

  it('works out the hotel price and capacity after every change', async () => {
    for (const dto of [{ totalRooms: 8 }, { rates: { refundable: { pricePerNight: 700, isActive: true } } }, {}]) {
      const { sut, db } = await build();
      await sut.update(AS_VENDOR, HOTEL, ROOM, dto);
      expectSynced(db);
    }
  });

  it('stores each photo once', async () => {
    const { sut, db } = await build();
    await sut.update(AS_ADMIN, HOTEL, ROOM, { photos: ['/a.webp', '/b.webp', '/a.webp'] });
    expect(argOf(db.hotelRoomType.update).data).toEqual({ photos: ['/a.webp', '/b.webp'] });
  });

  it('tells nobody when the same photos are sent with a repeat', async () => {
    const { sut, notifications } = await build(); // saved: ['/r1.webp']
    await sut.update(AS_VENDOR, HOTEL, ROOM, { photos: ['/r1.webp', '/r1.webp'] });
    expect(notifications.notifyAdmins).not.toHaveBeenCalled();
  });

  it('judges occupancy on the room as it is after the lock', async () => {
    const { sut, db } = await build();
    // One extra bed when the request arrived. None by the time the lock is taken.
    changesMeanwhile(db, roomRow({ maxExtraBeds: 1 }), roomRow({ maxExtraBeds: 0 }));
    await expect(sut.update(AS_ADMIN, HOTEL, ROOM, { maxAdults: 3 })).rejects.toMatchObject({
      errorCode: 'HOTEL.ROOM_OCCUPANCY',
    });
    expect(db.hotelRoomType.update).not.toHaveBeenCalled();
  });

  it('answers 404 for a room type that was removed a moment ago', async () => {
    const { sut, db } = await build();
    changesMeanwhile(db, roomRow(), null);
    await expect(sut.update(AS_VENDOR, HOTEL, ROOM, { nameEn: 'X' })).rejects.toBeInstanceOf(NotFoundException);
    expect(db.hotelRoomType.update).not.toHaveBeenCalled();
    expect(db.hotelRoomRate.upsert).not.toHaveBeenCalled();
  });
});

describe('HotelRoomTypesService: a vendor edits an approved room type', () => {
  it('saves the change at once and tells admins once', async () => {
    const { sut, db, notifications } = await build();
    await sut.update(AS_VENDOR, HOTEL, ROOM, { nameEn: 'Deluxe King Sea View', photos: ['/r1.webp', '/r2.webp'] });
    expect(argOf(db.hotelRoomType.update).data).toEqual({
      nameEn: 'Deluxe King Sea View',
      photos: ['/r1.webp', '/r2.webp'],
    });
    expect(notifications.notifyAdmins).toHaveBeenCalledTimes(1);
    expect(notifications.notifyAdmins).toHaveBeenCalledWith({
      type: 'SYSTEM',
      title: 'Approved room type edited',
      message: expect.stringContaining('English name, photos'),
      link: `/admin/hotels/${HOTEL}`,
    });
  });

  it('also tells admins about an approved room type the hotel paused', async () => {
    const { sut, notifications } = await build(roomRow({ status: 'INACTIVE' }));
    await sut.update(AS_VENDOR, HOTEL, ROOM, { bedType: 'TWIN' });
    expect(notifications.notifyAdmins).toHaveBeenCalledTimes(1);
  });

  it('tells admins about each kind of review field', async () => {
    const changes = [
      { nameAr: 'اسم جديد' },
      { descriptionEn: 'New text.' },
      { descriptionAr: 'نص جديد' },
      { photos: [] },
      { bedType: 'QUEEN' },
      { sizeSqm: null },
      { baseAdults: 1, maxAdults: 1 },
      { maxAdults: 3, maxExtraBeds: 1 },
      { maxKids: 2 },
    ];
    for (const change of changes) {
      const { sut, notifications } = await build();
      await sut.update(AS_VENDOR, HOTEL, ROOM, change);
      expect(notifications.notifyAdmins).toHaveBeenCalledTimes(1);
    }
  });

  it('tells nobody when the same values are saved again', async () => {
    const { sut, notifications } = await build();
    await sut.update(AS_VENDOR, HOTEL, ROOM, {
      nameEn: 'Deluxe King',
      nameAr: 'غرفة ديلوكس',
      descriptionEn: 'Sea view.',
      descriptionAr: '',
      photos: ['/r1.webp'],
      bedType: 'KING',
      sizeSqm: 40,
      baseAdults: 2,
      maxAdults: 2,
      maxKids: 1,
      maxExtraBeds: 0,
    });
    expect(notifications.notifyAdmins).not.toHaveBeenCalled();
  });

  it('tells nobody about prices, the number of rooms or the minimum stay', async () => {
    const { sut, notifications } = await build();
    await sut.update(AS_VENDOR, HOTEL, ROOM, {
      totalRooms: 3,
      minNights: 2,
      rates: {
        refundable: { pricePerNight: 999, isActive: false },
        nonRefundable: { pricePerNight: 800, isActive: true },
      },
    });
    expect(notifications.notifyAdmins).not.toHaveBeenCalled();
    expect(notifications.send).not.toHaveBeenCalled();
  });

  it('tells nobody when an admin makes the same edit', async () => {
    const { sut, notifications } = await build();
    await sut.update(AS_ADMIN, HOTEL, ROOM, { nameEn: 'Renamed by admin', maxKids: 3 });
    expect(notifications.notifyAdmins).not.toHaveBeenCalled();
    expect(notifications.send).not.toHaveBeenCalled();
  });
});

describe('HotelRoomTypesService: a vendor edits a room type that is not approved', () => {
  const refused = () => roomRow({ status: 'BLOCKED', statusReason: 'Photos are missing.', approvedAt: null });

  it('sends a refused room type back to PENDING and tells admins', async () => {
    const { sut, db, notifications } = await build(refused());
    await sut.update(AS_VENDOR, HOTEL, ROOM, { photos: ['/r1.webp', '/r2.webp', '/r3.webp'] });
    const data = argOf(db.hotelRoomType.update).data;
    expect(data).toEqual({ photos: ['/r1.webp', '/r2.webp', '/r3.webp'], status: 'PENDING' });
    // The reason stays until the admin decides again.
    expect(data).not.toHaveProperty('statusReason');
    expect(notifications.notifyAdmins).toHaveBeenCalledTimes(1);
    expect(notifications.notifyAdmins).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'SYSTEM', title: 'Room type to review again', link: `/admin/hotels/${HOTEL}` }),
    );
  });

  it('sends it back on ANY save, a price or the room count included', async () => {
    const saves = [
      { totalRooms: 4 },
      { minNights: 2 },
      { rates: { refundable: { pricePerNight: 500, isActive: true } } },
      { rates: { nonRefundable: { pricePerNight: 400, isActive: false } } },
      // The same values again are a save too.
      { nameEn: 'Deluxe King' },
      { photos: ['/r1.webp'] },
    ];
    for (const dto of saves) {
      const { sut, db, notifications } = await build(refused());
      await sut.update(AS_VENDOR, HOTEL, ROOM, dto);
      const { rates: _rates, ...columns } = dto as Record<string, unknown>;
      expect(argOf(db.hotelRoomType.update)).toEqual({ where: { id: ROOM }, data: { ...columns, status: 'PENDING' } });
      expect(notifications.notifyAdmins).toHaveBeenCalledTimes(1);
      expect(notifications.notifyAdmins).toHaveBeenCalledWith(
        expect.objectContaining({ title: 'Room type to review again' }),
      );
    }
  });

  it('names no field when nothing a guest sees changed', async () => {
    const { sut, notifications } = await build(refused());
    await sut.update(AS_VENDOR, HOTEL, ROOM, { rates: { refundable: { pricePerNight: 500, isActive: true } } });
    expect(argOf(notifications.notifyAdmins).message).toBe(
      'The vendor edited the refused room type "Deluxe King" of the hotel "Sea Hotel". It is waiting for review again.',
    );
  });

  it('names the fields a guest sees that changed', async () => {
    const { sut, notifications } = await build(refused());
    await sut.update(AS_VENDOR, HOTEL, ROOM, { nameEn: 'Deluxe Twin', totalRooms: 4 });
    // The room count is not a field a guest sees, so it is not named.
    expect(argOf(notifications.notifyAdmins).message).toMatch(
      /of the hotel "Sea Hotel" \(English name\)\. It is waiting for review again\.$/,
    );
  });

  it('leaves it refused when the save holds no field at all', async () => {
    for (const dto of [{}, { rates: {} }]) {
      const { sut, db, notifications } = await build(refused());
      await sut.update(AS_VENDOR, HOTEL, ROOM, dto);
      expect(db.hotelRoomType.update).not.toHaveBeenCalled();
      expect(notifications.notifyAdmins).not.toHaveBeenCalled();
    }
  });

  it('sends back a room type an admin refused a moment ago', async () => {
    const { sut, db, notifications } = await build();
    // Approved when the request arrived. Refused by the time the lock is taken.
    changesMeanwhile(db, roomRow(), refused());
    await sut.update(AS_VENDOR, HOTEL, ROOM, { totalRooms: 4 });
    expect(argOf(db.hotelRoomType.update).data).toEqual({ totalRooms: 4, status: 'PENDING' });
    expect(notifications.notifyAdmins).toHaveBeenCalledWith(
      expect.objectContaining({ title: 'Room type to review again' }),
    );
  });

  it('leaves it refused when an admin edits it', async () => {
    const { sut, db, notifications } = await build(refused());
    await sut.update(AS_ADMIN, HOTEL, ROOM, { photos: ['/new.webp'] });
    expect(argOf(db.hotelRoomType.update).data).toEqual({ photos: ['/new.webp'] });
    expect(notifications.notifyAdmins).not.toHaveBeenCalled();

    // A price set by an admin writes the rate only.
    const priced = await build(refused());
    await priced.sut.update(AS_ADMIN, HOTEL, ROOM, { rates: { refundable: { pricePerNight: 500, isActive: true } } });
    expect(priced.db.hotelRoomType.update).not.toHaveBeenCalled();
    expect(priced.notifications.notifyAdmins).not.toHaveBeenCalled();
  });

  it('tells nobody while a new room type still waits', async () => {
    const { sut, db, notifications } = await build(roomRow({ status: 'PENDING', approvedAt: null }));
    await sut.update(AS_VENDOR, HOTEL, ROOM, { nameEn: 'Another name', maxKids: 3 });
    expect(argOf(db.hotelRoomType.update).data).not.toHaveProperty('status');
    expect(notifications.notifyAdmins).not.toHaveBeenCalled();
  });

  it('tells admins once: a second save finds it waiting already', async () => {
    const { sut, db, notifications } = await build(refused());
    await sut.update(AS_VENDOR, HOTEL, ROOM, { totalRooms: 4 });
    // The first save moved it to PENDING. The reason is still on the row.
    db.hotelRoomType.findFirst.mockResolvedValue({ ...refused(), status: 'PENDING' });
    await sut.update(AS_VENDOR, HOTEL, ROOM, { totalRooms: 5 });
    expect(notifications.notifyAdmins).toHaveBeenCalledTimes(1);
    expect(argOf(db.hotelRoomType.update, 1).data).toEqual({ totalRooms: 5 });
  });
});

// ─── Remove and reorder ──────────────────────────────────────────────────────

describe('HotelRoomTypesService: remove', () => {
  it('marks the room type as removed and keeps the row', async () => {
    const { sut, db } = await build();
    await expect(sut.remove(AS_VENDOR, HOTEL, ROOM)).resolves.toEqual({ success: true });
    expect(db.hotelRoomType.update).toHaveBeenCalledWith({
      where: { id: ROOM },
      data: { deletedAt: expect.any(Date) },
    });
    expect(db.hotelRoomType.delete).not.toHaveBeenCalled();
    expect(db.hotelRoomType.deleteMany).not.toHaveBeenCalled();
    expectSynced(db);
  });

  it('answers 404 for a room type that is not there', async () => {
    const { sut, db } = await build(null);
    await expect(sut.remove(AS_VENDOR, HOTEL, ROOM)).rejects.toBeInstanceOf(NotFoundException);
    expect(db.hotelRoomType.update).not.toHaveBeenCalled();
  });

  it('answers 404 for a room type that was removed a moment ago', async () => {
    const { sut, db } = await build();
    changesMeanwhile(db, roomRow(), null);
    await expect(sut.remove(AS_VENDOR, HOTEL, ROOM)).rejects.toBeInstanceOf(NotFoundException);
    expect(db.hotelRoomType.update).not.toHaveBeenCalled();
  });
});

describe('HotelRoomTypesService: reorder', () => {
  /** Three room types at places 0, 1 and 2. */
  const three = () => ['a', 'b', 'c'].map((id, sortOrder) => roomRow({ id, sortOrder }));

  /** The hotel has `rooms` now. The read that answers the request gives them as `answer`. */
  function withRooms(db: Db, rooms: Record<string, unknown>[], answer = rooms) {
    db.hotelRoomType.findMany.mockImplementation(async (query: { orderBy?: unknown }) =>
      query.orderBy ? answer : rooms,
    );
  }

  it('refuses a list that is not exactly the hotel room types', async () => {
    const { sut, db } = await build();
    withRooms(db, three());
    for (const ids of [['a', 'b'], ['a', 'b', 'x'], ['a', 'a', 'b'], ['a', 'b', 'c', 'd'], []]) {
      const attempt = sut.reorder(AS_VENDOR, HOTEL, ids);
      await expect(attempt).rejects.toBeInstanceOf(ConflictException);
      await expect(attempt).rejects.toMatchObject({ errorCode: 'HOTEL.ORDER_MISMATCH' });
    }
    expect(db.hotelRoomType.updateMany).not.toHaveBeenCalled();
  });

  it('gives each room type its place in the list', async () => {
    const { sut, db } = await build();
    const [a, b, c] = three();
    withRooms(db, [a, b, c], [c, a, b]);
    const list = await sut.reorder(AS_VENDOR, HOTEL, ['c', 'a', 'b']);

    expect(db.hotelRoomType.updateMany).toHaveBeenCalledTimes(3);
    ['c', 'a', 'b'].forEach((id, index) => {
      expect(db.hotelRoomType.updateMany).toHaveBeenCalledWith({
        where: { id, activityId: HOTEL, deletedAt: null },
        data: { sortOrder: index },
      });
    });
    expect(list.map((room) => room.id)).toEqual(['c', 'a', 'b']);
  });

  it('writes only the room types that moved', async () => {
    const { sut, db } = await build();
    withRooms(db, three());
    await sut.reorder(AS_VENDOR, HOTEL, ['a', 'c', 'b']);
    expect(db.hotelRoomType.updateMany.mock.calls.map(([write]) => [write.where.id, write.data.sortOrder])).toEqual([ // reads the test double
      ['c', 1],
      ['b', 2],
    ]);
  });

  it('writes no room type when the order is the saved one', async () => {
    const { sut, db } = await build();
    withRooms(db, three());
    const list = await sut.reorder(AS_VENDOR, HOTEL, ['a', 'b', 'c']);
    expect(db.hotelRoomType.updateMany).not.toHaveBeenCalled();
    expect(list.map((room) => room.id)).toEqual(['a', 'b', 'c']);
  });

  it('compares the list with the room types the hotel has after the lock', async () => {
    const { sut, db, prisma } = await build();
    withRooms(db, three());
    await sut.reorder(AS_VENDOR, HOTEL, ['b', 'a', 'c']);
    const order = callOrder(prisma);
    const inside = order.slice(order.indexOf('$transaction') + 1);
    expect(inside).toEqual([
      'activity.update',
      'hotelRoomType.findMany',
      'hotelRoomType.updateMany',
      'hotelRoomType.updateMany',
      'hotelRoomType.findMany',
    ]);
    // Removed room types are not part of the order.
    expect(argOf(db.hotelRoomType.findMany)).toEqual({
      where: { activityId: HOTEL, deletedAt: null },
      select: { id: true, sortOrder: true },
    });
  });

  it('tells nobody', async () => {
    const { sut, db, notifications } = await build();
    withRooms(db, [roomRow()]);
    await sut.reorder(AS_VENDOR, HOTEL, [ROOM]);
    expect(notifications.notifyAdmins).not.toHaveBeenCalled();
  });
});

// ─── Status: the admin decides ───────────────────────────────────────────────

describe('HotelRoomTypesService: an admin sets the status', () => {
  const waiting = () => roomRow({ status: 'PENDING', approvedAt: null });

  it('refuses to put a room type on sale without a price on sale', async () => {
    const noRate = [
      roomRow({ status: 'PENDING', approvedAt: null, rates: [] }),
      roomRow({
        status: 'PENDING',
        approvedAt: null,
        rates: [
          { kind: 'REFUNDABLE', pricePerNight: dec('650'), isActive: false },
          { kind: 'NON_REFUNDABLE', pricePerNight: dec('500'), isActive: false },
        ],
      }),
    ];
    for (const room of noRate) {
      const { sut, db } = await build(room);
      const attempt = sut.setStatusAsAdmin(HOTEL, ROOM, { status: 'ACTIVE' });
      await expect(attempt).rejects.toBeInstanceOf(ConflictException);
      await expect(attempt).rejects.toMatchObject({ errorCode: 'HOTEL.ROOM_NEEDS_RATE' });
      expect(db.hotelRoomType.update).not.toHaveBeenCalled();
    }
  });

  it('approves: ACTIVE, the reason cleared, the first approval remembered', async () => {
    const { sut, db, notifications } = await build(waiting());
    await sut.setStatusAsAdmin(HOTEL, ROOM, { status: 'ACTIVE' });
    expect(db.hotelRoomType.update).toHaveBeenCalledWith({
      where: { id: ROOM },
      data: { status: 'ACTIVE', statusReason: null, approvedAt: expect.any(Date) },
    });
    expectSynced(db);
    expect(notifications.send).toHaveBeenCalledWith({
      userId: USER,
      type: 'ACTIVITY_APPROVED',
      title: 'Room type approved',
      message: expect.stringContaining('room type "Deluxe King"'),
      link: `/vendor/sea-hotels/hotels/${HOTEL}`,
    });
  });

  it('keeps the date of the first approval on a later one', async () => {
    const { sut, db, notifications } = await build(roomRow({ status: 'INACTIVE' }));
    await sut.setStatusAsAdmin(HOTEL, ROOM, { status: 'ACTIVE' });
    expect(argOf(db.hotelRoomType.update).data).toEqual({ status: 'ACTIVE', statusReason: null });
    expect(notifications.send).toHaveBeenCalledTimes(1);
  });

  it('needs a reason to refuse', async () => {
    const { sut, db } = await build(waiting());
    for (const reason of [undefined, '', '  ']) {
      const attempt = sut.setStatusAsAdmin(HOTEL, ROOM, { status: 'BLOCKED', reason });
      await expect(attempt).rejects.toBeInstanceOf(BadRequestException);
      await expect(attempt).rejects.toMatchObject({ errorCode: 'HOTEL.REASON_REQUIRED' });
    }
    expect(db.hotelRoomType.update).not.toHaveBeenCalled();
  });

  it('refuses: BLOCKED, with the reason kept for the vendor', async () => {
    const { sut, db, notifications } = await build(waiting());
    await sut.setStatusAsAdmin(HOTEL, ROOM, { status: 'BLOCKED', reason: ' The photos show another room. ' });
    expect(db.hotelRoomType.update).toHaveBeenCalledWith({
      where: { id: ROOM },
      data: { status: 'BLOCKED', statusReason: 'The photos show another room.' },
    });
    expect(notifications.send).toHaveBeenCalledWith({
      userId: USER,
      type: 'ACTIVITY_REJECTED',
      title: 'Room type not approved',
      message: expect.stringContaining('Reason: The photos show another room.'),
      link: `/vendor/sea-hotels/hotels/${HOTEL}`,
    });
  });

  it('refuses without needing a price', async () => {
    const { sut } = await build(roomRow({ status: 'PENDING', approvedAt: null, rates: [] }));
    await expect(sut.setStatusAsAdmin(HOTEL, ROOM, { status: 'BLOCKED', reason: 'No price yet.' })).resolves.toBeDefined();
    await expect(sut.setStatusAsAdmin(HOTEL, ROOM, { status: 'INACTIVE' })).resolves.toBeDefined();
  });

  it('switches off without telling the vendor', async () => {
    const { sut, db, notifications } = await build();
    await sut.setStatusAsAdmin(HOTEL, ROOM, { status: 'INACTIVE' });
    expect(argOf(db.hotelRoomType.update).data).toEqual({ status: 'INACTIVE', statusReason: null });
    expect(notifications.send).not.toHaveBeenCalled();
    expectSynced(db);
  });

  it('clears the reason of a refused room type that is switched off', async () => {
    // A reason left on the row would send it back to review on the next save.
    const { sut, db } = await build(roomRow({ status: 'BLOCKED', statusReason: 'Photos are missing.' }));
    await sut.setStatusAsAdmin(HOTEL, ROOM, { status: 'INACTIVE', reason: 'A reason nobody asked for.' });
    expect(db.hotelRoomType.update).toHaveBeenCalledWith({
      where: { id: ROOM },
      data: { status: 'INACTIVE', statusReason: null },
    });
  });

  it('decides on the room type as it is after the lock', async () => {
    const noRate = await build();
    // A price on sale when the request arrived. None by the time the lock is taken.
    changesMeanwhile(noRate.db, waiting(), roomRow({ status: 'PENDING', approvedAt: null, rates: [] }));
    await expect(noRate.sut.setStatusAsAdmin(HOTEL, ROOM, { status: 'ACTIVE' })).rejects.toMatchObject({
      errorCode: 'HOTEL.ROOM_NEEDS_RATE',
    });
    expect(noRate.db.hotelRoomType.update).not.toHaveBeenCalled();

    // Another admin approved it a moment ago: the first approval keeps its date and the vendor is told once.
    const twice = await build();
    changesMeanwhile(twice.db, waiting(), roomRow());
    await twice.sut.setStatusAsAdmin(HOTEL, ROOM, { status: 'ACTIVE' });
    expect(argOf(twice.db.hotelRoomType.update).data).toEqual({ status: 'ACTIVE', statusReason: null });
    expect(twice.notifications.send).not.toHaveBeenCalled();
  });

  it('gives the vendor the whole reason, however long the names are', async () => {
    const reason = 'r'.repeat(500);
    const { sut, db, notifications } = await build(waiting());
    db.activity.findFirst.mockResolvedValue({ ...hotelRow([waiting()]), titleEn: 'H'.repeat(200) });
    await sut.setStatusAsAdmin(HOTEL, ROOM, { status: 'BLOCKED', reason });
    const { message } = argOf(notifications.send);
    expect(message.length).toBeLessThanOrEqual(500);
    expect(message.endsWith(reason)).toBe(true);
  });

  it('tells the vendor about a decision once', async () => {
    const live = await build();
    await live.sut.setStatusAsAdmin(HOTEL, ROOM, { status: 'ACTIVE' });
    expect(live.notifications.send).not.toHaveBeenCalled();

    const blocked = await build(roomRow({ status: 'BLOCKED', statusReason: 'Photos are missing.' }));
    await blocked.sut.setStatusAsAdmin(HOTEL, ROOM, { status: 'BLOCKED', reason: 'Photos are missing.' });
    expect(blocked.notifications.send).not.toHaveBeenCalled();
    // A new reason is a new message to the vendor.
    await blocked.sut.setStatusAsAdmin(HOTEL, ROOM, { status: 'BLOCKED', reason: 'The price is missing too.' });
    expect(blocked.notifications.send).toHaveBeenCalledTimes(1);
  });

  it('answers 404 for a room type of another hotel', async () => {
    const { sut } = await build(null);
    await expect(sut.setStatusAsAdmin(HOTEL, ROOM, { status: 'INACTIVE' })).rejects.toBeInstanceOf(NotFoundException);
  });
});

// ─── Status: the hotel pauses and resumes ────────────────────────────────────

describe('HotelRoomTypesService: a vendor sets the status', () => {
  /** The service with a room type the guarded write finds and changes. */
  async function buildToggle(room: Record<string, unknown> = roomRow()) {
    const built = await build(room);
    built.db.hotelRoomType.updateMany.mockResolvedValue({ count: 1 });
    return built;
  }

  /** The write only reaches a room type that is approved and not refused or waiting. */
  const toggleWrite = (status: 'ACTIVE' | 'INACTIVE') => ({
    where: {
      id: ROOM,
      activityId: HOTEL,
      deletedAt: null,
      approvedAt: { not: null },
      status: { in: ['ACTIVE', 'INACTIVE'] },
    },
    data: { status, statusReason: null },
  });

  it('refuses a room type no admin approved yet', async () => {
    const notApproved = [
      roomRow({ status: 'PENDING', approvedAt: null }),
      roomRow({ status: 'INACTIVE', approvedAt: null }),
      roomRow({ status: 'BLOCKED', approvedAt: null, statusReason: 'x' }),
      // Approved once, then refused or sent back: the admin decides again first.
      roomRow({ status: 'BLOCKED', statusReason: 'x' }),
      roomRow({ status: 'PENDING' }),
    ];
    for (const room of notApproved) {
      const { sut, db } = await buildToggle(room);
      for (const status of ['ACTIVE', 'INACTIVE'] as const) {
        const attempt = sut.setStatusAsVendor(USER, HOTEL, ROOM, status);
        await expect(attempt).rejects.toBeInstanceOf(ConflictException);
        await expect(attempt).rejects.toMatchObject({ errorCode: 'HOTEL.ROOM_NOT_APPROVED' });
      }
      expect(db.hotelRoomType.update).not.toHaveBeenCalled();
      expect(db.hotelRoomType.updateMany).not.toHaveBeenCalled();
    }
  });

  it('pauses an approved room type', async () => {
    const { sut, db, notifications } = await buildToggle();
    await sut.setStatusAsVendor(USER, HOTEL, ROOM, 'INACTIVE');
    expect(db.hotelRoomType.updateMany).toHaveBeenCalledTimes(1);
    expect(db.hotelRoomType.updateMany).toHaveBeenCalledWith(toggleWrite('INACTIVE'));
    expectSynced(db);
    expect(notifications.notifyAdmins).not.toHaveBeenCalled();
    expect(notifications.send).not.toHaveBeenCalled();
  });

  it('puts a paused room type back on sale', async () => {
    const { sut, db } = await buildToggle(roomRow({ status: 'INACTIVE' }));
    await sut.setStatusAsVendor(USER, HOTEL, ROOM, 'ACTIVE');
    expect(db.hotelRoomType.updateMany).toHaveBeenCalledWith(toggleWrite('ACTIVE'));
    expectSynced(db);
  });

  it('clears an old refusal reason on a pause and on a resume', async () => {
    for (const status of ['ACTIVE', 'INACTIVE'] as const) {
      const { sut, db } = await buildToggle(roomRow({ status: 'INACTIVE', statusReason: 'Photos are missing.' }));
      await sut.setStatusAsVendor(USER, HOTEL, ROOM, status);
      expect(argOf(db.hotelRoomType.updateMany).data).toEqual({ status, statusReason: null });
    }
  });

  it('refuses a room type an admin refused a moment ago', async () => {
    for (const now of [roomRow({ status: 'BLOCKED', statusReason: 'Not this room.' }), roomRow({ status: 'PENDING' })]) {
      const { sut, db } = await buildToggle();
      // Approved and paused when the request arrived. Refused by the time the lock is taken.
      changesMeanwhile(db, roomRow({ status: 'INACTIVE' }), now);
      const attempt = sut.setStatusAsVendor(USER, HOTEL, ROOM, 'ACTIVE');
      await expect(attempt).rejects.toBeInstanceOf(ConflictException);
      await expect(attempt).rejects.toMatchObject({ errorCode: 'HOTEL.ROOM_NOT_APPROVED' });
      expect(db.hotelRoomType.updateMany).not.toHaveBeenCalled();
      // Only the lock touched the hotel: no price was worked out.
      expect(db.activity.update.mock.calls).toEqual([[LOCK]]); // reads the test double
    }
  });

  it('refuses when the write itself finds the room type refused', async () => {
    const { sut, db } = await build(); // the guarded write changes no row
    const attempt = sut.setStatusAsVendor(USER, HOTEL, ROOM, 'INACTIVE');
    await expect(attempt).rejects.toBeInstanceOf(ConflictException);
    await expect(attempt).rejects.toMatchObject({ errorCode: 'HOTEL.ROOM_NOT_APPROVED' });
    expect(db.hotelRoomType.updateMany).toHaveBeenCalledWith(toggleWrite('INACTIVE'));
    expect(db.activity.update.mock.calls).toEqual([[LOCK]]); // reads the test double
  });

  it('refuses to put it back on sale without a price on sale', async () => {
    const { sut, db } = await buildToggle(
      roomRow({ status: 'INACTIVE', rates: [{ kind: 'REFUNDABLE', pricePerNight: dec('650'), isActive: false }] }),
    );
    const attempt = sut.setStatusAsVendor(USER, HOTEL, ROOM, 'ACTIVE');
    await expect(attempt).rejects.toBeInstanceOf(ConflictException);
    await expect(attempt).rejects.toMatchObject({ errorCode: 'HOTEL.ROOM_NEEDS_RATE' });
    expect(db.hotelRoomType.updateMany).not.toHaveBeenCalled();
  });

  it('only reaches a hotel of the logged-in vendor', async () => {
    const { sut, db } = await buildToggle();
    await sut.setStatusAsVendor(USER, HOTEL, ROOM, 'INACTIVE');
    expect(argOf(db.activity.findFirst).where).toMatchObject({ id: HOTEL, listingType: 'HOTEL', vendorId: 'vendor-1' });

    db.activity.findFirst.mockResolvedValue(null);
    await expect(sut.setStatusAsVendor(USER, HOTEL, ROOM, 'ACTIVE')).rejects.toBeInstanceOf(NotFoundException);
    expect(db.hotelRoomType.updateMany).toHaveBeenCalledTimes(1);
  });
});

// ─── One change to a hotel at a time ─────────────────────────────────────────

describe('HotelRoomTypesService: one change to a hotel at a time', () => {
  const price = { rates: { refundable: { pricePerNight: 700, isActive: true } } };
  /** Each change, and the first statement it sends after the lock. */
  const ROOM_WRITES: [string, (sut: HotelRoomTypesService) => Promise<unknown>, string][] = [
    ['a new room type', (sut) => sut.create(AS_VENDOR, HOTEL, CREATE), 'hotelRoomType.count'],
    ['an edit', (sut) => sut.update(AS_VENDOR, HOTEL, ROOM, { totalRooms: 8 }), 'hotelRoomType.findFirst'],
    ['a new price', (sut) => sut.update(AS_ADMIN, HOTEL, ROOM, price), 'hotelRoomType.findFirst'],
    ['a removal', (sut) => sut.remove(AS_VENDOR, HOTEL, ROOM), 'hotelRoomType.findFirst'],
    ['a new order', (sut) => sut.reorder(AS_VENDOR, HOTEL, [ROOM]), 'hotelRoomType.findMany'],
    ['an admin decision', (sut) => sut.setStatusAsAdmin(HOTEL, ROOM, { status: 'INACTIVE' }), 'hotelRoomType.findFirst'],
    ['a pause by the hotel', (sut) => sut.setStatusAsVendor(USER, HOTEL, ROOM, 'INACTIVE'), 'hotelRoomType.findFirst'],
  ];

  it.each(ROOM_WRITES)('%s: the lock comes first, then the read it decides on', async (_name, write, firstRead) => {
    const { sut, db, prisma } = await build();
    db.hotelRoomType.findMany.mockResolvedValue([roomRow()]);
    db.hotelRoomType.updateMany.mockResolvedValue({ count: 1 });
    await write(sut);

    const order = callOrder(prisma);
    expect(order.filter((name) => name === '$transaction')).toHaveLength(1);
    const inside = order.slice(order.indexOf('$transaction') + 1);
    expect(inside.slice(0, 2)).toEqual(['activity.update', firstRead]);
    expect(argOf(db.activity.update)).toEqual(LOCK);
    // Nothing is written before the lock.
    const before = order.slice(0, order.indexOf('$transaction'));
    expect(before.filter((name) => !/\.(findFirst|findUnique|findMany|count)$/.test(name))).toEqual([]);
  });

  it('works out the hotel price under the same lock, as the last write', async () => {
    for (const [name, write] of ROOM_WRITES) {
      if (name === 'a new order') continue; // an order changes no price
      const { sut, db } = await build();
      db.hotelRoomType.updateMany.mockResolvedValue({ count: 1 });
      await write(sut);
      const rowWrites = db.activity.update.mock.calls.map(([sent]) => sent); // reads the test double
      expect(rowWrites).toEqual([
        LOCK,
        { where: { id: HOTEL }, data: { pricePerPerson: expect.any(String), capacity: expect.any(Number) } },
      ]);
    }
  });

  it('does not lock a hotel the caller cannot reach', async () => {
    const { sut, db, prisma } = await build();
    db.activity.findFirst.mockResolvedValue(null);
    for (const [, write] of ROOM_WRITES) {
      await expect(write(sut)).rejects.toBeInstanceOf(NotFoundException);
    }
    expect(prisma.$transaction).not.toHaveBeenCalled();
    expect(db.activity.update).not.toHaveBeenCalled();
  });
});
