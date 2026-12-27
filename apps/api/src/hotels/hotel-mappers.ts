import { Prisma } from '@prisma/client';
import { HOTEL_DEFAULT_CHECK_IN, HOTEL_DEFAULT_CHECK_OUT } from './hotel-constants';
import { dateToYmd } from './hotel-dates';
import { goLiveCheck, HotelMissing } from './hotel-rules';

/**
 * What the database is asked for, and the shapes the endpoints answer with
 * (the same shapes as apps/web/src/lib/hotel-types.ts).
 *
 * The vendor selects never read commissionPct and the vendor mappers build
 * their answer field by field, so a hotel's commission cannot reach a vendor
 * by accident. Never spread a hotel_details row into a response.
 */

// ─── Selects ─────────────────────────────────────────────────────────────────

const PLACE_SELECT = { id: true, nameEn: true, nameAr: true } as const;

/** The hotel's city, with the currency of its country: every price of the hotel is in it. */
const CITY_SELECT = {
  ...PLACE_SELECT,
  countryId: true,
  country: { select: { currencyCode: true } },
} satisfies Prisma.CitySelect;

const VENDOR_REF_SELECT = {
  id: true,
  businessNameEn: true,
  businessNameAr: true,
  slug: true,
} satisfies Prisma.VendorSelect;

export const ROOM_TYPE_SELECT = {
  id: true,
  nameEn: true,
  nameAr: true,
  descriptionEn: true,
  descriptionAr: true,
  photos: true,
  bedType: true,
  sizeSqm: true,
  baseAdults: true,
  maxAdults: true,
  maxKids: true,
  maxExtraBeds: true,
  totalRooms: true,
  minNights: true,
  sortOrder: true,
  status: true,
  statusReason: true,
  approvedAt: true,
  rates: { select: { kind: true, pricePerNight: true, isActive: true } },
} satisfies Prisma.HotelRoomTypeSelect;

/** Room types as every list shows them: removed ones left out, in the hotel's order. */
const ROOM_TYPES_OF_HOTEL = {
  where: { deletedAt: null },
  orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
  select: ROOM_TYPE_SELECT,
} satisfies Prisma.Activity$hotelRoomTypesArgs;

/** Hotel-wide settings a vendor may see. No commissionPct. */
const POLICY_SELECT = {
  starRating: true,
  amenities: true,
  kidsFreeUnderAge: true,
  freeKidsDontCount: true,
  extraBedPrice: true,
  breakfastPrice: true,
  freeCancelHours: true,
  areaId: true,
  area: { select: PLACE_SELECT },
} satisfies Prisma.HotelDetailsSelect;

const HOTEL_ROW_SELECT = {
  id: true,
  slug: true,
  status: true,
  titleEn: true,
  titleAr: true,
  descriptionEn: true,
  descriptionAr: true,
  cityId: true,
  city: { select: CITY_SELECT },
  locationAddress: true,
  locationLat: true,
  locationLng: true,
  coverImage: true,
  gallery: true,
  checkInTime: true,
  checkOutTime: true,
  createdAt: true,
  updatedAt: true,
} satisfies Prisma.ActivitySelect;

export const VENDOR_HOTEL_SELECT = {
  ...HOTEL_ROW_SELECT,
  hotelDetails: { select: POLICY_SELECT },
  hotelRoomTypes: ROOM_TYPES_OF_HOTEL,
} satisfies Prisma.ActivitySelect;

export const ADMIN_HOTEL_SELECT = {
  ...HOTEL_ROW_SELECT,
  hotelDetails: { select: { ...POLICY_SELECT, commissionPct: true } },
  hotelRoomTypes: ROOM_TYPES_OF_HOTEL,
  vendor: { select: VENDOR_REF_SELECT },
} satisfies Prisma.ActivitySelect;

/**
 * The hotel as the write paths need it: the vendor's view plus who owns it.
 * Also without commissionPct, because vendors use the same write paths.
 */
export const HOTEL_WORK_SELECT = {
  ...VENDOR_HOTEL_SELECT,
  vendorId: true,
  countryId: true,
  vendor: { select: { id: true, userId: true, slug: true, businessNameEn: true } },
} satisfies Prisma.ActivitySelect;

const SUMMARY_ROW_SELECT = {
  id: true,
  slug: true,
  status: true,
  titleEn: true,
  titleAr: true,
  coverImage: true,
  city: { select: CITY_SELECT },
  pricePerPerson: true,
  createdAt: true,
  hotelRoomTypes: { where: { deletedAt: null }, select: { status: true } },
} satisfies Prisma.ActivitySelect;

export const VENDOR_SUMMARY_SELECT = {
  ...SUMMARY_ROW_SELECT,
  hotelDetails: { select: { starRating: true, area: { select: PLACE_SELECT } } },
} satisfies Prisma.ActivitySelect;

export const ADMIN_SUMMARY_SELECT = {
  ...SUMMARY_ROW_SELECT,
  hotelDetails: { select: { starRating: true, commissionPct: true, area: { select: PLACE_SELECT } } },
  vendor: { select: VENDOR_REF_SELECT },
} satisfies Prisma.ActivitySelect;

export const DATE_PRICE_SELECT = {
  id: true,
  date: true,
  refundablePrice: true,
  nonRefundablePrice: true,
  minNights: true,
} satisfies Prisma.HotelRoomDatePriceSelect;

export const ROOM_BLOCK_SELECT = {
  id: true,
  startDate: true,
  endDate: true,
  rooms: true,
  note: true,
  createdAt: true,
} satisfies Prisma.HotelRoomBlockSelect;

export const AREA_SELECT = {
  id: true,
  cityId: true,
  nameEn: true,
  nameAr: true,
  sortOrder: true,
} satisfies Prisma.AreaSelect;

export type RoomTypeRow = Prisma.HotelRoomTypeGetPayload<{ select: typeof ROOM_TYPE_SELECT }>;
export type VendorHotelRow = Prisma.ActivityGetPayload<{ select: typeof VENDOR_HOTEL_SELECT }>;
export type AdminHotelRow = Prisma.ActivityGetPayload<{ select: typeof ADMIN_HOTEL_SELECT }>;
export type HotelWorkRow = Prisma.ActivityGetPayload<{ select: typeof HOTEL_WORK_SELECT }>;
export type VendorSummaryRow = Prisma.ActivityGetPayload<{ select: typeof VENDOR_SUMMARY_SELECT }>;
export type AdminSummaryRow = Prisma.ActivityGetPayload<{ select: typeof ADMIN_SUMMARY_SELECT }>;
export type DatePriceRow = Prisma.HotelRoomDatePriceGetPayload<{ select: typeof DATE_PRICE_SELECT }>;
export type RoomBlockRow = Prisma.HotelRoomBlockGetPayload<{ select: typeof ROOM_BLOCK_SELECT }>;
export type AreaRow = Prisma.AreaGetPayload<{ select: typeof AREA_SELECT }>;

// ─── Response shapes ─────────────────────────────────────────────────────────

export interface HotelPlaceView {
  id: string;
  nameEn: string;
  nameAr: string;
}

export interface HotelAreaView extends HotelPlaceView {
  cityId: string;
  sortOrder: number;
  hotelCount?: number;
}

export interface HotelRateView {
  pricePerNight: string;
  isActive: boolean;
}

export interface HotelRoomTypeView {
  id: string;
  nameEn: string;
  nameAr: string;
  descriptionEn: string;
  descriptionAr: string;
  photos: string[];
  bedType: string;
  sizeSqm: number | null;
  baseAdults: number;
  maxAdults: number;
  maxKids: number;
  maxExtraBeds: number;
  totalRooms: number;
  minNights: number;
  sortOrder: number;
  status: string;
  statusReason: string | null;
  approvedAt: string | null;
  rates: { refundable: HotelRateView | null; nonRefundable: HotelRateView | null };
}

export interface HotelPolicyView {
  starRating: number | null;
  amenities: string[];
  kidsFreeUnderAge: number;
  freeKidsDontCount: boolean;
  extraBedPrice: string | null;
  breakfastPrice: string | null;
  freeCancelHours: number;
  areaId: string | null;
  area: HotelPlaceView | null;
  /** Admin answers only. */
  commissionPct?: string | null;
}

export interface HotelVendorView {
  id: string;
  businessNameEn: string;
  businessNameAr: string | null;
  slug: string;
}

export interface HotelDetailView {
  id: string;
  slug: string;
  status: string;
  titleEn: string;
  titleAr: string;
  descriptionEn: string;
  descriptionAr: string;
  cityId: string;
  city: HotelPlaceView;
  /** The country of the hotel's city. */
  countryId: string;
  /** That country's currency code, for example "QAR". */
  currency: string;
  locationAddress: string;
  locationLat: number;
  locationLng: number;
  coverImage: string | null;
  gallery: string[];
  checkInTime: string;
  checkOutTime: string;
  hotel: HotelPolicyView;
  roomTypes: HotelRoomTypeView[];
  goLive: { canGoLive: boolean; missing: HotelMissing[] };
  /** Admin answers only. */
  vendor?: HotelVendorView;
  createdAt: string;
  updatedAt: string;
}

export interface HotelSummaryView {
  id: string;
  slug: string;
  status: string;
  titleEn: string;
  titleAr: string;
  coverImage: string | null;
  city: HotelPlaceView;
  area: HotelPlaceView | null;
  starRating: number | null;
  roomTypeCount: number;
  pendingRoomTypes: number;
  fromPrice: string;
  /** Currency code of the hotel's country, for example "QAR". */
  currency: string;
  createdAt: string;
  /** Admin list only. */
  vendor?: HotelVendorView;
  /** Admin list only. */
  commissionPct?: string | null;
}

export interface HotelDatePriceView {
  date: string;
  refundablePrice: string | null;
  nonRefundablePrice: string | null;
  minNights: number | null;
}

export interface HotelRoomBlockView {
  id: string;
  startDate: string;
  endDate: string;
  rooms: number | null;
  note: string | null;
  createdAt: string;
}

// ─── Mappers ─────────────────────────────────────────────────────────────────

/** Money goes out as text with two decimals ("450.00"), as everywhere in the API. */
export function money(value: { toString(): string } | number | string): string {
  return new Prisma.Decimal(value.toString()).toFixed(2);
}

function moneyOrNull(value: { toString(): string } | number | string | null | undefined): string | null {
  return value == null ? null : money(value);
}

function place(row: HotelPlaceView): HotelPlaceView {
  return { id: row.id, nameEn: row.nameEn, nameAr: row.nameAr };
}

export function toRoomType(row: RoomTypeRow): HotelRoomTypeView {
  const rate = (kind: string): HotelRateView | null => {
    const found = row.rates.find((r) => r.kind === kind);
    return found ? { pricePerNight: money(found.pricePerNight), isActive: found.isActive } : null;
  };
  return {
    id: row.id,
    nameEn: row.nameEn,
    nameAr: row.nameAr,
    descriptionEn: row.descriptionEn,
    descriptionAr: row.descriptionAr,
    photos: row.photos,
    bedType: row.bedType,
    sizeSqm: row.sizeSqm,
    baseAdults: row.baseAdults,
    maxAdults: row.maxAdults,
    maxKids: row.maxKids,
    maxExtraBeds: row.maxExtraBeds,
    totalRooms: row.totalRooms,
    minNights: row.minNights,
    sortOrder: row.sortOrder,
    status: row.status,
    statusReason: row.statusReason,
    approvedAt: row.approvedAt ? row.approvedAt.toISOString() : null,
    rates: { refundable: rate('REFUNDABLE'), nonRefundable: rate('NON_REFUNDABLE') },
  };
}

/** The settings every caller may see. commissionPct is added by the admin mapper only. */
function toPolicy(details: VendorHotelRow['hotelDetails']): HotelPolicyView {
  return {
    starRating: details?.starRating ?? null,
    amenities: details?.amenities ?? [],
    kidsFreeUnderAge: details?.kidsFreeUnderAge ?? 0,
    freeKidsDontCount: details?.freeKidsDontCount ?? false,
    extraBedPrice: moneyOrNull(details?.extraBedPrice),
    breakfastPrice: moneyOrNull(details?.breakfastPrice),
    freeCancelHours: details?.freeCancelHours ?? 24,
    areaId: details?.areaId ?? null,
    area: details?.area ? place(details.area) : null,
  };
}

function toVendorRef(vendor: HotelVendorView): HotelVendorView {
  return {
    id: vendor.id,
    businessNameEn: vendor.businessNameEn,
    businessNameAr: vendor.businessNameAr,
    slug: vendor.slug,
  };
}

/** GET/PATCH /vendor/hotels/:id. No vendor block and no commissionPct key. */
export function toVendorHotelDetail(row: VendorHotelRow): HotelDetailView {
  const hotel = toPolicy(row.hotelDetails);
  return {
    id: row.id,
    slug: row.slug,
    status: row.status,
    titleEn: row.titleEn,
    titleAr: row.titleAr,
    descriptionEn: row.descriptionEn,
    descriptionAr: row.descriptionAr,
    cityId: row.cityId,
    // Field by field: the row's city also carries its country, which is not part of "city".
    city: place(row.city),
    countryId: row.city.countryId,
    currency: row.city.country.currencyCode,
    locationAddress: row.locationAddress,
    locationLat: row.locationLat,
    locationLng: row.locationLng,
    coverImage: row.coverImage,
    gallery: row.gallery,
    checkInTime: row.checkInTime ?? HOTEL_DEFAULT_CHECK_IN,
    checkOutTime: row.checkOutTime ?? HOTEL_DEFAULT_CHECK_OUT,
    hotel,
    roomTypes: row.hotelRoomTypes.map(toRoomType),
    goLive: goLiveCheck({
      starRating: hotel.starRating,
      descriptionEn: row.descriptionEn,
      descriptionAr: row.descriptionAr,
      locationAddress: row.locationAddress,
      coverImage: row.coverImage,
      roomTypes: row.hotelRoomTypes,
    }),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

/** GET/PATCH /admin/hotels/:id: the same, plus the vendor and the hotel's commission. */
export function toAdminHotelDetail(row: AdminHotelRow): HotelDetailView {
  const detail = toVendorHotelDetail(row);
  return {
    ...detail,
    hotel: { ...detail.hotel, commissionPct: moneyOrNull(row.hotelDetails?.commissionPct) },
    vendor: toVendorRef(row.vendor),
  };
}

/** A row of GET /vendor/hotels. */
export function toVendorHotelSummary(row: VendorSummaryRow): HotelSummaryView {
  return {
    id: row.id,
    slug: row.slug,
    status: row.status,
    titleEn: row.titleEn,
    titleAr: row.titleAr,
    coverImage: row.coverImage,
    city: place(row.city),
    area: row.hotelDetails?.area ? place(row.hotelDetails.area) : null,
    starRating: row.hotelDetails?.starRating ?? null,
    roomTypeCount: row.hotelRoomTypes.length,
    pendingRoomTypes: row.hotelRoomTypes.filter((room) => room.status === 'PENDING').length,
    // Kept on the hotel's row by syncHotelRow().
    fromPrice: money(row.pricePerPerson),
    currency: row.city.country.currencyCode,
    createdAt: row.createdAt.toISOString(),
  };
}

/** A row of GET /admin/hotels. */
export function toAdminHotelSummary(row: AdminSummaryRow): HotelSummaryView {
  return {
    ...toVendorHotelSummary(row),
    vendor: toVendorRef(row.vendor),
    commissionPct: moneyOrNull(row.hotelDetails?.commissionPct),
  };
}

export function toDatePrice(row: DatePriceRow): HotelDatePriceView {
  return {
    date: dateToYmd(row.date),
    refundablePrice: moneyOrNull(row.refundablePrice),
    nonRefundablePrice: moneyOrNull(row.nonRefundablePrice),
    minNights: row.minNights,
  };
}

export function toRoomBlock(row: RoomBlockRow): HotelRoomBlockView {
  return {
    id: row.id,
    startDate: dateToYmd(row.startDate),
    endDate: dateToYmd(row.endDate),
    rooms: row.rooms,
    note: row.note,
    createdAt: row.createdAt.toISOString(),
  };
}

export function toArea(row: AreaRow, hotelCount?: number): HotelAreaView {
  return {
    id: row.id,
    cityId: row.cityId,
    nameEn: row.nameEn,
    nameAr: row.nameAr,
    sortOrder: row.sortOrder,
    ...(hotelCount !== undefined ? { hotelCount } : {}),
  };
}
