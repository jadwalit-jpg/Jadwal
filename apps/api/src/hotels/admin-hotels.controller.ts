import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Query,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { SkipThrottle, Throttle } from '@nestjs/throttler';
import { AdminAuditInterceptor } from '../admin/interceptors/audit.interceptor';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { Roles } from '../auth/decorators/roles.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { RequestUser } from '../auth/interfaces/request-user.interface';
import { RATE_LIMIT_ADMIN, RATE_LIMIT_STRICT, RATE_LIMIT_WRITE } from '../common/throttle-config';
import {
  AdminHotelsQueryDto,
  AdminHotelStatusDto,
  AdminStatusDto,
  CreateHotelDto,
  UpdateHotelCommissionDto,
} from './dto/admin-hotel.dto';
import { CreateRoomBlockDto, DatePricesQueryDto, RoomBlocksQueryDto, SetDatePricesDto } from './dto/calendar.dto';
import { AdminUpdateHotelDetailsDto } from './dto/hotel-details.dto';
import { CreateRoomTypeDto, RoomTypeOrderDto, UpdateRoomTypeDto } from './dto/room-type.dto';
import { HotelCaller } from './hotel-access.service';
import { HotelCalendarService } from './hotel-calendar.service';
import { HotelRoomTypesService } from './hotel-room-types.service';
import { HotelsService } from './hotels.service';

const asAdmin = (user: RequestUser): HotelCaller => ({ role: 'ADMIN', userId: user.id });

/**
 * Hotels for admins. Same guards and audit as AdminController. Reads use the
 * generous admin limit and a form save the write limit. The three routes an
 * admin taps many times in a row (moving a room type one place, approving
 * room types one by one, removing closed periods) stay on the admin limit:
 * the write limit of 10 a minute would stop a normal session.
 */
@Controller('admin/hotels')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('ADMIN')
@UseInterceptors(AdminAuditInterceptor)
// Skip the two global tiers meant for public pages, as AdminController does,
// so the admin limit below is the one that applies.
@SkipThrottle({ long: true, availability: true })
@Throttle(RATE_LIMIT_ADMIN)
export class AdminHotelsController {
  constructor(
    private readonly hotels: HotelsService,
    private readonly roomTypes: HotelRoomTypesService,
    private readonly calendar: HotelCalendarService,
  ) {}

  // ─── Hotel ─────────────────────────────────────────────────────────────────
  @Get()
  list(@Query() query: AdminHotelsQueryDto) {
    return this.hotels.listForAdmin(query);
  }

  /** Only an admin adds a hotel, and only to an approved vendor's account. */
  @Post()
  @Throttle(RATE_LIMIT_WRITE)
  create(@Body() dto: CreateHotelDto) {
    return this.hotels.create(dto);
  }

  @Get(':id')
  get(@Param('id', ParseUUIDPipe) id: string) {
    return this.hotels.getForAdmin(id);
  }

  @Patch(':id')
  @Throttle(RATE_LIMIT_WRITE)
  update(@Param('id', ParseUUIDPipe) id: string, @Body() dto: AdminUpdateHotelDetailsDto) {
    return this.hotels.updateForAdmin(id, dto, dto.starRating);
  }

  // Commission changes every future payout of this hotel: the strict limit,
  // as for a vendor's commission.
  @Patch(':id/commission')
  @Throttle(RATE_LIMIT_STRICT)
  setCommission(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateHotelCommissionDto) {
    return this.hotels.setCommission(id, dto.commissionPct);
  }

  @Patch(':id/status')
  @Throttle(RATE_LIMIT_WRITE)
  setStatus(@Param('id', ParseUUIDPipe) id: string, @Body() dto: AdminHotelStatusDto) {
    return this.hotels.setStatus(id, dto);
  }

  // ─── Room types ────────────────────────────────────────────────────────────
  @Post(':id/room-types')
  @Throttle(RATE_LIMIT_WRITE)
  createRoomType(
    @CurrentUser() user: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CreateRoomTypeDto,
  ) {
    return this.roomTypes.create(asAdmin(user), id, dto);
  }

  // Declared before the ':roomTypeId' routes so "order" is never read as an id.
  // One request per step, so no write limit here: the class limit applies.
  @Put(':id/room-types/order')
  reorderRoomTypes(
    @CurrentUser() user: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: RoomTypeOrderDto,
  ) {
    return this.roomTypes.reorder(asAdmin(user), id, dto.ids);
  }

  @Patch(':id/room-types/:roomTypeId')
  @Throttle(RATE_LIMIT_WRITE)
  updateRoomType(
    @CurrentUser() user: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('roomTypeId', ParseUUIDPipe) roomTypeId: string,
    @Body() dto: UpdateRoomTypeDto,
  ) {
    return this.roomTypes.update(asAdmin(user), id, roomTypeId, dto);
  }

  @Delete(':id/room-types/:roomTypeId')
  @Throttle(RATE_LIMIT_WRITE)
  removeRoomType(
    @CurrentUser() user: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('roomTypeId', ParseUUIDPipe) roomTypeId: string,
  ) {
    return this.roomTypes.remove(asAdmin(user), id, roomTypeId);
  }

  // One request per room type, so no write limit here: the class limit applies.
  @Patch(':id/room-types/:roomTypeId/status')
  setRoomTypeStatus(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('roomTypeId', ParseUUIDPipe) roomTypeId: string,
    @Body() dto: AdminStatusDto,
  ) {
    return this.roomTypes.setStatusAsAdmin(id, roomTypeId, dto);
  }

  // ─── Prices on chosen dates ────────────────────────────────────────────────
  @Get(':id/room-types/:roomTypeId/date-prices')
  getDatePrices(
    @CurrentUser() user: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('roomTypeId', ParseUUIDPipe) roomTypeId: string,
    @Query() query: DatePricesQueryDto,
  ) {
    return this.calendar.getDatePrices(asAdmin(user), id, roomTypeId, query);
  }

  @Put(':id/room-types/:roomTypeId/date-prices')
  @Throttle(RATE_LIMIT_WRITE)
  setDatePrices(
    @CurrentUser() user: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('roomTypeId', ParseUUIDPipe) roomTypeId: string,
    @Body() dto: SetDatePricesDto,
  ) {
    return this.calendar.setDatePrices(asAdmin(user), id, roomTypeId, dto);
  }

  // ─── Closed nights ─────────────────────────────────────────────────────────
  @Get(':id/room-types/:roomTypeId/blocks')
  getBlocks(
    @CurrentUser() user: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('roomTypeId', ParseUUIDPipe) roomTypeId: string,
    @Query() query: RoomBlocksQueryDto,
  ) {
    return this.calendar.getBlocks(asAdmin(user), id, roomTypeId, query);
  }

  @Post(':id/room-types/:roomTypeId/blocks')
  @Throttle(RATE_LIMIT_WRITE)
  createBlock(
    @CurrentUser() user: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('roomTypeId', ParseUUIDPipe) roomTypeId: string,
    @Body() dto: CreateRoomBlockDto,
  ) {
    return this.calendar.createBlock(asAdmin(user), id, roomTypeId, dto);
  }

  // One request per closed period, so no write limit here: the class limit applies.
  @Delete(':id/room-types/:roomTypeId/blocks/:blockId')
  deleteBlock(
    @CurrentUser() user: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('roomTypeId', ParseUUIDPipe) roomTypeId: string,
    @Param('blockId', ParseUUIDPipe) blockId: string,
  ) {
    return this.calendar.deleteBlock(asAdmin(user), id, roomTypeId, blockId);
  }
}
