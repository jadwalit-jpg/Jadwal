import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { SkipThrottle, Throttle } from '@nestjs/throttler';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { Roles } from '../auth/decorators/roles.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { RequestUser } from '../auth/interfaces/request-user.interface';
import { RATE_LIMIT_VENDOR } from '../common/throttle-config';
import { AreasQueryDto } from './dto/area.dto';
import { HotelAreasService } from './hotel-areas.service';

/** The areas a vendor can put a hotel in. Read only, so nothing to audit. */
@Controller('vendor/hotel-areas')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('VENDOR')
@SkipThrottle({ long: true, availability: true })
@Throttle(RATE_LIMIT_VENDOR)
export class VendorHotelAreasController {
  constructor(private readonly areas: HotelAreasService) {}

  @Get()
  list(@CurrentUser() user: RequestUser, @Query() query: AreasQueryDto) {
    return this.areas.listForVendor(user.id, query);
  }
}
