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
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { Roles } from '../auth/decorators/roles.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { RequestUser } from '../auth/interfaces/request-user.interface';
import { RATE_LIMIT_VENDOR, RATE_LIMIT_WRITE } from '../common/throttle-config';
import { VendorAuditInterceptor } from '../vendor/interceptors/vendor-audit.interceptor';
import { CreateRoomBlockDto, DatePricesQueryDto, RoomBlocksQueryDto, SetDatePricesDto } from './dto/calendar.dto';
import { UpdateHotelDetailsDto } from './dto/hotel-details.dto';
import {
  CreateRoomTypeDto,
  RoomTypeOrderDto,
  UpdateRoomTypeDto,
  VendorRoomTypeStatusDto,
} from './dto/room-type.dto';
import { HotelCaller } from './hotel-access.service';
import { HotelCalendarService } from './hotel-calendar.service';
import { HotelRoomTypesService } from './hotel-room-types.service';
import { HotelsService } from './hotels.service';

const asVendor = (user: RequestUser): HotelCaller => ({ role: 'VENDOR', userId: user.id });

/**
 * A vendor's own hotels. There is no create and no hotel status route: an
 * admin adds the hotel and decides when it is live. Every route checks in the
 * service that the hotel belongs to the logged-in vendor; another vendor's
 * hotel reads as 404.
 *
 * A form save uses the write limit. The three routes a vendor taps many
 * times in a row (moving a room type one place, pausing room types,
 * removing closed periods) stay on the vendor limit: the write limit of 10 a
 * minute would stop a normal session.
 */
@Controller('vendor/hotels')
@UseGuards(JwtAuthGuard, RolesGuard)
@UseInterceptors(VendorAuditInterceptor)
@Roles('VENDOR')
// Skip the two global tiers meant for public pages, as VendorController does,
// so the vendor limit below is the one that applies.
@SkipThrottle({ long: true, availability: true })
@Throttle(RATE_LIMIT_VENDOR)
export class VendorHotelsController {
  constructor(
    private readonly hotels: HotelsService,
    private readonly roomTypes: HotelRoomTypesService,
    private readonly calendar: HotelCalendarService,
  ) {}

  // ─── Hotel ─────────────────────────────────────────────────────────────────
  @Get()
  list(@CurrentUser() user: RequestUser) {
    return this.hotels.listForVendor(user.id);
  }

  @Get(':id')
  get(@CurrentUser() user: RequestUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.hotels.getForVendor(user.id, id);
  }

  // UpdateHotelDetailsDto has no starRating and no commissionPct: sending
  // either is answered with 400 before the service runs.
  @Patch(':id')
  @Throttle(RATE_LIMIT_WRITE)
  update(
    @CurrentUser() user: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateHotelDetailsDto,
  ) {
    return this.hotels.updateForVendor(user.id, id, dto);
  }

  // ─── Room types ────────────────────────────────────────────────────────────
  @Post(':id/room-types')
  @Throttle(RATE_LIMIT_WRITE)
  createRoomType(
    @CurrentUser() user: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CreateRoomTypeDto,
  ) {
    return this.roomTypes.create(asVendor(user), id, dto);
  }

  // Declared before the ':roomTypeId' routes so "order" is never read as an id.
  // One request per step, so no write limit here: the class limit applies.
  @Put(':id/room-types/order')
  reorderRoomTypes(
    @CurrentUser() user: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: RoomTypeOrderDto,
  ) {
    return this.roomTypes.reorder(asVendor(user), id, dto.ids);
  }

  @Patch(':id/room-types/:roomTypeId')
  @Throttle(RATE_LIMIT_WRITE)
  updateRoomType(
    @CurrentUser() user: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('roomTypeId', ParseUUIDPipe) roomTypeId: string,
    @Body() dto: UpdateRoomTypeDto,
  ) {
    return this.roomTypes.update(asVendor(user), id, roomTypeId, dto);
  }

  @Delete(':id/room-types/:roomTypeId')
  @Throttle(RATE_LIMIT_WRITE)
  removeRoomType(
    @CurrentUser() user: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('roomTypeId', ParseUUIDPipe) roomTypeId: string,
  ) {
    return this.roomTypes.remove(asVendor(user), id, roomTypeId);
  }

  /** Pause or resume a room type an admin approved before. No write limit: the class limit applies. */
  @Patch(':id/room-types/:roomTypeId/status')
  setRoomTypeStatus(
    @CurrentUser() user: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('roomTypeId', ParseUUIDPipe) roomTypeId: string,
    @Body() dto: VendorRoomTypeStatusDto,
  ) {
    return this.roomTypes.setStatusAsVendor(user.id, id, roomTypeId, dto.status);
  }

  // ─── Prices on chosen dates ────────────────────────────────────────────────
  @Get(':id/room-types/:roomTypeId/date-prices')
  getDatePrices(
    @CurrentUser() user: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('roomTypeId', ParseUUIDPipe) roomTypeId: string,
    @Query() query: DatePricesQueryDto,
  ) {
    return this.calendar.getDatePrices(asVendor(user), id, roomTypeId, query);
  }

  @Put(':id/room-types/:roomTypeId/date-prices')
  @Throttle(RATE_LIMIT_WRITE)
  setDatePrices(
    @CurrentUser() user: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('roomTypeId', ParseUUIDPipe) roomTypeId: string,
    @Body() dto: SetDatePricesDto,
  ) {
    return this.calendar.setDatePrices(asVendor(user), id, roomTypeId, dto);
  }

  // ─── Closed nights ─────────────────────────────────────────────────────────
  @Get(':id/room-types/:roomTypeId/blocks')
  getBlocks(
    @CurrentUser() user: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('roomTypeId', ParseUUIDPipe) roomTypeId: string,
    @Query() query: RoomBlocksQueryDto,
  ) {
    return this.calendar.getBlocks(asVendor(user), id, roomTypeId, query);
  }

  @Post(':id/room-types/:roomTypeId/blocks')
  @Throttle(RATE_LIMIT_WRITE)
  createBlock(
    @CurrentUser() user: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('roomTypeId', ParseUUIDPipe) roomTypeId: string,
    @Body() dto: CreateRoomBlockDto,
  ) {
    return this.calendar.createBlock(asVendor(user), id, roomTypeId, dto);
  }

  // One request per closed period, so no write limit here: the class limit applies.
  @Delete(':id/room-types/:roomTypeId/blocks/:blockId')
  deleteBlock(
    @CurrentUser() user: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('roomTypeId', ParseUUIDPipe) roomTypeId: string,
    @Param('blockId', ParseUUIDPipe) blockId: string,
  ) {
    return this.calendar.deleteBlock(asVendor(user), id, roomTypeId, blockId);
  }
}
