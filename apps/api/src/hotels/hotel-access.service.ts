import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { hotelBadRequest } from './hotel-errors';
import {
  ADMIN_HOTEL_SELECT,
  HOTEL_WORK_SELECT,
  HotelDetailView,
  HotelWorkRow,
  ROOM_TYPE_SELECT,
  RoomTypeRow,
  toAdminHotelDetail,
  toVendorHotelDetail,
  VENDOR_HOTEL_SELECT,
} from './hotel-mappers';
import { computeCapacity, computeFromPrice } from './hotel-rules';

/** Who is calling: an admin, or the logged-in user of a vendor account. */
export type HotelCaller = { role: 'ADMIN'; userId: string } | { role: 'VENDOR'; userId: string };

/** The caller once the vendor account is known. An admin sees every hotel. */
export type HotelScope =
  | { role: 'ADMIN' }
  | { role: 'VENDOR'; vendorId: string; countryId: string; businessNameEn: string };

type Db = Prisma.TransactionClient;

/**
 * Finds hotels and room types for the other hotel services, always through
 * the same three checks: the row is a HOTEL, it is not deleted, and a vendor
 * only ever reaches their own. Anything else reads as "not found".
 */
@Injectable()
export class HotelAccessService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * The vendor account of a logged-in user. The same gate as
   * VendorService.resolveVendor: no vendor profile is 404, a suspended
   * vendor is 403.
   */
  async resolveVendor(userId: string) {
    const vendor = await this.prisma.client.vendor.findUnique({
      where: { userId },
      select: { id: true, status: true, countryId: true, businessNameEn: true },
    });
    if (!vendor) throw new NotFoundException('Vendor profile not found');
    if (vendor.status === 'SUSPENDED') {
      throw new ForbiddenException('Your vendor account is suspended');
    }
    return vendor;
  }

  async scopeOf(caller: HotelCaller): Promise<HotelScope> {
    if (caller.role === 'ADMIN') return { role: 'ADMIN' };
    const vendor = await this.resolveVendor(caller.userId);
    return {
      role: 'VENDOR',
      vendorId: vendor.id,
      countryId: vendor.countryId,
      businessNameEn: vendor.businessNameEn,
    };
  }

  /** The where clause every hotel read and write starts from. */
  hotelWhere(scope: HotelScope, hotelId: string): Prisma.ActivityWhereInput {
    return {
      id: hotelId,
      listingType: 'HOTEL',
      deletedAt: null,
      ...(scope.role === 'VENDOR' ? { vendorId: scope.vendorId } : {}),
    };
  }

  /**
   * The hotel before a change. 404 for an activity, a deleted hotel or another vendor's hotel.
   * Pass the transaction to read the hotel as it is after lockHotelRow().
   */
  async loadHotel(scope: HotelScope, hotelId: string, db: Db = this.prisma.client): Promise<HotelWorkRow> {
    const hotel = await db.activity.findFirst({
      where: this.hotelWhere(scope, hotelId),
      select: HOTEL_WORK_SELECT,
    });
    if (!hotel) throw new NotFoundException('Hotel not found');
    return hotel;
  }

  /** The same checks when the hotel's content is not needed. */
  async assertHotel(scope: HotelScope, hotelId: string): Promise<void> {
    const hotel = await this.prisma.client.activity.findFirst({
      where: this.hotelWhere(scope, hotelId),
      select: { id: true },
    });
    if (!hotel) throw new NotFoundException('Hotel not found');
  }

  /** A room type of that hotel. Removed room types and other hotels' room types are 404. */
  async loadRoomType(hotelId: string, roomTypeId: string, db: Db = this.prisma.client): Promise<RoomTypeRow> {
    const room = await db.hotelRoomType.findFirst({
      where: { id: roomTypeId, activityId: hotelId, deletedAt: null },
      select: ROOM_TYPE_SELECT,
    });
    if (!room) throw new NotFoundException('Room type not found');
    return room;
  }

  /** The hotel as the caller may see it: the admin answer or the vendor answer. */
  async readDetail(scope: HotelScope, hotelId: string): Promise<HotelDetailView> {
    const where = this.hotelWhere(scope, hotelId);
    if (scope.role === 'ADMIN') {
      const row = await this.prisma.client.activity.findFirst({ where, select: ADMIN_HOTEL_SELECT });
      if (!row) throw new NotFoundException('Hotel not found');
      return toAdminHotelDetail(row);
    }
    const row = await this.prisma.client.activity.findFirst({ where, select: VENDOR_HOTEL_SELECT });
    if (!row) throw new NotFoundException('Hotel not found');
    return toVendorHotelDetail(row);
  }

  /** A hotel may only sit in a city of its vendor's country. */
  async assertCityInCountry(cityId: string, countryId: string, db: Db = this.prisma.client) {
    const city = await db.city.findUnique({
      where: { id: cityId },
      select: { id: true, countryId: true, lat: true, lng: true },
    });
    if (!city || city.countryId !== countryId) {
      throw hotelBadRequest('CITY_NOT_IN_COUNTRY', "This city is not in the vendor's country.");
    }
    return city;
  }

  async assertAreaInCity(areaId: string, cityId: string, db: Db = this.prisma.client) {
    const area = await db.area.findUnique({
      where: { id: areaId },
      select: { id: true, cityId: true },
    });
    if (!area || area.cityId !== cityId) {
      throw hotelBadRequest('AREA_NOT_IN_CITY', 'This area is not in the chosen city.');
    }
  }
}

/**
 * Locks the hotel's row until the transaction ends. Two changes to the same
 * hotel then run one after the other, and the second one reads what the
 * first one saved.
 *
 * EVERY transaction that changes a hotel, its room types, its date prices or
 * its closed nights calls this as its FIRST statement, before it reads
 * anything it decides on (how many room types there are, the next place in
 * the order, whether the hotel is live, whether a room type is approved).
 * Without it two saves sent together both read the old rows: the hotel's
 * lowest price went wrong, the room type limit was passed, and a hotel could
 * go live while its description was being emptied.
 *
 * Always the hotel row first and room type rows after it, so two
 * transactions can never wait for each other. The write is the lock: the
 * database makes the next transaction wait on this row.
 */
export async function lockHotelRow(tx: Db, hotelId: string): Promise<void> {
  await tx.activity.update({ where: { id: hotelId }, data: { updatedAt: new Date() }, select: { id: true } });
}

/**
 * A refused (BLOCKED) hotel goes back for review when its vendor changes a
 * room type as well, not only the hotel's own details: the reason may have
 * been about a room. Call it under the hotel's lock. True when the hotel moved
 * back to PENDING, so the caller tells the admins once.
 */
export async function resubmitRefusedHotel(tx: Db, hotelId: string): Promise<boolean> {
  const moved = await tx.activity.updateMany({
    where: { id: hotelId, listingType: 'HOTEL', status: 'BLOCKED' },
    data: { status: 'PENDING' },
  });
  return moved.count > 0;
}

/**
 * Keeps the two columns of the hotel's "activities" row that the rest of the
 * site reads: pricePerPerson (lowest nightly price on sale) and capacity.
 * They are never taken from a request. Call this inside the transaction of
 * every change to rates, room types or the kids policy, so the row can never
 * disagree with the room types. The transaction must hold the hotel's lock
 * (lockHotelRow) from its start: these numbers are worked out from rows read
 * here, and a save running beside this one would otherwise be missed.
 */
export async function syncHotelRow(tx: Db, hotelId: string): Promise<void> {
  const rooms = await tx.hotelRoomType.findMany({
    where: { activityId: hotelId, deletedAt: null },
    select: {
      status: true,
      totalRooms: true,
      maxAdults: true,
      maxKids: true,
      rates: { select: { pricePerNight: true, isActive: true } },
    },
  });
  const details = await tx.hotelDetails.findUnique({
    where: { activityId: hotelId },
    select: { freeKidsDontCount: true },
  });
  await tx.activity.update({
    where: { id: hotelId },
    data: {
      pricePerPerson: computeFromPrice(rooms).toFixed(2),
      capacity: computeCapacity(rooms, details?.freeKidsDontCount ?? false),
    },
  });
}
