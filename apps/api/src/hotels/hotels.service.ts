import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { randomUUID } from 'crypto';
import { PrismaService } from '../prisma/prisma.service';
import { AdminHotelsQueryDto, AdminStatusDto, CreateHotelDto } from './dto/admin-hotel.dto';
import { UpdateHotelDetailsDto } from './dto/hotel-details.dto';
import { HotelAccessService, HotelScope, syncHotelRow } from './hotel-access.service';
import {
  HOTEL_DEFAULT_CHECK_IN,
  HOTEL_DEFAULT_CHECK_OUT,
  HOTEL_ROW_FIXED,
  HOTELS_CATEGORY,
  HOTELS_CATEGORY_ID,
} from './hotel-constants';
import { hotelBadRequest } from './hotel-errors';
import {
  ADMIN_SUMMARY_SELECT,
  HotelDetailView,
  HotelSummaryView,
  toAdminHotelSummary,
  toVendorHotelSummary,
  VENDOR_SUMMARY_SELECT,
} from './hotel-mappers';
import { HotelNotifier } from './hotel-notifier.service';
import {
  assertHotelPhotoCount,
  changedFields,
  defined,
  goLiveCheck,
  HOTEL_REVIEW_FIELDS,
  hotelEditOutcome,
  hotelSlugBase,
  isReservedSlug,
  missingHotelFields,
  notReady,
  slugCandidate,
  sortAmenities,
} from './hotel-rules';

const ADMIN: HotelScope = { role: 'ADMIN' };

/** Where a new hotel's map pin starts when its city has no coordinates: central Doha. */
const DEFAULT_LAT = 25.2854;
const DEFAULT_LNG = 51.531;

/**
 * The hotel itself: lists, creation by an admin, its details, its commission
 * and its status. Room types are in HotelRoomTypesService, prices on dates and
 * closed nights in HotelCalendarService.
 */
@Injectable()
export class HotelsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: HotelAccessService,
    private readonly notifier: HotelNotifier,
  ) {}

  // ─── Lists and reads ───────────────────────────────────────────────────────

  async listForAdmin(query: AdminHotelsQueryDto) {
    const { page = 1, limit = 20, search, status, vendorId } = query;
    const where: Prisma.ActivityWhereInput = { listingType: 'HOTEL', deletedAt: null };
    if (status) where.status = status;
    if (vendorId) where.vendorId = vendorId;
    if (search) {
      where.OR = [
        { titleEn: { contains: search, mode: 'insensitive' } },
        { titleAr: { contains: search, mode: 'insensitive' } },
        { vendor: { businessNameEn: { contains: search, mode: 'insensitive' } } },
        { vendor: { businessNameAr: { contains: search, mode: 'insensitive' } } },
      ];
    }

    const db = this.prisma.client;
    const [rows, total] = await Promise.all([
      db.activity.findMany({
        where,
        select: ADMIN_SUMMARY_SELECT,
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * limit,
        take: limit,
      }),
      db.activity.count({ where }),
    ]);
    return { data: rows.map(toAdminHotelSummary), total, page, limit, totalPages: Math.ceil(total / limit) };
  }

  /** All hotels of the logged-in vendor, newest first. */
  async listForVendor(userId: string): Promise<HotelSummaryView[]> {
    const vendor = await this.access.resolveVendor(userId);
    const rows = await this.prisma.client.activity.findMany({
      where: { vendorId: vendor.id, listingType: 'HOTEL', deletedAt: null },
      select: VENDOR_SUMMARY_SELECT,
      orderBy: { createdAt: 'desc' },
    });
    return rows.map(toVendorHotelSummary);
  }

  getForAdmin(hotelId: string): Promise<HotelDetailView> {
    return this.access.readDetail(ADMIN, hotelId);
  }

  async getForVendor(userId: string, hotelId: string): Promise<HotelDetailView> {
    const scope = await this.access.scopeOf({ role: 'VENDOR', userId });
    return this.access.readDetail(scope, hotelId);
  }

  // ─── Create (admin only) ───────────────────────────────────────────────────

  /**
   * Vendors cannot add hotels. An admin adds one to a signed vendor's account;
   * the vendor (or the admin) then fills in the rest.
   */
  async create(dto: CreateHotelDto): Promise<HotelDetailView> {
    const db = this.prisma.client;
    const vendor = await db.vendor.findUnique({
      where: { id: dto.vendorId },
      select: { id: true, userId: true, slug: true, countryId: true, status: true, deletedAt: true },
    });
    if (!vendor || vendor.deletedAt || vendor.status !== 'ACTIVE') {
      throw hotelBadRequest('VENDOR_NOT_ACTIVE', 'Choose an approved vendor for this hotel.');
    }
    const city = await this.access.assertCityInCountry(dto.cityId, vendor.countryId);
    if (dto.areaId) await this.access.assertAreaInCity(dto.areaId, dto.cityId);

    const hotel = await db.$transaction(async (tx) => {
      // The one category all hotels share. It is made with the first hotel.
      await tx.category.upsert({
        where: { id: HOTELS_CATEGORY_ID },
        update: {},
        create: { id: HOTELS_CATEGORY_ID, ...HOTELS_CATEGORY },
      });
      const slug = await this.freeSlug(tx, dto.titleEn);
      return tx.activity.create({
        data: {
          ...HOTEL_ROW_FIXED,
          vendorId: vendor.id,
          countryId: vendor.countryId,
          categoryId: HOTELS_CATEGORY_ID,
          subCategoryId: null,
          cityId: dto.cityId,
          titleEn: dto.titleEn,
          titleAr: dto.titleAr,
          slug,
          // Filled in later. The hotel cannot go live while they are empty.
          descriptionEn: '',
          descriptionAr: '',
          locationAddress: '',
          locationLat: city.lat ?? DEFAULT_LAT,
          locationLng: city.lng ?? DEFAULT_LNG,
          coverImage: null,
          gallery: [],
          checkInTime: HOTEL_DEFAULT_CHECK_IN,
          checkOutTime: HOTEL_DEFAULT_CHECK_OUT,
          status: 'PENDING',
          // No room types yet: the values syncHotelRow() gives an empty hotel.
          pricePerPerson: 0,
          capacity: 1,
          hotelDetails: {
            create: {
              starRating: dto.starRating ?? null,
              commissionPct: dto.commissionPct ?? null,
              areaId: dto.areaId ?? null,
            },
          },
        },
        select: { id: true },
      });
    });

    await this.notifier.hotelAdded({ id: hotel.id, titleEn: dto.titleEn, vendor });
    return this.access.readDetail(ADMIN, hotel.id);
  }

  /**
   * A slug nobody uses yet, made from the English name the way the web makes
   * an activity's slug. The unique index on activities.slug still has the
   * last word if two hotels are added at the same moment.
   */
  private async freeSlug(tx: Prisma.TransactionClient, titleEn: string): Promise<string> {
    const base = hotelSlugBase(titleEn);
    for (let attempt = 1; attempt <= 50; attempt++) {
      const slug = slugCandidate(base, attempt);
      if (isReservedSlug(slug)) continue;
      const taken = await tx.activity.findUnique({ where: { slug }, select: { id: true } });
      if (!taken) return slug;
    }
    // Fifty hotels with the same name: stop counting and add a random ending.
    return `${base}-${randomUUID().slice(0, 8)}`;
  }

  // ─── Details ───────────────────────────────────────────────────────────────

  /** PATCH /admin/hotels/:id. Only this path may set the star class. */
  updateForAdmin(
    hotelId: string,
    dto: UpdateHotelDetailsDto,
    starRating: number | null | undefined,
  ): Promise<HotelDetailView> {
    return this.updateDetails(ADMIN, hotelId, dto, starRating);
  }

  /** PATCH /vendor/hotels/:id. */
  async updateForVendor(userId: string, hotelId: string, dto: UpdateHotelDetailsDto): Promise<HotelDetailView> {
    const scope = await this.access.scopeOf({ role: 'VENDOR', userId });
    return this.updateDetails(scope, hotelId, dto, undefined);
  }

  private async updateDetails(
    scope: HotelScope,
    hotelId: string,
    dto: UpdateHotelDetailsDto,
    starRating: number | null | undefined,
  ): Promise<HotelDetailView> {
    const hotel = await this.access.loadHotel(scope, hotelId);
    const policy = hotel.hotelDetails;

    // The city must be in the vendor's country, the area in the city.
    const cityChanged = dto.cityId !== undefined && dto.cityId !== hotel.cityId;
    if (dto.cityId !== undefined && cityChanged) {
      await this.access.assertCityInCountry(dto.cityId, hotel.countryId);
    }
    // A new city leaves the old area behind unless the request names a new one.
    const areaId = dto.areaId !== undefined ? dto.areaId : cityChanged ? null : undefined;
    if (areaId) await this.access.assertAreaInCity(areaId, dto.cityId ?? hotel.cityId);

    if (dto.gallery !== undefined) assertHotelPhotoCount(dto.gallery);

    const row = defined({
      titleEn: dto.titleEn,
      titleAr: dto.titleAr,
      descriptionEn: dto.descriptionEn,
      descriptionAr: dto.descriptionAr,
      cityId: dto.cityId,
      locationAddress: dto.locationAddress,
      locationLat: dto.locationLat,
      locationLng: dto.locationLng,
      coverImage: dto.coverImage,
      gallery: dto.gallery,
      checkInTime: dto.checkInTime,
      checkOutTime: dto.checkOutTime,
    });
    const details = defined({
      amenities: dto.amenities ? sortAmenities(dto.amenities) : undefined,
      kidsFreeUnderAge: dto.kidsFreeUnderAge,
      freeKidsDontCount: dto.freeKidsDontCount,
      extraBedPrice: dto.extraBedPrice,
      breakfastPrice: dto.breakfastPrice,
      freeCancelHours: dto.freeCancelHours,
      areaId,
      starRating,
    });

    // A live hotel must keep everything it needed to go live.
    if (hotel.status === 'ACTIVE') {
      const missing = missingHotelFields({
        starRating: starRating !== undefined ? starRating : policy?.starRating,
        descriptionEn: dto.descriptionEn ?? hotel.descriptionEn,
        descriptionAr: dto.descriptionAr ?? hotel.descriptionAr,
        locationAddress: dto.locationAddress ?? hotel.locationAddress,
        coverImage: dto.coverImage !== undefined ? dto.coverImage : hotel.coverImage,
      });
      if (missing.length > 0) throw notReady(missing);
    }

    // Only a vendor's edit is reported: admins never notify admins.
    const before = {
      ...hotel,
      areaId: policy?.areaId ?? null,
      amenities: sortAmenities(policy?.amenities ?? []),
    };
    const changed =
      scope.role === 'VENDOR' ? changedFields(before, { ...row, ...details }, HOTEL_REVIEW_FIELDS) : [];
    const outcome = hotelEditOutcome(hotel.status, changed.length);

    const touchesDetails = Object.keys(details).length > 0;
    if (touchesDetails || Object.keys(row).length > 0) {
      await this.prisma.client.$transaction(async (tx) => {
        if (touchesDetails) {
          await tx.hotelDetails.upsert({
            where: { activityId: hotelId },
            update: details,
            create: { activityId: hotelId, ...details },
          });
        }
        // Written every time, so updatedAt also moves when only the settings changed.
        await tx.activity.update({
          where: { id: hotelId },
          data: { ...row, ...(outcome.backToPending ? { status: 'PENDING' as const } : {}), updatedAt: new Date() },
        });
        // The kids policy decides how many guests a room holds.
        if (dto.freeKidsDontCount !== undefined || dto.kidsFreeUnderAge !== undefined) {
          await syncHotelRow(tx, hotelId);
        }
      });
    }

    if (outcome.notifyAdmins) await this.notifier.hotelEdited(hotel, changed, outcome.backToPending);
    return this.access.readDetail(scope, hotelId);
  }

  // ─── Commission and status (admin only) ────────────────────────────────────

  /** null = use the vendor's usual commission. */
  async setCommission(hotelId: string, commissionPct: number | null): Promise<HotelDetailView> {
    await this.access.loadHotel(ADMIN, hotelId);
    await this.prisma.client.hotelDetails.upsert({
      where: { activityId: hotelId },
      update: { commissionPct },
      create: { activityId: hotelId, commissionPct },
    });
    return this.access.readDetail(ADMIN, hotelId);
  }

  async setStatus(hotelId: string, dto: AdminStatusDto): Promise<HotelDetailView> {
    const hotel = await this.access.loadHotel(ADMIN, hotelId);
    const reason = dto.reason?.trim();
    if (dto.status === 'BLOCKED' && !reason) {
      throw hotelBadRequest('REASON_REQUIRED', 'Write the reason. The vendor will read it.');
    }
    if (dto.status === 'ACTIVE') {
      const check = goLiveCheck({
        starRating: hotel.hotelDetails?.starRating,
        descriptionEn: hotel.descriptionEn,
        descriptionAr: hotel.descriptionAr,
        locationAddress: hotel.locationAddress,
        coverImage: hotel.coverImage,
        roomTypes: hotel.hotelRoomTypes,
      });
      if (!check.canGoLive) throw notReady(check.missing);
    }

    const changed = hotel.status !== dto.status;
    if (changed) {
      // PR 2: switching a hotel off must also settle its future bookings.
      // Hotels have no bookings yet.
      await this.prisma.client.activity.update({ where: { id: hotelId }, data: { status: dto.status } });
    }

    // The vendor hears about an approval once, and about every refusal: the
    // reason is not stored, so the notification is where they read it.
    if (dto.status === 'BLOCKED' || (dto.status === 'ACTIVE' && changed)) {
      await this.notifier.hotelDecided(hotel, dto.status, reason);
    }
    return this.access.readDetail(ADMIN, hotelId);
  }
}
