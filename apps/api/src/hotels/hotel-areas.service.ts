import { Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { AreasQueryDto, CreateAreaDto, UpdateAreaDto } from './dto/area.dto';
import { HotelAccessService } from './hotel-access.service';
import { HOTEL_LIMITS } from './hotel-constants';
import { hotelConflict } from './hotel-errors';
import { AREA_SELECT, HotelAreaView, toArea } from './hotel-mappers';
import { defined } from './hotel-rules';

const ORDER: Prisma.AreaOrderByWithRelationInput[] = [{ sortOrder: 'asc' }, { nameEn: 'asc' }];

/** Hotels that still exist. A deleted hotel keeps its area id but does not "use" the area. */
const LIVE_HOTELS = { activity: { deletedAt: null } } satisfies Prisma.HotelDetailsWhereInput;

const areaExists = () => hotelConflict('AREA_EXISTS', 'This city already has an area with this name.');

const isUniqueViolation = (error: unknown) =>
  error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002';

/**
 * Areas inside a city (The Pearl, West Bay ...). Admins manage them; hotels
 * pick one. Activities do not use areas.
 */
@Injectable()
export class HotelAreasService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: HotelAccessService,
  ) {}

  /** With the number of hotels in each area, so an admin sees which can be deleted. */
  async listForAdmin(query: AreasQueryDto): Promise<HotelAreaView[]> {
    const rows = await this.prisma.client.area.findMany({
      where: query.cityId ? { cityId: query.cityId } : {},
      orderBy: ORDER,
      select: { ...AREA_SELECT, _count: { select: { hotels: { where: LIVE_HOTELS } } } },
    });
    return rows.map((row) => toArea(row, row._count.hotels));
  }

  /** The areas a vendor can pick from: one city's, or every city of their country. */
  async listForVendor(userId: string, query: AreasQueryDto): Promise<HotelAreaView[]> {
    const vendor = await this.access.resolveVendor(userId);
    const rows = await this.prisma.client.area.findMany({
      where: query.cityId ? { cityId: query.cityId } : { city: { countryId: vendor.countryId } },
      orderBy: ORDER,
      select: AREA_SELECT,
    });
    return rows.map((row) => toArea(row));
  }

  async create(dto: CreateAreaDto): Promise<HotelAreaView> {
    const db = this.prisma.client;
    const city = await db.city.findUnique({ where: { id: dto.cityId }, select: { id: true } });
    if (!city) throw new NotFoundException('City not found');
    await this.assertNameFree(dto.cityId, dto.nameEn);
    if ((await db.area.count({ where: { cityId: dto.cityId } })) >= HOTEL_LIMITS.maxAreasPerCity) {
      throw hotelConflict('TOO_MANY_AREAS', `A city can have up to ${HOTEL_LIMITS.maxAreasPerCity} areas.`, {
        max: HOTEL_LIMITS.maxAreasPerCity,
      });
    }

    try {
      const row = await db.area.create({
        data: { cityId: dto.cityId, nameEn: dto.nameEn, nameAr: dto.nameAr, sortOrder: dto.sortOrder ?? 0 },
        select: AREA_SELECT,
      });
      return toArea(row, 0);
    } catch (error) {
      // Two admins adding the same name at once: the unique index decides.
      if (isUniqueViolation(error)) throw areaExists();
      throw error;
    }
  }

  async update(areaId: string, dto: UpdateAreaDto): Promise<HotelAreaView> {
    const db = this.prisma.client;
    const area = await db.area.findUnique({ where: { id: areaId }, select: AREA_SELECT });
    if (!area) throw new NotFoundException('Area not found');
    if (dto.nameEn !== undefined && dto.nameEn.toLowerCase() !== area.nameEn.toLowerCase()) {
      await this.assertNameFree(area.cityId, dto.nameEn, areaId);
    }

    try {
      const row = await db.area.update({
        where: { id: areaId },
        data: defined({ nameEn: dto.nameEn, nameAr: dto.nameAr, sortOrder: dto.sortOrder }),
        select: { ...AREA_SELECT, _count: { select: { hotels: { where: LIVE_HOTELS } } } },
      });
      return toArea(row, row._count.hotels);
    } catch (error) {
      if (isUniqueViolation(error)) throw areaExists();
      throw error;
    }
  }

  async remove(areaId: string): Promise<{ success: true }> {
    const db = this.prisma.client;
    const area = await db.area.findUnique({ where: { id: areaId }, select: { id: true } });
    if (!area) throw new NotFoundException('Area not found');

    const hotels = await db.hotelDetails.count({ where: { areaId, ...LIVE_HOTELS } });
    if (hotels > 0) {
      throw hotelConflict('AREA_IN_USE', 'A hotel uses this area. Move the hotel to another area first.', {
        hotels,
      });
    }
    await db.$transaction([
      // Deleted hotels still point at the area and the database would refuse
      // the delete. Only their link is cleared: a hotel that took the area a
      // moment ago keeps it, and the delete below then fails as it should.
      db.hotelDetails.updateMany({
        where: { areaId, activity: { deletedAt: { not: null } } },
        data: { areaId: null },
      }),
      db.area.delete({ where: { id: areaId } }),
    ]);
    return { success: true };
  }

  /** One name per city, whatever the capitals. */
  private async assertNameFree(cityId: string, nameEn: string, exceptId?: string): Promise<void> {
    const taken = await this.prisma.client.area.findFirst({
      where: {
        cityId,
        nameEn: { equals: nameEn, mode: 'insensitive' },
        ...(exceptId ? { NOT: { id: exceptId } } : {}),
      },
      select: { id: true },
    });
    if (taken) throw areaExists();
  }
}
