/**
 * HotelAreasService with the database replaced by a test double: the areas of
 * a city that admins manage and hotels pick from.
 */

import { ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { Prisma } from '@prisma/client';
import { makePrismaMock as makeDb } from '../../test/mocks/prisma.mock'; // the shared Prisma test double
import { PrismaService } from '../prisma/prisma.service';
import { HotelAccessService } from './hotel-access.service';
import { HotelAreasService } from './hotel-areas.service';
import { HOTEL_LIMITS } from './hotel-constants';
import { AREA_SELECT } from './hotel-mappers';

const CITY = 'city-1';
const AREA = 'area-1';
const USER = 'user-1';

/** What a jest.fn() was called with: the first argument of call number `call`. */
const argOf = (fn: jest.Mock, call = 0) => fn.mock.calls[call][0]; // reads the test double

const areaRow = (over: Record<string, unknown> = {}) => ({
  id: AREA,
  cityId: CITY,
  nameEn: 'The Pearl',
  nameAr: 'اللؤلؤة',
  sortOrder: 1,
  ...over,
});

/** The error Prisma throws when a unique index refuses a row. */
const uniqueViolation = () =>
  new Prisma.PrismaClientKnownRequestError('Unique constraint failed', { code: 'P2002', clientVersion: 'test' });

async function build() {
  const prisma = makeDb();
  const mod = await Test.createTestingModule({
    providers: [HotelAreasService, HotelAccessService, { provide: PrismaService, useValue: prisma }],
  }).compile();

  const db = prisma._client;
  db.vendor.findUnique.mockResolvedValue({
    id: 'vendor-1',
    status: 'ACTIVE',
    countryId: 'country-1',
    businessNameEn: 'Sea Hotels',
  });
  db.city.findUnique.mockResolvedValue({ id: CITY });
  db.area.findUnique.mockResolvedValue(areaRow());
  db.area.create.mockResolvedValue(areaRow());
  db.area.update.mockResolvedValue({ ...areaRow(), _count: { hotels: 2 } });
  return { sut: mod.get(HotelAreasService), db };
}

describe('HotelAreasService: lists', () => {
  it('gives an admin the areas with the number of hotels in each', async () => {
    const { sut, db } = await build();
    db.area.findMany.mockResolvedValue([
      { ...areaRow(), _count: { hotels: 3 } },
      { ...areaRow({ id: 'area-2', nameEn: 'West Bay', sortOrder: 2 }), _count: { hotels: 0 } },
    ]);
    const areas = await sut.listForAdmin({ cityId: CITY });
    expect(areas).toEqual([
      { id: AREA, cityId: CITY, nameEn: 'The Pearl', nameAr: 'اللؤلؤة', sortOrder: 1, hotelCount: 3 },
      { id: 'area-2', cityId: CITY, nameEn: 'West Bay', nameAr: 'اللؤلؤة', sortOrder: 2, hotelCount: 0 },
    ]);
    const query = argOf(db.area.findMany);
    expect(query.where).toEqual({ cityId: CITY });
    expect(query.orderBy).toEqual([{ sortOrder: 'asc' }, { nameEn: 'asc' }]);
    // A deleted hotel does not count as a hotel in the area.
    expect(query.select._count).toEqual({ select: { hotels: { where: { activity: { deletedAt: null } } } } });
  });

  it('lists every city for an admin who names none', async () => {
    const { sut, db } = await build();
    await sut.listForAdmin({});
    expect(argOf(db.area.findMany).where).toEqual({});
  });

  it('gives a vendor the areas of one city, without the hotel count', async () => {
    const { sut, db } = await build();
    db.area.findMany.mockResolvedValue([areaRow()]);
    const areas = await sut.listForVendor(USER, { cityId: CITY });
    expect(db.area.findMany).toHaveBeenCalledWith({
      where: { cityId: CITY },
      orderBy: [{ sortOrder: 'asc' }, { nameEn: 'asc' }],
      select: AREA_SELECT,
    });
    expect(areas).toEqual([{ id: AREA, cityId: CITY, nameEn: 'The Pearl', nameAr: 'اللؤلؤة', sortOrder: 1 }]);
    expect(areas[0]).not.toHaveProperty('hotelCount');
  });

  it('gives a vendor who names no city the areas of their own country', async () => {
    const { sut, db } = await build();
    await sut.listForVendor(USER, {});
    expect(argOf(db.area.findMany).where).toEqual({ city: { countryId: 'country-1' } });
  });

  it('refuses a user with no vendor profile and a suspended vendor', async () => {
    const { sut, db } = await build();
    db.vendor.findUnique.mockResolvedValue(null);
    await expect(sut.listForVendor(USER, {})).rejects.toBeInstanceOf(NotFoundException);
    db.vendor.findUnique.mockResolvedValue({ id: 'vendor-1', status: 'SUSPENDED', countryId: 'c', businessNameEn: 'x' });
    await expect(sut.listForVendor(USER, {})).rejects.toBeInstanceOf(ForbiddenException);
    expect(db.area.findMany).not.toHaveBeenCalled();
  });
});

describe('HotelAreasService: create', () => {
  const dto = { cityId: CITY, nameEn: 'The Pearl', nameAr: 'اللؤلؤة' };

  it('adds an area, first in the list unless a place is given', async () => {
    const { sut, db } = await build();
    const area = await sut.create(dto);
    expect(db.area.create).toHaveBeenCalledWith({
      data: { cityId: CITY, nameEn: 'The Pearl', nameAr: 'اللؤلؤة', sortOrder: 0 },
      select: AREA_SELECT,
    });
    expect(area).toMatchObject({ id: AREA, hotelCount: 0 });

    await sut.create({ ...dto, sortOrder: 7 });
    expect(argOf(db.area.create, 1).data.sortOrder).toBe(7);
  });

  it('answers 404 for a city that does not exist', async () => {
    const { sut, db } = await build();
    db.city.findUnique.mockResolvedValue(null);
    await expect(sut.create(dto)).rejects.toBeInstanceOf(NotFoundException);
    expect(db.area.create).not.toHaveBeenCalled();
  });

  it('refuses a name the city already has, whatever the capitals', async () => {
    const { sut, db } = await build();
    db.area.findFirst.mockResolvedValue({ id: 'area-9' });
    const attempt = sut.create({ ...dto, nameEn: 'the pearl' });
    await expect(attempt).rejects.toBeInstanceOf(ConflictException);
    await expect(attempt).rejects.toMatchObject({ errorCode: 'HOTEL.AREA_EXISTS' });
    expect(argOf(db.area.findFirst).where).toEqual({
      cityId: CITY,
      nameEn: { equals: 'the pearl', mode: 'insensitive' },
    });
    expect(db.area.create).not.toHaveBeenCalled();
  });

  it('gives the same answer when two admins add the name at the same moment', async () => {
    const { sut, db } = await build();
    db.area.create.mockRejectedValue(uniqueViolation());
    await expect(sut.create(dto)).rejects.toMatchObject({ errorCode: 'HOTEL.AREA_EXISTS' });
  });

  it('passes other database errors on', async () => {
    const { sut, db } = await build();
    db.area.create.mockRejectedValue(new Error('connection lost'));
    await expect(sut.create(dto)).rejects.toThrow('connection lost');
  });

  it('refuses one area more than a city may have', async () => {
    const { sut, db } = await build();
    db.area.count.mockResolvedValue(HOTEL_LIMITS.maxAreasPerCity);
    const attempt = sut.create(dto);
    await expect(attempt).rejects.toBeInstanceOf(ConflictException);
    await expect(attempt).rejects.toMatchObject({
      errorCode: 'HOTEL.TOO_MANY_AREAS',
      response: { params: { max: HOTEL_LIMITS.maxAreasPerCity } },
    });
    expect(db.area.count).toHaveBeenCalledWith({ where: { cityId: CITY } });
    expect(db.area.create).not.toHaveBeenCalled();
  });
});

describe('HotelAreasService: update', () => {
  it('changes only what was sent and answers with the hotel count', async () => {
    const { sut, db } = await build();
    const area = await sut.update(AREA, { sortOrder: 5 });
    expect(argOf(db.area.update)).toMatchObject({ where: { id: AREA }, data: { sortOrder: 5 } });
    expect(area).toMatchObject({ id: AREA, hotelCount: 2 });
    // The name was not sent, so nobody else's name needs checking.
    expect(db.area.findFirst).not.toHaveBeenCalled();
  });

  it('answers 404 for an area that does not exist', async () => {
    const { sut, db } = await build();
    db.area.findUnique.mockResolvedValue(null);
    await expect(sut.update(AREA, { nameEn: 'West Bay' })).rejects.toBeInstanceOf(NotFoundException);
    expect(db.area.update).not.toHaveBeenCalled();
  });

  it('refuses a new name another area of the city has', async () => {
    const { sut, db } = await build();
    db.area.findFirst.mockResolvedValue({ id: 'area-2' });
    const attempt = sut.update(AREA, { nameEn: 'West Bay' });
    await expect(attempt).rejects.toBeInstanceOf(ConflictException);
    await expect(attempt).rejects.toMatchObject({ errorCode: 'HOTEL.AREA_EXISTS' });
    // The area itself is left out of the search.
    expect(argOf(db.area.findFirst).where).toEqual({
      cityId: CITY,
      nameEn: { equals: 'West Bay', mode: 'insensitive' },
      NOT: { id: AREA },
    });
    expect(db.area.update).not.toHaveBeenCalled();
  });

  it('lets an area change the capitals of its own name', async () => {
    const { sut, db } = await build();
    await sut.update(AREA, { nameEn: 'THE PEARL' });
    expect(db.area.findFirst).not.toHaveBeenCalled();
    expect(argOf(db.area.update).data).toEqual({ nameEn: 'THE PEARL' });
  });

  it('answers AREA_EXISTS when the database refuses the name', async () => {
    const { sut, db } = await build();
    db.area.update.mockRejectedValue(uniqueViolation());
    await expect(sut.update(AREA, { nameEn: 'West Bay' })).rejects.toMatchObject({ errorCode: 'HOTEL.AREA_EXISTS' });
  });
});

describe('HotelAreasService: remove', () => {
  it('refuses while a hotel uses the area', async () => {
    const { sut, db } = await build();
    db.hotelDetails.count.mockResolvedValue(2);
    const attempt = sut.remove(AREA);
    await expect(attempt).rejects.toBeInstanceOf(ConflictException);
    await expect(attempt).rejects.toMatchObject({
      errorCode: 'HOTEL.AREA_IN_USE',
      response: { params: { hotels: 2 } },
    });
    // Only hotels that still exist count.
    expect(db.hotelDetails.count).toHaveBeenCalledWith({ where: { areaId: AREA, activity: { deletedAt: null } } });
    expect(db.area.delete).not.toHaveBeenCalled();
  });

  it('removes an area no hotel uses, after freeing deleted hotels from it', async () => {
    const { sut, db } = await build();
    await expect(sut.remove(AREA)).resolves.toEqual({ success: true });
    expect(db.hotelDetails.updateMany).toHaveBeenCalledWith({
      where: { areaId: AREA, activity: { deletedAt: { not: null } } },
      data: { areaId: null },
    });
    expect(db.area.delete).toHaveBeenCalledWith({ where: { id: AREA } });
  });

  it('answers 404 for an area that does not exist', async () => {
    const { sut, db } = await build();
    db.area.findUnique.mockResolvedValue(null);
    await expect(sut.remove(AREA)).rejects.toBeInstanceOf(NotFoundException);
    expect(db.area.delete).not.toHaveBeenCalled();
  });
});
