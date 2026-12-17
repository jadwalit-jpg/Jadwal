/**
 * Shapes returned by the hotel endpoints (/vendor/hotels and /admin/hotels).
 * Money comes back as a string with two decimals ("450.00"), as everywhere in
 * the API. Dates are "YYYY-MM-DD".
 */

export type HotelStatus = 'PENDING' | 'ACTIVE' | 'INACTIVE' | 'BLOCKED';
export type HotelRateKind = 'REFUNDABLE' | 'NON_REFUNDABLE';

/** What a hotel still needs before an admin can put it live. */
export type HotelMissing = 'STARS' | 'DESCRIPTION' | 'ADDRESS' | 'PHOTO' | 'ROOM_TYPE';

export interface HotelPlace {
  id: string;
  nameEn: string;
  nameAr: string;
}

export interface HotelArea extends HotelPlace {
  cityId: string;
  sortOrder: number;
  /** Admin list only: how many hotels use this area. */
  hotelCount?: number;
}

export interface HotelRate {
  pricePerNight: string;
  isActive: boolean;
}

export interface HotelRoomType {
  id: string;
  nameEn: string;
  nameAr: string;
  descriptionEn: string;
  descriptionAr: string;
  photos: string[];
  bedType: string;
  sizeSqm: number | null;
  /** The nightly price covers this many adults. */
  baseAdults: number;
  maxAdults: number;
  maxKids: number;
  maxExtraBeds: number;
  totalRooms: number;
  minNights: number;
  sortOrder: number;
  status: HotelStatus;
  /** Why an admin refused it (status BLOCKED). */
  statusReason: string | null;
  /** Set the first time an admin approves it; the vendor may pause and resume only after that. */
  approvedAt: string | null;
  rates: {
    refundable: HotelRate | null;
    nonRefundable: HotelRate | null;
  };
}

export interface HotelPolicy {
  starRating: number | null;
  amenities: string[];
  /** 0 = no free children; otherwise children under this age stay free. */
  kidsFreeUnderAge: number;
  freeKidsDontCount: boolean;
  /** Per extra bed per night; null = no extra beds. */
  extraBedPrice: string | null;
  /** Per room per night; null = no breakfast offered. */
  breakfastPrice: string | null;
  /** Free cancellation ends this many hours before check-in. */
  freeCancelHours: number;
  areaId: string | null;
  area: HotelPlace | null;
  /** Admin responses only. Never present for a vendor. null = the vendor's usual commission. */
  commissionPct?: string | null;
}

export interface HotelVendorRef {
  id: string;
  businessNameEn: string;
  businessNameAr: string | null;
  slug: string;
}

export interface HotelDetail {
  id: string;
  slug: string;
  status: HotelStatus;
  titleEn: string;
  titleAr: string;
  descriptionEn: string;
  descriptionAr: string;
  cityId: string;
  city: HotelPlace;
  /** Country of the hotel's city. The city can only be changed inside it. */
  countryId: string;
  /** Currency code of that country, for example "QAR". All the hotel's prices are in it. */
  currency: string;
  locationAddress: string;
  locationLat: number;
  locationLng: number;
  coverImage: string | null;
  gallery: string[];
  checkInTime: string;
  checkOutTime: string;
  hotel: HotelPolicy;
  roomTypes: HotelRoomType[];
  goLive: { canGoLive: boolean; missing: HotelMissing[] };
  /** Admin responses only. */
  vendor?: HotelVendorRef;
  createdAt: string;
  updatedAt: string;
}

export interface HotelSummary {
  id: string;
  slug: string;
  status: HotelStatus;
  titleEn: string;
  titleAr: string;
  coverImage: string | null;
  city: HotelPlace;
  area: HotelPlace | null;
  starRating: number | null;
  /** Room types that are not removed. */
  roomTypeCount: number;
  /** Room types waiting for an admin. */
  pendingRoomTypes: number;
  /** Lowest nightly price on sale; "0.00" when nothing is on sale yet. */
  fromPrice: string;
  /** Currency code of the hotel's country, for example "QAR". */
  currency: string;
  createdAt: string;
  /** Admin list only. */
  vendor?: HotelVendorRef;
  /** Admin list only. */
  commissionPct?: string | null;
}

export interface HotelDatePrice {
  date: string;
  refundablePrice: string | null;
  nonRefundablePrice: string | null;
  minNights: number | null;
}

export interface HotelRoomBlock {
  id: string;
  /** First closed night. */
  startDate: string;
  /** Last closed night (inclusive). */
  endDate: string;
  /** How many rooms of this type are closed; null = all of them. */
  rooms: number | null;
  note: string | null;
  createdAt: string;
}

/** Body of POST/PATCH for a room type. On PATCH every field is optional. */
export interface HotelRoomTypeInput {
  nameEn: string;
  nameAr: string;
  descriptionEn: string;
  descriptionAr: string;
  photos: string[];
  bedType: string;
  sizeSqm?: number | null;
  baseAdults: number;
  maxAdults: number;
  maxKids: number;
  maxExtraBeds: number;
  totalRooms: number;
  minNights: number;
  /** A kind left out is not touched. A kind that was saved once is switched off with isActive false, never removed. */
  rates?: {
    refundable?: { pricePerNight: number; isActive: boolean };
    nonRefundable?: { pricePerNight: number; isActive: boolean };
  };
}

/** Body of PATCH /vendor/hotels/:id. The admin body adds starRating. Every field is optional. */
export interface HotelDetailsInput {
  titleEn?: string;
  titleAr?: string;
  descriptionEn?: string;
  descriptionAr?: string;
  cityId?: string;
  areaId?: string | null;
  locationAddress?: string;
  locationLat?: number;
  locationLng?: number;
  coverImage?: string | null;
  gallery?: string[];
  checkInTime?: string;
  checkOutTime?: string;
  amenities?: string[];
  kidsFreeUnderAge?: number;
  freeKidsDontCount?: boolean;
  extraBedPrice?: number | null;
  breakfastPrice?: number | null;
  freeCancelHours?: number;
  /** Admin only. Sending it to /vendor/hotels is refused with 400. */
  starRating?: number | null;
}

export interface HotelListResponse {
  data: HotelSummary[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}
