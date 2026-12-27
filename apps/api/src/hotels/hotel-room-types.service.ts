import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { AdminStatusDto } from './dto/admin-hotel.dto';
import { CreateRoomTypeDto, RoomRatesDto, UpdateRoomTypeDto } from './dto/room-type.dto';
import {
  HotelAccessService,
  HotelCaller,
  HotelScope,
  lockHotelRow,
  resubmitRefusedHotel,
  syncHotelRow,
} from './hotel-access.service';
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
  NO_EDIT_OUTCOME,
  ROOM_REVIEW_FIELDS,
  roomTypeEditOutcome,
  uniquePhotos,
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

const notApproved = () => hotelConflict('ROOM_NOT_APPROVED', 'An admin must approve this room type first.');

/** The room types of a hotel that are not removed. */
const liveRooms = (hotelId: string) => ({ activityId: hotelId, deletedAt: null });

/**
 * Room types of a hotel and their two rates. Admins and vendors share these
 * paths; a vendor only reaches their own hotel (see HotelAccessService).
 * Every change starts with lockHotelRow() and ends with syncHotelRow() in the
 * same transaction, and decides on what it reads after the lock.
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

    const { room, hotelResubmitted } = await this.prisma.client.$transaction(async (tx) => {
      await lockHotelRow(tx, hotelId);
      // Counted after the lock: two room types added together cannot both
      // take the last free place, or the same place in the order.
      const where = liveRooms(hotelId);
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
          photos: uniquePhotos(dto.photos ?? []),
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
      // A refused hotel whose vendor adds a room type goes back for review.
      const hotelResubmitted = scope.role === 'VENDOR' && (await resubmitRefusedHotel(tx, hotelId));
      return { room: await this.access.loadRoomType(hotelId, created.id, tx), hotelResubmitted };
    });

    if (scope.role === 'VENDOR') await this.notifier.roomTypeAdded(hotel, room.nameEn);
    if (hotelResubmitted) await this.notifier.hotelEdited(hotel, [], true);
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
    // 404 before anything is locked.
    await this.access.loadRoomType(hotelId, roomTypeId);

    const data = defined({
      nameEn: dto.nameEn,
      nameAr: dto.nameAr,
      descriptionEn: dto.descriptionEn,
      descriptionAr: dto.descriptionAr,
      // Each photo is stored once.
      photos: dto.photos ? uniquePhotos(dto.photos) : undefined,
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
    const rates = rateRows(dto.rates);
    const sent = Object.keys(data).length + rates.length;

    const saved = await this.prisma.client.$transaction(async (tx) => {
      await lockHotelRow(tx, hotelId);
      // The room type as it is now: an admin may have refused it a moment ago.
      const room = await this.access.loadRoomType(hotelId, roomTypeId, tx);

      // Judge the room as it will be after this change, not only what was sent.
      if (dto.baseAdults !== undefined || dto.maxAdults !== undefined || dto.maxExtraBeds !== undefined) {
        assertRoomOccupancy({
          baseAdults: dto.baseAdults ?? room.baseAdults,
          maxAdults: dto.maxAdults ?? room.maxAdults,
          maxExtraBeds: dto.maxExtraBeds ?? room.maxExtraBeds,
        });
      }

      // Only a vendor's edit is reported: admins never notify admins.
      const changed = scope.role === 'VENDOR' ? changedFields(room, data, ROOM_REVIEW_FIELDS) : [];
      const outcome =
        scope.role === 'VENDOR' ? roomTypeEditOutcome(room, { sent, reviewChanged: changed.length }) : NO_EDIT_OUTCOME;

      if (Object.keys(data).length > 0 || outcome.backToPending) {
        await tx.hotelRoomType.update({
          where: { id: roomTypeId },
          // A refused room type goes back to the admin on any save by its
          // vendor, a new price included. Its reason stays until they decide.
          data: { ...data, ...(outcome.backToPending ? { status: 'PENDING' as const } : {}) },
        });
      }
      for (const rate of rates) {
        await tx.hotelRoomRate.upsert({
          where: { roomTypeId_kind: { roomTypeId, kind: rate.kind } },
          update: { pricePerNight: rate.pricePerNight, isActive: rate.isActive },
          create: { roomTypeId, ...rate },
        });
      }
      await syncHotelRow(tx, hotelId);
      // A refused hotel goes back for review when its vendor saves a room type too.
      const hotelResubmitted = scope.role === 'VENDOR' && sent > 0 && (await resubmitRefusedHotel(tx, hotelId));
      return { room: await this.access.loadRoomType(hotelId, roomTypeId, tx), changed, outcome, hotelResubmitted };
    });

    if (saved.outcome.notifyAdmins) {
      await this.notifier.roomTypeEdited(hotel, saved.room.nameEn, saved.changed, saved.outcome.backToPending);
    }
    if (saved.hotelResubmitted) await this.notifier.hotelEdited(hotel, [], true);
    return toRoomType(saved.room);
  }

  async remove(caller: HotelCaller, hotelId: string, roomTypeId: string): Promise<{ success: true }> {
    const scope = await this.access.scopeOf(caller);
    const hotel = await this.access.loadHotel(scope, hotelId);
    await this.access.loadRoomType(hotelId, roomTypeId);

    const hotelResubmitted = await this.prisma.client.$transaction(async (tx) => {
      await lockHotelRow(tx, hotelId);
      // 404 when it was removed a moment ago.
      await this.access.loadRoomType(hotelId, roomTypeId, tx);
      // Removed, not erased: the row stays so past bookings can still name it.
      // PR 2 adds the guard here: a room type with future bookings cannot be removed.
      await tx.hotelRoomType.update({ where: { id: roomTypeId }, data: { deletedAt: new Date() } });
      await syncHotelRow(tx, hotelId);
      // A refused hotel goes back for review when its vendor removes a room type too.
      return scope.role === 'VENDOR' && (await resubmitRefusedHotel(tx, hotelId));
    });
    if (hotelResubmitted) await this.notifier.hotelEdited(hotel, [], true);
    return { success: true };
  }

  /** The complete new order. Refused when the hotel's room types changed meanwhile. */
  async reorder(caller: HotelCaller, hotelId: string, ids: string[]): Promise<HotelRoomTypeView[]> {
    const scope = await this.access.scopeOf(caller);
    await this.access.assertHotel(scope, hotelId);

    const rows = await this.prisma.client.$transaction(async (tx) => {
      await lockHotelRow(tx, hotelId);
      // Compared with the room types the hotel has now, after the lock.
      const where = liveRooms(hotelId);
      const current = await tx.hotelRoomType.findMany({ where, select: { id: true, sortOrder: true } });
      assertSameIds(
        ids,
        current.map((room) => room.id),
      );
      const placeNow = new Map(current.map((room) => [room.id, room.sortOrder]));
      for (const [index, id] of ids.entries()) {
        // One step up or down moves two room types: the others are left alone.
        if (placeNow.get(id) === index) continue;
        await tx.hotelRoomType.updateMany({ where: { id, ...where }, data: { sortOrder: index } });
      }
      return tx.hotelRoomType.findMany({
        where,
        orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
        select: ROOM_TYPE_SELECT,
      });
    });
    return rows.map(toRoomType);
  }

  /** An admin approves (ACTIVE), switches off (INACTIVE) or refuses (BLOCKED) a room type. */
  async setStatusAsAdmin(hotelId: string, roomTypeId: string, dto: AdminStatusDto): Promise<HotelRoomTypeView> {
    const hotel = await this.access.loadHotel(ADMIN, hotelId);
    await this.access.loadRoomType(hotelId, roomTypeId);
    const reason = dto.reason?.trim();
    if (dto.status === 'BLOCKED' && !reason) {
      throw hotelBadRequest('REASON_REQUIRED', 'Write the reason. The vendor will read it.');
    }

    const { before, updated } = await this.prisma.client.$transaction(async (tx) => {
      await lockHotelRow(tx, hotelId);
      const room = await this.access.loadRoomType(hotelId, roomTypeId, tx);
      if (dto.status === 'ACTIVE' && !hasActiveRate(room.rates)) throw needsRate();

      const data: Prisma.HotelRoomTypeUpdateInput = {
        status: dto.status,
        // The reason belongs to a refusal: approving or switching off clears it.
        statusReason: dto.status === 'BLOCKED' ? reason : null,
      };
      // Kept from the first approval, so the hotel may pause and resume it later.
      if (dto.status === 'ACTIVE' && !room.approvedAt) data.approvedAt = new Date();

      await tx.hotelRoomType.update({ where: { id: roomTypeId }, data });
      // A room type going on or off sale can change the hotel's lowest price.
      await syncHotelRow(tx, hotelId);
      return { before: room, updated: await this.access.loadRoomType(hotelId, roomTypeId, tx) };
    });

    const newDecision =
      before.status !== dto.status || (dto.status === 'BLOCKED' && before.statusReason !== reason);
    if (dto.status !== 'INACTIVE' && newDecision) {
      await this.notifier.roomTypeDecided(hotel, before.nameEn, dto.status, reason);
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
    await this.access.loadRoomType(hotelId, roomTypeId);

    const updated = await this.prisma.client.$transaction(async (tx) => {
      await lockHotelRow(tx, hotelId);
      // Read after the lock: an admin's refusal that landed a moment ago is seen here.
      const room = await this.access.loadRoomType(hotelId, roomTypeId, tx);
      if (!vendorMayToggleRoomType(room)) throw notApproved();
      if (status === 'ACTIVE' && !hasActiveRate(room.rates)) throw needsRate();

      // The same rule once more in the write itself, so a refused or waiting
      // room type can never be put on sale by this route. A pause or a
      // resume also clears an old refusal reason.
      const written = await tx.hotelRoomType.updateMany({
        where: {
          id: roomTypeId,
          ...liveRooms(hotelId),
          approvedAt: { not: null },
          status: { in: ['ACTIVE', 'INACTIVE'] },
        },
        data: { status, statusReason: null },
      });
      if (written.count === 0) throw notApproved();
      // A room type going on or off sale can change the hotel's lowest price.
      await syncHotelRow(tx, hotelId);
      return this.access.loadRoomType(hotelId, roomTypeId, tx);
    });
    return toRoomType(updated);
  }
}
