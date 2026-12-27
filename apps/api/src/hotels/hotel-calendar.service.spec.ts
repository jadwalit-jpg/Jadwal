/**
 * HotelCalendarService with the database replaced by a test double: prices on
 * chosen dates and closed nights of a room type.
 *
 * "Today" is fixed at 10 March 2027 in Qatar.
 */

import { BadRequestException, ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { Prisma } from '@prisma/client';
import { makePrismaMock as makeDb } from '../../test/mocks/prisma.mock'; // the shared Prisma test double
import { PrismaService } from '../prisma/prisma.service';
import { HotelAccessService, HotelCaller } from './hotel-access.service';
import { HotelCalendarService } from './hotel-calendar.service';
import { HOTEL_LIMITS } from './hotel-constants';
import { DATE_PRICE_SELECT, ROOM_BLOCK_SELECT } from './hotel-mappers';

const HOTEL = 'hotel-1';
const ROOM = 'room-1';
const USER = 'user-1';
const AS_VENDOR: HotelCaller = { role: 'VENDOR', userId: USER };
const AS_ADMIN: HotelCaller = { role: 'ADMIN', userId: 'admin-1' };

const NOW = new Date('2027-03-10T09:00:00.000Z'); // 12:00 in Qatar
const TODAY = '2027-03-10';

/** What a jest.fn() was called with: the first argument of call number `call`. */
const argOf = (fn: jest.Mock, call = 0) => fn.mock.calls[call][0]; // reads the test double

const dec = (value: string) => new Prisma.Decimal(value);
const day = (ymd: string) => new Date(`${ymd}T00:00:00.000Z`);
const daysFromToday = (days: number) => new Date(Date.UTC(2027, 2, 10 + days)).toISOString().slice(0, 10);

const bothRates = [
  { kind: 'REFUNDABLE', pricePerNight: dec('650'), isActive: true },
  { kind: 'NON_REFUNDABLE', pricePerNight: dec('540'), isActive: true },
];

const roomRow = (over: Record<string, unknown> = {}) => ({
  id: ROOM,
  nameEn: 'Deluxe King',
  totalRooms: 10,
  status: 'ACTIVE',
  rates: bothRates,
  ...over,
});

/** A block as the database returns it: 1 to 3 April, all rooms. */
const savedBlock = (over: Record<string, unknown> = {}) => ({
  id: 'block-1',
  startDate: day('2027-04-01'),
  endDate: day('2027-04-03'),
  rooms: null,
  note: null,
  createdAt: new Date('2027-03-01T07:00:00.000Z'),
  ...over,
});

const priceRow = (id: string, ymd: string, values: Record<string, unknown> = {}) => ({
  id,
  date: day(ymd),
  refundablePrice: null,
  nonRefundablePrice: null,
  minNights: null,
  ...values,
});

async function build(room: Record<string, unknown> | null = roomRow()) {
  const prisma = makeDb();
  const mod = await Test.createTestingModule({
    providers: [HotelCalendarService, HotelAccessService, { provide: PrismaService, useValue: prisma }],
  }).compile();

  const db = prisma._client;
  db.vendor.findUnique.mockResolvedValue({
    id: 'vendor-1',
    status: 'ACTIVE',
    countryId: 'country-1',
    businessNameEn: 'Sea Hotels',
  });
  db.activity.findFirst.mockResolvedValue({ id: HOTEL });
  db.hotelRoomType.findFirst.mockResolvedValue(room);
  // Only the clock is set. It is put back after each test.
  jest.useFakeTimers().setSystemTime(NOW);
  return { sut: mod.get(HotelCalendarService), db, prisma };
}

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

afterEach(() => {
  jest.useRealTimers();
});

// ─── Who reaches a room type's calendar ──────────────────────────────────────

describe('HotelCalendarService: access', () => {
  const calls = (sut: HotelCalendarService, caller: HotelCaller) => [
    () => sut.getDatePrices(caller, HOTEL, ROOM, { from: TODAY, to: TODAY }),
    () => sut.setDatePrices(caller, HOTEL, ROOM, { dates: [TODAY], minNights: 2 }),
    () => sut.getBlocks(caller, HOTEL, ROOM, {}),
    () => sut.createBlock(caller, HOTEL, ROOM, { startDate: TODAY, endDate: TODAY }),
    () => sut.deleteBlock(caller, HOTEL, ROOM, 'block-1'),
  ];

  it('checks the hotel is a hotel of the logged-in vendor', async () => {
    const { sut, db } = await build();
    await sut.getBlocks(AS_VENDOR, HOTEL, ROOM, {});
    expect(db.activity.findFirst).toHaveBeenCalledWith({
      where: { id: HOTEL, listingType: 'HOTEL', deletedAt: null, vendorId: 'vendor-1' },
      select: { id: true },
    });
    expect(argOf(db.hotelRoomType.findFirst).where).toEqual({ id: ROOM, activityId: HOTEL, deletedAt: null });
  });

  it('lets an admin reach any hotel', async () => {
    const { sut, db } = await build();
    await sut.getBlocks(AS_ADMIN, HOTEL, ROOM, {});
    expect(argOf(db.activity.findFirst).where).toEqual({ id: HOTEL, listingType: 'HOTEL', deletedAt: null });
    expect(db.vendor.findUnique).not.toHaveBeenCalled();
  });

  it('answers 404 on every route for a hotel the caller cannot reach', async () => {
    const { sut, db } = await build();
    db.activity.findFirst.mockResolvedValue(null);
    for (const call of calls(sut, AS_VENDOR)) {
      await expect(call()).rejects.toBeInstanceOf(NotFoundException);
    }
    expect(db.hotelRoomType.findFirst).not.toHaveBeenCalled();
  });

  it('answers 404 on every route for a room type of another hotel', async () => {
    const { sut, db } = await build(null);
    for (const call of calls(sut, AS_ADMIN)) {
      await expect(call()).rejects.toBeInstanceOf(NotFoundException);
    }
    expect(db.hotelRoomDatePrice.findMany).not.toHaveBeenCalled();
    expect(db.hotelRoomBlock.create).not.toHaveBeenCalled();
    expect(db.hotelRoomBlock.deleteMany).not.toHaveBeenCalled();
  });

  it('refuses a suspended vendor', async () => {
    const { sut, db } = await build();
    db.vendor.findUnique.mockResolvedValue({ id: 'vendor-1', status: 'SUSPENDED', countryId: 'c', businessNameEn: 'x' });
    for (const call of calls(sut, AS_VENDOR)) {
      await expect(call()).rejects.toBeInstanceOf(ForbiddenException);
    }
  });
});

// ─── Prices on chosen dates ──────────────────────────────────────────────────

describe('HotelCalendarService: reading date prices', () => {
  it('reads the rows of one room type between two dates, in order', async () => {
    const { sut, db } = await build();
    db.hotelRoomDatePrice.findMany.mockResolvedValue([
      priceRow('p1', '2027-04-01', { refundablePrice: dec('700'), minNights: 2 }),
      priceRow('p2', '2027-04-02', { nonRefundablePrice: dec('555.5') }),
    ]);
    const rows = await sut.getDatePrices(AS_VENDOR, HOTEL, ROOM, { from: '2027-04-01', to: '2027-04-30' });
    expect(db.hotelRoomDatePrice.findMany).toHaveBeenCalledWith({
      where: { roomTypeId: ROOM, date: { gte: day('2027-04-01'), lte: day('2027-04-30') } },
      orderBy: { date: 'asc' },
      select: DATE_PRICE_SELECT,
    });
    expect(rows).toEqual([
      { date: '2027-04-01', refundablePrice: '700.00', nonRefundablePrice: null, minNights: 2 },
      { date: '2027-04-02', refundablePrice: null, nonRefundablePrice: '555.50', minNights: null },
    ]);
  });

  it('may look at the past', async () => {
    const { sut } = await build();
    await expect(sut.getDatePrices(AS_VENDOR, HOTEL, ROOM, { from: '2026-12-01', to: '2026-12-31' })).resolves.toEqual(
      [],
    );
  });

  it('refuses a range that is the wrong way round, too wide or not a real date', async () => {
    const { sut, db } = await build();
    const tooWide = daysFromToday(HOTEL_LIMITS.maxCalendarRangeDays);
    const cases: [string, string, string][] = [
      ['2027-04-02', '2027-04-01', 'HOTEL.RANGE_INVALID'],
      [TODAY, tooWide, 'HOTEL.RANGE_TOO_LONG'],
      ['2027-02-30', '2027-03-05', 'HOTEL.INVALID_DATE'],
    ];
    for (const [from, to, errorCode] of cases) {
      const attempt = sut.getDatePrices(AS_VENDOR, HOTEL, ROOM, { from, to });
      await expect(attempt).rejects.toBeInstanceOf(BadRequestException);
      await expect(attempt).rejects.toMatchObject({ errorCode });
    }
    expect(db.hotelRoomDatePrice.findMany).not.toHaveBeenCalled();
  });
});

describe('HotelCalendarService: setting date prices', () => {
  const dates = ['2027-04-01', '2027-04-02', '2027-04-03'];

  it('needs at least one of the three values', async () => {
    const { sut, db } = await build();
    const attempt = sut.setDatePrices(AS_VENDOR, HOTEL, ROOM, { dates });
    await expect(attempt).rejects.toBeInstanceOf(BadRequestException);
    await expect(attempt).rejects.toMatchObject({ errorCode: 'HOTEL.NOTHING_TO_SET' });
    expect(db.hotelRoomDatePrice.findMany).not.toHaveBeenCalled();
  });

  it('refuses a date before today in Qatar', async () => {
    const { sut } = await build();
    const attempt = sut.setDatePrices(AS_VENDOR, HOTEL, ROOM, { dates: [TODAY, '2027-03-09'], minNights: 2 });
    await expect(attempt).rejects.toBeInstanceOf(BadRequestException);
    await expect(attempt).rejects.toMatchObject({
      errorCode: 'HOTEL.DATE_IN_PAST',
      response: { params: { date: '2027-03-09' } },
    });
  });

  it('counts the day in Qatar, not in UTC', async () => {
    const { sut } = await build();
    // 21:30 UTC on the 10th is already the 11th in Qatar.
    jest.setSystemTime(new Date('2027-03-10T21:30:00.000Z'));
    await expect(sut.setDatePrices(AS_VENDOR, HOTEL, ROOM, { dates: ['2027-03-10'], minNights: 2 })).rejects.toMatchObject({
      errorCode: 'HOTEL.DATE_IN_PAST',
    });
    await expect(
      sut.setDatePrices(AS_VENDOR, HOTEL, ROOM, { dates: ['2027-03-11'], minNights: 2 }),
    ).resolves.toBeDefined();
  });

  it('accepts today and the last day allowed, and refuses the day after', async () => {
    const { sut } = await build();
    const lastDay = daysFromToday(HOTEL_LIMITS.maxDaysAhead);
    await expect(
      sut.setDatePrices(AS_VENDOR, HOTEL, ROOM, { dates: [TODAY, lastDay], minNights: 2 }),
    ).resolves.toBeDefined();
    await expect(
      sut.setDatePrices(AS_VENDOR, HOTEL, ROOM, { dates: [daysFromToday(HOTEL_LIMITS.maxDaysAhead + 1)], minNights: 2 }),
    ).rejects.toMatchObject({ errorCode: 'HOTEL.DATE_TOO_FAR' });
  });

  it('refuses a price for a rate the room type does not have', async () => {
    const { sut, db } = await build(roomRow({ rates: [bothRates[0]] })); // refundable only
    const attempt = sut.setDatePrices(AS_VENDOR, HOTEL, ROOM, { dates, nonRefundablePrice: 480 });
    await expect(attempt).rejects.toBeInstanceOf(BadRequestException);
    await expect(attempt).rejects.toMatchObject({
      errorCode: 'HOTEL.RATE_MISSING',
      response: { params: { kind: 'NON_REFUNDABLE' } },
    });
    expect(db.hotelRoomDatePrice.createMany).not.toHaveBeenCalled();

    // Its own rate, a clear and a minimum stay are all fine.
    await expect(
      sut.setDatePrices(AS_VENDOR, HOTEL, ROOM, { dates, refundablePrice: 700, nonRefundablePrice: null, minNights: 3 }),
    ).resolves.toBeDefined();
  });

  it('accepts a price for a rate that is switched off: the rate exists', async () => {
    const { sut } = await build(
      roomRow({ rates: [{ kind: 'REFUNDABLE', pricePerNight: dec('650'), isActive: false }] }),
    );
    await expect(sut.setDatePrices(AS_VENDOR, HOTEL, ROOM, { dates, refundablePrice: 700 })).resolves.toBeDefined();
  });

  it('adds a row for each date that has none', async () => {
    const { sut, db } = await build();
    await sut.setDatePrices(AS_VENDOR, HOTEL, ROOM, { dates, refundablePrice: 700, minNights: 2 });
    expect(db.hotelRoomDatePrice.createMany).toHaveBeenCalledWith({
      data: dates.map((date) => ({
        roomTypeId: ROOM,
        date: day(date),
        refundablePrice: 700,
        nonRefundablePrice: null,
        minNights: 2,
      })),
    });
    expect(db.hotelRoomDatePrice.updateMany).not.toHaveBeenCalled();
    expect(db.hotelRoomDatePrice.deleteMany).not.toHaveBeenCalled();
  });

  it('changes only the values that were sent on dates that have a row', async () => {
    const { sut, db } = await build();
    db.hotelRoomDatePrice.findMany.mockResolvedValue([
      priceRow('p1', '2027-04-01', { refundablePrice: dec('600'), nonRefundablePrice: dec('500') }),
    ]);
    await sut.setDatePrices(AS_VENDOR, HOTEL, ROOM, { dates, minNights: 3 });
    // The saved prices of 1 April are not in the write, so they stay.
    expect(db.hotelRoomDatePrice.updateMany).toHaveBeenCalledWith({
      where: { id: { in: ['p1'] } },
      data: { minNights: 3 },
    });
    expect(argOf(db.hotelRoomDatePrice.createMany).data).toEqual([
      { roomTypeId: ROOM, date: day('2027-04-02'), refundablePrice: null, nonRefundablePrice: null, minNights: 3 },
      { roomTypeId: ROOM, date: day('2027-04-03'), refundablePrice: null, nonRefundablePrice: null, minNights: 3 },
    ]);
  });

  it('removes a row left with no value and keeps a row that still has one', async () => {
    const { sut, db } = await build();
    db.hotelRoomDatePrice.findMany.mockResolvedValue([
      priceRow('p1', '2027-04-01', { refundablePrice: dec('600') }),
      priceRow('p2', '2027-04-02', { refundablePrice: dec('600'), minNights: 2 }),
    ]);
    await sut.setDatePrices(AS_VENDOR, HOTEL, ROOM, { dates, refundablePrice: null });

    expect(db.hotelRoomDatePrice.deleteMany).toHaveBeenCalledWith({ where: { id: { in: ['p1'] } } });
    expect(db.hotelRoomDatePrice.updateMany).toHaveBeenCalledWith({
      where: { id: { in: ['p2'] } },
      data: { refundablePrice: null },
    });
    // 3 April had no row. Clearing a value there adds nothing.
    expect(db.hotelRoomDatePrice.createMany).not.toHaveBeenCalled();
  });

  it('removes every row when all three values are cleared', async () => {
    const { sut, db } = await build();
    db.hotelRoomDatePrice.findMany.mockResolvedValue([
      priceRow('p1', '2027-04-01', { refundablePrice: dec('600'), nonRefundablePrice: dec('500'), minNights: 2 }),
      priceRow('p2', '2027-04-02', { minNights: 5 }),
    ]);
    await sut.setDatePrices(AS_VENDOR, HOTEL, ROOM, {
      dates,
      refundablePrice: null,
      nonRefundablePrice: null,
      minNights: null,
    });
    expect(db.hotelRoomDatePrice.deleteMany).toHaveBeenCalledWith({ where: { id: { in: ['p1', 'p2'] } } });
    expect(db.hotelRoomDatePrice.updateMany).not.toHaveBeenCalled();
    expect(db.hotelRoomDatePrice.createMany).not.toHaveBeenCalled();
  });

  it('only ever looks at the rows of this room type on these dates', async () => {
    const { sut, db } = await build();
    await sut.setDatePrices(AS_VENDOR, HOTEL, ROOM, { dates, refundablePrice: 700 });
    expect(argOf(db.hotelRoomDatePrice.findMany).where).toEqual({ roomTypeId: ROOM, date: { in: dates.map(day) } });
  });

  it('answers with the rows those dates have afterwards', async () => {
    const { sut, db } = await build();
    db.hotelRoomDatePrice.findMany
      .mockResolvedValueOnce([]) // before the change
      .mockResolvedValueOnce([priceRow('p1', '2027-04-01', { refundablePrice: dec('700') })]); // after it
    const rows = await sut.setDatePrices(AS_VENDOR, HOTEL, ROOM, { dates: ['2027-04-01'], refundablePrice: 700 });
    expect(rows).toEqual([
      { date: '2027-04-01', refundablePrice: '700.00', nonRefundablePrice: null, minNights: null },
    ]);
    expect(argOf(db.hotelRoomDatePrice.findMany, 1)).toMatchObject({
      orderBy: { date: 'asc' },
      select: DATE_PRICE_SELECT,
    });
  });

  it('only locks the hotel row: a date price is not the usual price', async () => {
    const { sut, db } = await build();
    await sut.setDatePrices(AS_VENDOR, HOTEL, ROOM, { dates, refundablePrice: 1 });
    // No price, no capacity and no status is written on the hotel.
    expect(db.activity.update.mock.calls).toEqual([[LOCK]]); // reads the test double
    expect(db.hotelRoomRate.upsert).not.toHaveBeenCalled();
  });

  it('judges the rates the room type has after the lock', async () => {
    const { sut, db } = await build();
    // Both rates when the request arrived. Only one by the time the lock is taken.
    db.hotelRoomType.findFirst.mockResolvedValueOnce(roomRow()).mockResolvedValue(roomRow({ rates: [bothRates[0]] }));
    await expect(sut.setDatePrices(AS_VENDOR, HOTEL, ROOM, { dates, nonRefundablePrice: 480 })).rejects.toMatchObject({
      errorCode: 'HOTEL.RATE_MISSING',
    });
    expect(db.hotelRoomDatePrice.createMany).not.toHaveBeenCalled();
  });

  it('answers 404 for a room type that was removed a moment ago', async () => {
    const { sut, db } = await build();
    db.hotelRoomType.findFirst.mockResolvedValueOnce(roomRow()).mockResolvedValue(null);
    await expect(sut.setDatePrices(AS_VENDOR, HOTEL, ROOM, { dates, minNights: 2 })).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(db.hotelRoomDatePrice.createMany).not.toHaveBeenCalled();
  });
});

// ─── Closed nights ───────────────────────────────────────────────────────────

describe('HotelCalendarService: reading blocks', () => {
  it('lists the blocks still ahead when no dates are sent', async () => {
    const { sut, db } = await build();
    db.hotelRoomBlock.findMany.mockResolvedValue([savedBlock({ rooms: 2, note: 'Painting' })]);
    const blocks = await sut.getBlocks(AS_VENDOR, HOTEL, ROOM, {});
    expect(db.hotelRoomBlock.findMany).toHaveBeenCalledWith({
      where: { roomTypeId: ROOM, endDate: { gte: day(TODAY) } },
      orderBy: [{ startDate: 'asc' }, { createdAt: 'asc' }],
      select: ROOM_BLOCK_SELECT,
    });
    expect(blocks).toEqual([
      {
        id: 'block-1',
        startDate: '2027-04-01',
        endDate: '2027-04-03',
        rooms: 2,
        note: 'Painting',
        createdAt: '2027-03-01T07:00:00.000Z',
      },
    ]);
  });

  it('lists the blocks that touch a range', async () => {
    const { sut, db } = await build();
    await sut.getBlocks(AS_VENDOR, HOTEL, ROOM, { from: '2027-04-01', to: '2027-04-30' });
    expect(argOf(db.hotelRoomBlock.findMany).where).toEqual({
      roomTypeId: ROOM,
      startDate: { lte: day('2027-04-30') },
      endDate: { gte: day('2027-04-01') },
    });
  });

  it('needs both dates or neither', async () => {
    const { sut, db } = await build();
    for (const query of [{ from: '2027-04-01' }, { to: '2027-04-30' }]) {
      const attempt = sut.getBlocks(AS_VENDOR, HOTEL, ROOM, query);
      await expect(attempt).rejects.toBeInstanceOf(BadRequestException);
      await expect(attempt).rejects.toMatchObject({ errorCode: 'HOTEL.RANGE_INVALID' });
    }
    await expect(
      sut.getBlocks(AS_VENDOR, HOTEL, ROOM, { from: '2027-04-30', to: '2027-04-01' }),
    ).rejects.toMatchObject({ errorCode: 'HOTEL.RANGE_INVALID' });
    expect(db.hotelRoomBlock.findMany).not.toHaveBeenCalled();
  });
});

describe('HotelCalendarService: closing nights', () => {
  const block = { startDate: '2027-04-01', endDate: '2027-04-03' };

  it('closes all rooms when no number is sent', async () => {
    const { sut, db } = await build();
    db.hotelRoomBlock.create.mockResolvedValue(savedBlock());
    const created = await sut.createBlock(AS_VENDOR, HOTEL, ROOM, block);
    expect(db.hotelRoomBlock.create).toHaveBeenCalledWith({
      data: { roomTypeId: ROOM, startDate: day('2027-04-01'), endDate: day('2027-04-03'), rooms: null, note: null },
      select: ROOM_BLOCK_SELECT,
    });
    expect(created).toMatchObject({ id: 'block-1', startDate: '2027-04-01', endDate: '2027-04-03', rooms: null });
  });

  it('closes some rooms, with a note', async () => {
    const { sut, db } = await build();
    db.hotelRoomBlock.create.mockResolvedValue(savedBlock());
    await sut.createBlock(AS_VENDOR, HOTEL, ROOM, { ...block, rooms: 10, note: '  Painting  ' });
    expect(argOf(db.hotelRoomBlock.create).data).toMatchObject({ rooms: 10, note: 'Painting' });

    await sut.createBlock(AS_VENDOR, HOTEL, ROOM, { ...block, rooms: null, note: '   ' });
    expect(argOf(db.hotelRoomBlock.create, 1).data).toMatchObject({ rooms: null, note: null });
  });

  it('refuses more rooms than the room type has', async () => {
    const { sut, db } = await build(); // 10 rooms
    const attempt = sut.createBlock(AS_VENDOR, HOTEL, ROOM, { ...block, rooms: 11 });
    await expect(attempt).rejects.toBeInstanceOf(BadRequestException);
    await expect(attempt).rejects.toMatchObject({
      errorCode: 'HOTEL.BLOCK_EXCEEDS_ROOMS',
      response: { params: { totalRooms: 10 } },
    });
    expect(db.hotelRoomBlock.create).not.toHaveBeenCalled();
  });

  it('refuses dates in the past, in the wrong order, too far ahead or too long', async () => {
    const { sut, db } = await build();
    const cases: [{ startDate: string; endDate: string }, string][] = [
      [{ startDate: '2027-03-09', endDate: '2027-03-12' }, 'HOTEL.DATE_IN_PAST'],
      [{ startDate: '2027-04-03', endDate: '2027-04-01' }, 'HOTEL.RANGE_INVALID'],
      [
        { startDate: daysFromToday(HOTEL_LIMITS.maxDaysAhead), endDate: daysFromToday(HOTEL_LIMITS.maxDaysAhead + 1) },
        'HOTEL.DATE_TOO_FAR',
      ],
      [{ startDate: TODAY, endDate: daysFromToday(HOTEL_LIMITS.maxBlockNights) }, 'HOTEL.RANGE_TOO_LONG'],
      [{ startDate: '2027-04-31', endDate: '2027-05-02' }, 'HOTEL.INVALID_DATE'],
    ];
    for (const [dto, errorCode] of cases) {
      const attempt = sut.createBlock(AS_VENDOR, HOTEL, ROOM, dto);
      await expect(attempt).rejects.toBeInstanceOf(BadRequestException);
      await expect(attempt).rejects.toMatchObject({ errorCode });
    }
    expect(db.hotelRoomBlock.create).not.toHaveBeenCalled();
  });

  it('accepts one night that starts today', async () => {
    const { sut, db } = await build();
    db.hotelRoomBlock.create.mockResolvedValue(savedBlock({ startDate: day(TODAY), endDate: day(TODAY) }));
    await expect(sut.createBlock(AS_VENDOR, HOTEL, ROOM, { startDate: TODAY, endDate: TODAY })).resolves.toMatchObject({
      startDate: TODAY,
      endDate: TODAY,
    });
  });

  it('refuses one block more than a room type may have ahead', async () => {
    const { sut, db } = await build();
    db.hotelRoomBlock.count.mockResolvedValue(HOTEL_LIMITS.maxBlocksPerRoomType);
    const attempt = sut.createBlock(AS_VENDOR, HOTEL, ROOM, block);
    await expect(attempt).rejects.toBeInstanceOf(ConflictException);
    await expect(attempt).rejects.toMatchObject({
      errorCode: 'HOTEL.TOO_MANY_BLOCKS',
      response: { params: { max: HOTEL_LIMITS.maxBlocksPerRoomType } },
    });
    // Blocks that are over do not count.
    expect(db.hotelRoomBlock.count).toHaveBeenCalledWith({ where: { roomTypeId: ROOM, endDate: { gte: day(TODAY) } } });
    expect(db.hotelRoomBlock.create).not.toHaveBeenCalled();
  });

  it('only locks the hotel row', async () => {
    const { sut, db } = await build();
    db.hotelRoomBlock.create.mockResolvedValue(savedBlock());
    await sut.createBlock(AS_VENDOR, HOTEL, ROOM, { startDate: TODAY, endDate: TODAY });
    expect(db.activity.update.mock.calls).toEqual([[LOCK]]); // reads the test double
  });

  it('judges the number of rooms the room type has after the lock', async () => {
    const { sut, db } = await build();
    // 10 rooms when the request arrived. 4 by the time the lock is taken.
    db.hotelRoomType.findFirst.mockResolvedValueOnce(roomRow()).mockResolvedValue(roomRow({ totalRooms: 4 }));
    await expect(sut.createBlock(AS_VENDOR, HOTEL, ROOM, { ...block, rooms: 5 })).rejects.toMatchObject({
      errorCode: 'HOTEL.BLOCK_EXCEEDS_ROOMS',
      response: { params: { totalRooms: 4 } },
    });
    expect(db.hotelRoomBlock.create).not.toHaveBeenCalled();
  });
});

describe('HotelCalendarService: opening nights again', () => {
  it('removes a block of this room type', async () => {
    const { sut, db } = await build();
    db.hotelRoomBlock.deleteMany.mockResolvedValue({ count: 1 });
    await expect(sut.deleteBlock(AS_VENDOR, HOTEL, ROOM, 'block-1')).resolves.toEqual({ success: true });
    expect(db.hotelRoomBlock.deleteMany).toHaveBeenCalledWith({ where: { id: 'block-1', roomTypeId: ROOM } });
  });

  it('answers 404 for a block of another room type', async () => {
    const { sut, db } = await build();
    db.hotelRoomBlock.deleteMany.mockResolvedValue({ count: 0 });
    await expect(sut.deleteBlock(AS_VENDOR, HOTEL, ROOM, 'block-9')).rejects.toBeInstanceOf(NotFoundException);
  });
});

// ─── One change to a hotel at a time ─────────────────────────────────────────

describe('HotelCalendarService: one change to a hotel at a time', () => {
  const CALENDAR_WRITES: [string, (sut: HotelCalendarService) => Promise<unknown>][] = [
    ['setting date prices', (sut) => sut.setDatePrices(AS_VENDOR, HOTEL, ROOM, { dates: [TODAY], minNights: 2 })],
    ['closing nights', (sut) => sut.createBlock(AS_ADMIN, HOTEL, ROOM, { startDate: TODAY, endDate: TODAY })],
    ['opening nights again', (sut) => sut.deleteBlock(AS_VENDOR, HOTEL, ROOM, 'block-1')],
  ];

  it.each(CALENDAR_WRITES)('%s: the lock is the first statement of the transaction', async (_name, write) => {
    const { sut, db, prisma } = await build();
    db.hotelRoomBlock.create.mockResolvedValue(savedBlock());
    db.hotelRoomBlock.deleteMany.mockResolvedValue({ count: 1 });
    await write(sut);

    const order = callOrder(prisma);
    expect(order.filter((name) => name === '$transaction')).toHaveLength(1);
    const inside = order.slice(order.indexOf('$transaction') + 1);
    expect(inside[0]).toBe('activity.update');
    expect(argOf(db.activity.update)).toEqual(LOCK);
    // Every other statement of the change comes after it, and only reads come before.
    expect(inside.length).toBeGreaterThan(1);
    const before = order.slice(0, order.indexOf('$transaction'));
    expect(before.filter((name) => !/\.(findFirst|findUnique|findMany|count)$/.test(name))).toEqual([]);
  });

  it('reads the room type it decides on after the lock', async () => {
    for (const write of [CALENDAR_WRITES[0][1], CALENDAR_WRITES[1][1]]) {
      const { sut, db, prisma } = await build();
      db.hotelRoomBlock.create.mockResolvedValue(savedBlock());
      await write(sut);
      const order = callOrder(prisma);
      const inside = order.slice(order.indexOf('$transaction') + 1);
      expect(inside.slice(0, 2)).toEqual(['activity.update', 'hotelRoomType.findFirst']);
    }
  });

  it('does not lock a hotel the caller cannot reach', async () => {
    const { sut, db, prisma } = await build();
    db.activity.findFirst.mockResolvedValue(null);
    for (const [, write] of CALENDAR_WRITES) {
      await expect(write(sut)).rejects.toBeInstanceOf(NotFoundException);
    }
    expect(prisma.$transaction).not.toHaveBeenCalled();
    expect(db.activity.update).not.toHaveBeenCalled();
  });
});
