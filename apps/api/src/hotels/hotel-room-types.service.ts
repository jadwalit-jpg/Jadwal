import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { AdminStatusDto } from './dto/admin-hotel.dto';
import { CreateRoomTypeDto, RoomRatesDto, UpdateRoomTypeDto } from './dto/room-type.dto';
import { HotelAccessService, HotelCaller, HotelScope, syncHotelRow } from './hotel-access.service';
import { HOTEL_LIMITS } from './hotel-constants';
import { hotelBadRequest, hotelConflict } from './hotel-errors';
import { HotelRoomTypeView, ROOM_TYPE_SELECT, toRoomType } from './hotel-mappers';
import { HotelNotifier } from './hotel-notifier.service';
import {
  assertRoomOccupancy,
  assertSameIds,
  changedFields,
  defined,
  hasActiveRate,
  ROOM_REVIEW_FIELDS,
  roomTypeEditOutcome,
  vendorMayToggleRoomType,
} from './hotel-rules';

const ADMIN: HotelScope = { role: 'ADMIN' };

type RateKind = 'REFUNDABLE' | 'NON_REFUNDABLE';

/** The rates a request names, as rows. A rate left out is not in the list. */
function rateRows(rates: RoomRatesDto | undefined): { kind: RateKind; pricePerNight: number; isActive: boolean }[] {
  const rows: { kind: RateKind; pricePerNight: number; isActive: boolean }[] = [];
  if (rates?.refundable) rows.push({ kind: 'REFUNDABLE', ...ratePart(rates.refundable) });
  if (rates?.nonRefundable) rows.push({ kind: 'NON_REFUNDABLE', ...ratePart(rates.nonRefundable) });
  return rows;
}

const ratePart = (rate: { pricePerNight: number; isActive: boolean }) => ({
  pricePerNight: rate.pricePerNight,
  isActive: rate.isActive,
});

const needsRate = () => hotelConflict('ROOM_NEEDS_RATE', 'Add a price that is on sale to this room type first.');

/**
 * Room types of a hotel and their two rates. Admins and vendors share these
 * paths; a vendor only reaches their own hotel (see HotelAccessService).
 * Every change ends with syncHotelRow() in the same transaction.
 */
@Injectable()
export class HotelRoomTypesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: HotelAccessService,
    private readonly notifier: HotelNotifier,
  ) {}

  async create(caller: HotelCaller, hotelId: string, dto: CreateRoomTypeDto): Promise<HotelRoomTypeView> {
    const scope = await this.access.scopeOf(caller);
    const hotel = await this.access.loadHotel(scope, hotelId);
    const maxExtraBeds = dto.maxExtraBeds ?? 0;
    assertRoomOccupancy({ baseAdults: dto.baseAdults, maxAdults: dto.maxAdults, maxExtraBeds });

    const room = await this.prisma.client.$transaction(async (tx) => {
      const where = { activityId: hotelId, deletedAt: null };
      if ((await tx.hotelRoomType.count({ where })) >= HOTEL_LIMITS.maxRoomTypes) {
        throw hotelConflict('TOO_MANY_ROOM_TYPES', `A hotel can have up to ${HOTEL_LIMITS.maxRoomTypes} room types.`, {
          max: HOTEL_LIMITS.maxRoomTypes,
        });
      }
      const last = await tx.hotelRoomType.findFirst({
        where,
        orderBy: { sortOrder: 'desc' },
        select: { sortOrder: true },
      });
      const created = await tx.hotelRoomType.create({
        data: {
          activityId: hotelId,
          nameEn: dto.nameEn,
          nameAr: dto.nameAr,
          descriptionEn: dto.descriptionEn ?? '',
          descriptionAr: dto.descriptionAr ?? '',
          photos: dto.photos ?? [],
          bedType: dto.bedType,
          sizeSqm: dto.sizeSqm ?? null,
          baseAdults: dto.baseAdults,
          maxAdults: dto.maxAdults,
          maxKids: dto.maxKids ?? 0,
          maxExtraBeds,
          totalRooms: dto.totalRooms,
          minNights: dto.minNights ?? 1,
          sortOrder: (last?.sortOrder ?? -1) + 1,
          // Every new room type waits for an admin, whoever added it.
          status: 'PENDING',
          rates: { create: rateRows(dto.rates) },
        },
        select: { id: true },
      });
      await syncHotelRow(tx, hotelId);
      return this.access.loadRoomType(hotelId, created.id, tx);
    });

    if (scope.role === 'VENDOR') await this.notifier.roomTypeAdded(hotel, room.nameEn);
    return toRoomType(room);
  }

  async update(
    caller: HotelCaller,
    hotelId: string,
    roomTypeId: string,
    dto: UpdateRoomTypeDto,
  ): Promise<HotelRoomTypeView> {
    const scope = await this.access.scopeOf(caller);
    const hotel = await this.access.loadHotel(scope, hotelId);
    const room = await this.access.loadRoomType(hotelId, roomTypeId);

    // Judge the room as it will be after this change, not only what was sent.
    if (dto.baseAdults !== undefined || dto.maxAdults !== undefined || dto.maxExtraBeds !== undefined) {
      assertRoomOccupancy({
        baseAdults: dto.baseAdults ?? room.baseAdults,
        maxAdults: dto.maxAdults ?? room.maxAdults,
        maxExtraBeds: dto.maxExtraBeds ?? room.maxExtraBeds,
      });
    }

    const data = defined({
      nameEn: dto.nameEn,
      nameAr: dto.nameAr,
      descriptionEn: dto.descriptionEn,
      descriptionAr: dto.descriptionAr,
      photos: dto.photos,
      bedType: dto.bedType,
      sizeSqm: dto.sizeSqm,
      baseAdults: dto.baseAdults,
      maxAdults: dto.maxAdults,
      maxKids: dto.maxKids,
      maxExtraBeds: dto.maxExtraBeds,
      // Fewer rooms than a block closes is allowed: reads cope with it.
      totalRooms: dto.totalRooms,
      minNights: dto.minNights,
    });
    // Only a vendor's edit is reported: admins never notify admins.
    const changed = scope.role === 'VENDOR' ? changedFields(room, data, ROOM_REVIEW_FIELDS) : [];
    const outcome = roomTypeEditOutcome(room, changed.length);

    const updated = await this.prisma.client.$transaction(async (tx) => {
      if (Object.keys(data).length > 0 || outcome.backToPending) {
        await tx.hotelRoomType.update({
          where: { id: roomTypeId },
          // A refused room type goes back to the admin. Its reason stays until they decide.
          data: { ...data, ...(outcome.backToPending ? { status: 'PENDING' as const } : {}) },
        });
      }
      for (const rate of rateRows(dto.rates)) {
        await tx.hotelRoomRate.upsert({
          where: { roomTypeId_kind: { roomTypeId, kind: rate.kind } },
          update: { pricePerNight: rate.pricePerNight, isActive: rate.isActive },
          create: { roomTypeId, ...rate },
        });
      }
      await syncHotelRow(tx, hotelId);
      return this.access.loadRoomType(hotelId, roomTypeId, tx);
    });

    if (outcome.notifyAdmins) {
      await this.notifier.roomTypeEdited(hotel, updated.nameEn, changed, outcome.backToPending);
    }
    return toRoomType(updated);
  }

  async remove(caller: HotelCaller, hotelId: string, roomTypeId: string): Promise<{ success: true }> {
    const scope = await this.access.scopeOf(caller);
    await this.access.assertHotel(scope, hotelId);
    await this.access.loadRoomType(hotelId, roomTypeId);

    await this.prisma.client.$transaction(async (tx) => {
      // Removed, not erased: the row stays so past bookings can still name it.
      // PR 2 adds the guard here: a room type with future bookings cannot be removed.
      await tx.hotelRoomType.update({ where: { id: roomTypeId }, data: { deletedAt: new Date() } });
      await syncHotelRow(tx, hotelId);
    });
    return { success: true };
  }

  /** The complete new order. Refused when the hotel's room types changed meanwhile. */
  async reorder(caller: HotelCaller, hotelId: string, ids: string[]): Promise<HotelRoomTypeView[]> {
    const scope = await this.access.scopeOf(caller);
    const hotel = await this.access.loadHotel(scope, hotelId);
    assertSameIds(
      ids,
      hotel.hotelRoomTypes.map((room) => room.id),
    );

    const db = this.prisma.client;
    await db.$transaction(
      ids.map((id, index) =>
        db.hotelRoomType.updateMany({
          where: { id, activityId: hotelId, deletedAt: null },
          data: { sortOrder: index },
        }),
      ),
    );
    const rows = await db.hotelRoomType.findMany({
      where: { activityId: hotelId, deletedAt: null },
      orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
      select: ROOM_TYPE_SELECT,
    });
    return rows.map(toRoomType);
  }

  /** An admin approves (ACTIVE), switches off (INACTIVE) or refuses (BLOCKED) a room type. */
  async setStatusAsAdmin(hotelId: string, roomTypeId: string, dto: AdminStatusDto): Promise<HotelRoomTypeView> {
    const hotel = await this.access.loadHotel(ADMIN, hotelId);
    const room = await this.access.loadRoomType(hotelId, roomTypeId);
    const reason = dto.reason?.trim();
    if (dto.status === 'BLOCKED' && !reason) {
      throw hotelBadRequest('REASON_REQUIRED', 'Write the reason. The vendor will read it.');
    }
    if (dto.status === 'ACTIVE' && !hasActiveRate(room.rates)) throw needsRate();

    const data: Prisma.HotelRoomTypeUpdateInput = { status: dto.status };
    if (dto.status === 'ACTIVE') {
      data.statusReason = null;
      // Kept from the first approval, so the hotel may pause and resume it later.
      if (!room.approvedAt) data.approvedAt = new Date();
    }
    if (dto.status === 'BLOCKED') data.statusReason = reason;

    const updated = await this.writeStatus(hotelId, roomTypeId, data);

    const newDecision =
      room.status !== dto.status || (dto.status === 'BLOCKED' && room.statusReason !== reason);
    if (dto.status !== 'INACTIVE' && newDecision) {
      await this.notifier.roomTypeDecided(hotel, room.nameEn, dto.status, reason);
    }
    return toRoomType(updated);
  }

  /** A hotel may pause and resume a room type that was approved once. */
  async setStatusAsVendor(
    userId: string,
    hotelId: string,
    roomTypeId: string,
    status: 'ACTIVE' | 'INACTIVE',
  ): Promise<HotelRoomTypeView> {
    const scope = await this.access.scopeOf({ role: 'VENDOR', userId });
    await this.access.assertHotel(scope, hotelId);
    const room = await this.access.loadRoomType(hotelId, roomTypeId);
    if (!vendorMayToggleRoomType(room)) {
      throw hotelConflict('ROOM_NOT_APPROVED', 'An admin must approve this room type first.');
    }
    if (status === 'ACTIVE' && !hasActiveRate(room.rates)) throw needsRate();

    return toRoomType(await this.writeStatus(hotelId, roomTypeId, { status }));
  }

  private writeStatus(hotelId: string, roomTypeId: string, data: Prisma.HotelRoomTypeUpdateInput) {
    return this.prisma.client.$transaction(async (tx) => {
      await tx.hotelRoomType.update({ where: { id: roomTypeId }, data });
      // A room type going on or off sale can change the hotel's lowest price.
      await syncHotelRow(tx, hotelId);
      return this.access.loadRoomType(hotelId, roomTypeId, tx);
    });
  }
}
