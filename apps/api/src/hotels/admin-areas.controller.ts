import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { SkipThrottle, Throttle } from '@nestjs/throttler';
import { AdminAuditInterceptor } from '../admin/interceptors/audit.interceptor';
import { Roles } from '../auth/decorators/roles.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { RATE_LIMIT_ADMIN, RATE_LIMIT_WRITE } from '../common/throttle-config';
import { AreasQueryDto, CreateAreaDto, UpdateAreaDto } from './dto/area.dto';
import { HotelAreasService } from './hotel-areas.service';

/** Areas inside a city, managed by admins and picked by hotels. */
@Controller('admin/areas')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('ADMIN')
@UseInterceptors(AdminAuditInterceptor)
@SkipThrottle({ long: true, availability: true })
@Throttle(RATE_LIMIT_ADMIN)
export class AdminAreasController {
  constructor(private readonly areas: HotelAreasService) {}

  @Get()
  list(@Query() query: AreasQueryDto) {
    return this.areas.listForAdmin(query);
  }

  @Post()
  @Throttle(RATE_LIMIT_WRITE)
  create(@Body() dto: CreateAreaDto) {
    return this.areas.create(dto);
  }

  @Patch(':id')
  @Throttle(RATE_LIMIT_WRITE)
  update(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateAreaDto) {
    return this.areas.update(id, dto);
  }

  @Delete(':id')
  @Throttle(RATE_LIMIT_WRITE)
  remove(@Param('id', ParseUUIDPipe) id: string) {
    return this.areas.remove(id);
  }
}
