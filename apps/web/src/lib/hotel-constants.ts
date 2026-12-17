/**
 * Fixed lists for hotels ("Stays"). Mirrors apps/api/src/hotels/hotel-constants.ts;
 * change both together. Labels live here (not in the locale files) because the
 * vendor editor, the admin editor and, later, the customer pages all print them.
 */

export interface HotelOption {
  code: string;
  en: string;
  ar: string;
}

export const HOTEL_AMENITIES: readonly HotelOption[] = [
  { code: 'WIFI', en: 'Wi-Fi', ar: 'واي فاي' },
  { code: 'PARKING', en: 'Parking', ar: 'مواقف سيارات' },
  { code: 'POOL', en: 'Swimming pool', ar: 'مسبح' },
  { code: 'GYM', en: 'Gym', ar: 'صالة رياضية' },
  { code: 'SPA', en: 'Spa', ar: 'سبا' },
  { code: 'RESTAURANT', en: 'Restaurant', ar: 'مطعم' },
  { code: 'ROOM_SERVICE', en: 'Room service', ar: 'خدمة الغرف' },
  { code: 'AIR_CONDITIONING', en: 'Air conditioning', ar: 'تكييف' },
  { code: 'BEACH_ACCESS', en: 'Beach access', ar: 'شاطئ' },
  { code: 'SEA_VIEW', en: 'Sea view', ar: 'إطلالة بحرية' },
  { code: 'KIDS_AREA', en: 'Kids area', ar: 'منطقة ألعاب للأطفال' },
  { code: 'FAMILY_ROOMS', en: 'Family rooms', ar: 'غرف عائلية' },
  { code: 'AIRPORT_SHUTTLE', en: 'Airport shuttle', ar: 'توصيل من وإلى المطار' },
  { code: 'ACCESSIBLE', en: 'Wheelchair accessible', ar: 'مناسب للكراسي المتحركة' },
  { code: 'PRAYER_ROOM', en: 'Prayer room', ar: 'مصلى' },
  { code: 'NON_SMOKING', en: 'Non-smoking rooms', ar: 'غرف لغير المدخنين' },
  { code: 'LAUNDRY', en: 'Laundry', ar: 'غسيل الملابس' },
  { code: 'BUSINESS_CENTER', en: 'Business centre', ar: 'مركز أعمال' },
  { code: 'RECEPTION_24H', en: '24-hour reception', ar: 'استقبال على مدار الساعة' },
];

export const HOTEL_BED_TYPES: readonly HotelOption[] = [
  { code: 'KING', en: 'King bed', ar: 'سرير كينغ' },
  { code: 'QUEEN', en: 'Queen bed', ar: 'سرير كوين' },
  { code: 'DOUBLE', en: 'Double bed', ar: 'سرير مزدوج' },
  { code: 'TWIN', en: 'Twin beds', ar: 'سريران منفصلان' },
  { code: 'SINGLE', en: 'Single bed', ar: 'سرير مفرد' },
  { code: 'MIXED', en: 'Several beds', ar: 'أسرّة متعددة' },
];

export const HOTEL_LIMITS = {
  maxPhotos: 10,
  maxRoomTypes: 30,
  nameMax: 120,
  roomDescriptionMax: 2000,
  kidsFreeUnderAgeMax: 17,
  freeCancelHoursMax: 2160,
  maxAdultsPerRoom: 10,
  maxKidsPerRoom: 10,
  maxExtraBedsPerRoom: 5,
  maxRoomsPerType: 1000,
  maxMinNights: 30,
  maxPricePerNight: 1_000_000,
  maxDatesPerRequest: 200,
  maxDaysAhead: 730,
  maxBlockNights: 366,
  maxBlocksPerRoomType: 200,
  maxCalendarRangeDays: 400,
  maxAreasPerCity: 100,
  areaNameMax: 80,
} as const;

export const HOTEL_DEFAULT_CHECK_IN = '15:00';
export const HOTEL_DEFAULT_CHECK_OUT = '12:00';

/** Label of an amenity or bed-type code in the given language; the code itself if unknown. */
export function hotelOptionLabel(list: readonly HotelOption[], code: string, lang: string): string {
  const found = list.find((o) => o.code === code);
  if (!found) return code;
  return lang.startsWith('ar') ? found.ar : found.en;
}
