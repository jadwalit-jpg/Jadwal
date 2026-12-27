import { Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { CreateRoomBlockDto, DatePricesQueryDto, RoomBlocksQueryDto, SetDatePricesDto } from './dto/calendar.dto';
import { HotelAccessService, HotelCaller, lockHotelRow } from './hotel-access.service';
import { HOTEL_LIMITS } from './hotel-constants';
import { dateToYmd, hotelToday, ymdToDate } from './hotel-dates';
import { hotelBadRequest, hotelConflict } from './hotel-errors';
import {
  DATE_PRICE_SELECT,
  HotelDatePriceView,
  HotelRoomBlockView,
  ROOM_BLOCK_SELECT,
  RoomTypeRow,
  toDatePrice,
  toRoomBlock,
} from './hotel-mappers';
import {
  assertBlockRequest,
  assertCalendarRange,
  assertFutureDates,
  assertRatesExist,
  DatePricePatch,
  defined,
  isEmptyDatePricePatch,
  planDatePriceWrites,
} from './hotel-rules';

/**
 * The calendar of a room type: prices on chosen dates and closed nights.
 * Neither changes the hotel's lowest price or capacity, so nothing here
 * calls syncHotelRow(). Admins are never notified about these.
 *
 * Every change starts with lockHotelRow(), like every other change to a
 * hotel, and decides on what it reads after the lock. Two saves for the same
 * dates then cannot both add a row, and the limit of closed periods holds.
 */
@Injectable()
export class HotelCalendarService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: HotelAccessService,
  ) {}

  /** The room type, after checking the caller may reach its hotel. */
  private async roomType(caller: HotelCaller, hotelId: string, roomTypeId: string): Promise<RoomTypeRow> {
    const scope = await this.access.scopeOf(caller);
    await this.access.assertHotel(scope, hotelId);
    return this.access.loadRoomType(hotelId, roomTypeId);
  }

  // ─── Prices on chosen dates ────────────────────────────────────────────────

  async getDatePrices(
    caller: HotelCaller,
    hotelId: string,
    roomTypeId: string,
    query: DatePricesQueryDto,
  ): Promise<HotelDatePriceView[]> {
    await this.roomType(caller, hotelId, roomTypeId);
    assertCalendarRange(query.from, query.to);
    const rows = await this.prisma.client.hotelRoomDatePrice.findMany({
      where: { roomTypeId, date: { gte: ymdToDate(query.from), lte: ymdToDate(query.to) } },
      orderBy: { date: 'asc' },
      select: DATE_PRICE_SELECT,
    });
    return rows.map(toDatePrice);
  }

  /**
   * Sets the same values on every date of the request. A date keeps one row at
   * most; a row left with no value is removed. Answers with the rows those
   * dates have afterwards.
   */
  async setDatePrices(
    caller: HotelCaller,
    hotelId: string,
    roomTypeId: string,
    dto: SetDatePricesDto,
  ): Promise<HotelDatePriceView[]> {
    await this.roomType(caller, hotelId, roomTypeId);
    const patch: DatePricePatch = {
      refundablePrice: dto.refundablePrice,
      nonRefundablePrice: dto.nonRefundablePrice,
      minNights: dto.minNights,
    };
    if (isEmptyDatePricePatch(patch)) {
      throw hotelBadRequest('NOTHING_TO_SET', 'Choose a price or a minimum stay to set.');
    }
    assertFutureDates(dto.dates, hotelToday());

    const dates = dto.dates.map(ymdToDate);
    const where: Prisma.HotelRoomDatePriceWhereInput = { roomTypeId, date: { in: dates } };
    const rows = await this.prisma.client.$transaction(async (tx) => {
      await lockHotelRow(tx, hotelId);
      // The room type as it is now: 404 when it was removed a moment ago.
      const room = await this.access.loadRoomType(hotelId, roomTypeId, tx);
      assertRatesExist(
        patch,
        room.rates.map((rate) => rate.kind),
      );

      const existing = await tx.hotelRoomDatePrice.findMany({ where, select: DATE_PRICE_SELECT });
      const byDate = new Map(existing.map((row) => [dateToYmd(row.date), row]));
      const writes = planDatePriceWrites(dto.dates, byDate, patch);

      if (writes.deleteIds.length > 0) {
        await tx.hotelRoomDatePrice.deleteMany({ where: { id: { in: writes.deleteIds } } });
      }
      if (writes.updateIds.length > 0) {
        // Every kept row gets the same change, so one statement does them all.
        await tx.hotelRoomDatePrice.updateMany({ where: { id: { in: writes.updateIds } }, data: defined(patch) });
      }
      if (writes.createDates.length > 0) {
        await tx.hotelRoomDatePrice.createMany({
          data: writes.createDates.map((date) => ({
            roomTypeId,
            date: ymdToDate(date),
            refundablePrice: patch.refundablePrice ?? null,
            nonRefundablePrice: patch.nonRefundablePrice ?? null,
            minNights: patch.minNights ?? null,
          })),
        });
      }
      return tx.hotelRoomDatePrice.findMany({ where, orderBy: { date: 'asc' }, select: DATE_PRICE_SELECT });
    });
    return rows.map(toDatePrice);
  }

  // ─── Closed nights ─────────────────────────────────────────────────────────

  /** With from and to: the blocks that touch that range. With neither: the blocks still ahead. */
  async getBlocks(
    caller: HotelCaller,
    hotelId: string,
    roomTypeId: string,
    query: RoomBlocksQueryDto,
  ): Promise<HotelRoomBlockView[]> {
    await this.roomType(caller, hotelId, roomTypeId);

    let where: Prisma.HotelRoomBlockWhereInput;
    if (query.from === undefined && query.to === undefined) {
      where = { roomTypeId, endDate: { gte: ymdToDate(hotelToday()) } };
    } else {
      if (query.from === undefined || query.to === undefined) {
        throw hotelBadRequest('RANGE_INVALID', 'Send both dates, or neither.');
      }
      assertCalendarRange(query.from, query.to);
      where = {
        roomTypeId,
        startDate: { lte: ymdToDate(query.to) },
        endDate: { gte: ymdToDate(query.from) },
      };
    }
    const rows = await this.prisma.client.hotelRoomBlock.findMany({
      where,
      orderBy: [{ startDate: 'asc' }, { createdAt: 'asc' }],
      select: ROOM_BLOCK_SELECT,
    });
    return rows.map(toRoomBlock);
  }

  async createBlock(
    caller: HotelCaller,
    hotelId: string,
    roomTypeId: string,
    dto: CreateRoomBlockDto,
  ): Promise<HotelRoomBlockView> {
    await this.roomType(caller, hotelId, roomTypeId);
    const today = hotelToday();

    const block = await this.prisma.client.$transaction(async (tx) => {
      await lockHotelRow(tx, hotelId);
      // Checked against the rooms the type has now, and counted after the lock.
      const room = await this.access.loadRoomType(hotelId, roomTypeId, tx);
      assertBlockRequest(dto, room.totalRooms, today);
      const ahead = await tx.hotelRoomBlock.count({ where: { roomTypeId, endDate: { gte: ymdToDate(today) } } });
      if (ahead >= HOTEL_LIMITS.maxBlocksPerRoomType) {
        throw hotelConflict('TOO_MANY_BLOCKS', 'This room type has too many closed periods. Remove one first.', {
          max: HOTEL_LIMITS.maxBlocksPerRoomType,
        });
      }
      return tx.hotelRoomBlock.create({
        data: {
          roomTypeId,
          startDate: ymdToDate(dto.startDate),
          endDate: ymdToDate(dto.endDate),
          rooms: dto.rooms ?? null,
          note: dto.note?.trim() || null,
        },
        select: ROOM_BLOCK_SELECT,
      });
    });
    return toRoomBlock(block);
  }

  async deleteBlock(
    caller: HotelCaller,
    hotelId: string,
    roomTypeId: string,
    blockId: string,
  ): Promise<{ success: true }> {
    await this.roomType(caller, hotelId, roomTypeId);
    await this.prisma.client.$transaction(async (tx) => {
      await lockHotelRow(tx, hotelId);
      // The room type in the where clause keeps a block of another room out of reach.
      const result = await tx.hotelRoomBlock.deleteMany({ where: { id: blockId, roomTypeId } });
      if (result.count === 0) throw new NotFoundException('Block not found');
    });
    return { success: true };
  }
}
