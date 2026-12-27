import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module';
import { AdminAreasController } from './admin-areas.controller';
import { AdminHotelsController } from './admin-hotels.controller';
import { HotelAccessService } from './hotel-access.service';
import { HotelAreasService } from './hotel-areas.service';
import { HotelCalendarService } from './hotel-calendar.service';
import { HotelNotifier } from './hotel-notifier.service';
import { HotelRoomTypesService } from './hotel-room-types.service';
import { HotelsService } from './hotels.service';
import { VendorHotelAreasController } from './vendor-hotel-areas.controller';
import { VendorHotelsController } from './vendor-hotels.controller';

/**
 * Hotels ("Stays"), setup side: the hotel, its room types and rates, prices
 * on chosen dates, closed nights and the areas of a city. Nothing here is
 * customer-facing yet.
 *
 * One file per controller with one route prefix each: the API contract check
 * (scripts/check-api-contract.mjs) reads a single @Controller() per file.
 */
@Module({
  imports: [PrismaModule],
  controllers: [
    AdminHotelsController,
    AdminAreasController,
    VendorHotelsController,
    VendorHotelAreasController,
  ],
  providers: [
    HotelAccessService,
    HotelNotifier,
    HotelsService,
    HotelRoomTypesService,
    HotelCalendarService,
    HotelAreasService,
  ],
})
export class HotelsModule {}
