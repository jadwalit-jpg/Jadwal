/**
 * Fixed values for hotels ("Stays"). The web app keeps the same lists in
 * apps/web/src/lib/hotel-constants.ts; change both together.
 *
 * A hotel is a row in "activities" with listingType HOTEL, plus one
 * "hotel_details" row and its room types. Everything a guest books is priced
 * from the room types, so the activity-only columns on a hotel row hold the
 * fixed values in HOTEL_ROW_FIXED and are never edited through a form.
 */

/** The one category every hotel row uses. Created on the first hotel. */
export const HOTELS_CATEGORY_ID = '5b0e2c1a-7d34-4f6b-9a58-2e1c4d7f8a90';

export const HOTELS_CATEGORY = {
  nameEn: 'Hotels (Stays)',
  nameAr: 'فنادق (إقامات)',
  slug: 'hotels-stays',
} as const;

export const HOTEL_AMENITIES = [
  'WIFI',
  'PARKING',
  'POOL',
  'GYM',
  'SPA',
  'RESTAURANT',
  'ROOM_SERVICE',
  'AIR_CONDITIONING',
  'BEACH_ACCESS',
  'SEA_VIEW',
  'KIDS_AREA',
  'FAMILY_ROOMS',
  'AIRPORT_SHUTTLE',
  'ACCESSIBLE',
  'PRAYER_ROOM',
  'NON_SMOKING',
  'LAUNDRY',
  'BUSINESS_CENTER',
  'RECEPTION_24H',
] as const;
export type HotelAmenity = (typeof HOTEL_AMENITIES)[number];

export const HOTEL_BED_TYPES = ['KING', 'QUEEN', 'DOUBLE', 'TWIN', 'SINGLE', 'MIXED'] as const;
export type HotelBedType = (typeof HOTEL_BED_TYPES)[number];

export const HOTEL_LIMITS = {
  /** Photos per hotel (cover + gallery together) and per room type. */
  maxPhotos: 10,
  maxRoomTypes: 30,
  nameMax: 120,
  roomDescriptionMax: 2000,
  /** kidsFreeUnderAge: 0 = no free children, otherwise children under this age stay free. */
  kidsFreeUnderAgeMax: 17,
  /** freeCancelHours: 0 = free cancellation up to check-in; 2160 = 90 days. */
  freeCancelHoursMax: 2160,
  maxAdultsPerRoom: 10,
  maxKidsPerRoom: 10,
  maxExtraBedsPerRoom: 5,
  maxRoomsPerType: 1000,
  maxMinNights: 30,
  maxPricePerNight: 1_000_000,
  /** Dates in one "set price for these dates" request. */
  maxDatesPerRequest: 200,
  /** How far ahead date prices and blocks may be set. */
  maxDaysAhead: 730,
  /** Longest single block, in nights. */
  maxBlockNights: 366,
  maxBlocksPerRoomType: 200,
  /** Widest range one calendar read may ask for, in days. */
  maxCalendarRangeDays: 400,
  maxAreasPerCity: 100,
  areaNameMax: 80,
} as const;

/** Columns of a hotel's "activities" row that never change. */
export const HOTEL_ROW_FIXED = {
  listingType: 'HOTEL',
  bookingType: 'DAILY',
  pricingModel: 'PER_UNIT',
  hasUnits: false,
  unitCount: 0,
  unitCapacity: 1,
  minGuests: 1,
  durationValue: null,
  cancellationPolicy: null,
  isFeatured: false,
  featuredOrder: null,
  activeDays: [] as string[],
} as const;

/**
 * Longest reason an admin may write when refusing. A hotel's reason is read
 * by the vendor in a notification only, and a notification holds 500
 * characters with the hotel's name in it, so it is the shorter one. A room
 * type's reason is also kept on the room type and shown in the editor.
 */
export const HOTEL_REFUSAL_REASON_MAX = 300;
export const ROOM_REFUSAL_REASON_MAX = 500;

export const HOTEL_DEFAULT_CHECK_IN = '15:00';
export const HOTEL_DEFAULT_CHECK_OUT = '12:00';
