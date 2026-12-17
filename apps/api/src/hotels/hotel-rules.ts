import { RESERVED_SLUGS } from '../common/validators/reserved-slug';
import { HOTEL_AMENITIES, HOTEL_LIMITS } from './hotel-constants';
import { addDays, daysBetween, isYmd } from './hotel-dates';
import { hotelBadRequest, hotelConflict } from './hotel-errors';

/**
 * The hotel rules, as plain functions with no database access. The services
 * load the rows, call these, and write the result.
 */

/** A price as Prisma returns it (Decimal) or as a request sends it (number). */
type Money = number | string | { toString(): string };

/** Drops the keys a request did not send, so they are not written. null stays: it clears a value. */
export function defined<T extends object>(values: T): Partial<T> {
  return Object.fromEntries(Object.entries(values).filter(([, value]) => value !== undefined)) as Partial<T>;
}

// ─── Price and capacity kept on the hotel's "activities" row ─────────────────

export interface RateForSync {
  pricePerNight: Money;
  isActive: boolean;
}

export interface RoomForSync {
  status: string;
  deletedAt?: Date | null;
  totalRooms: number;
  maxAdults: number;
  maxKids: number;
  rates: readonly RateForSync[];
}

export function hasActiveRate(rates: readonly { isActive: boolean }[]): boolean {
  return rates.some((rate) => rate.isActive);
}

/**
 * Lowest nightly price on sale: active rates of room types that are ACTIVE
 * and not removed. 0 when nothing is on sale.
 */
export function computeFromPrice(rooms: readonly RoomForSync[]): number {
  let lowest: number | null = null;
  for (const room of rooms) {
    if (room.status !== 'ACTIVE' || room.deletedAt) continue;
    for (const rate of room.rates) {
      if (!rate.isActive) continue;
      const price = Number(rate.pricePerNight);
      if (lowest === null || price < lowest) lowest = price;
    }
  }
  return lowest ?? 0;
}

/**
 * Most guests the hotel can hold: every room of every room type that is not
 * removed, full. Children count twice when free children are not counted in
 * maxKids, because the room can then hold free children on top. Never below
 * 1: the column must not read as "no capacity" or "unlimited".
 */
export function computeCapacity(rooms: readonly RoomForSync[], freeKidsDontCount: boolean): number {
  const kidsFactor = freeKidsDontCount ? 2 : 1;
  let total = 0;
  for (const room of rooms) {
    if (room.deletedAt) continue;
    total += room.totalRooms * (room.maxAdults + room.maxKids * kidsFactor);
  }
  return Math.max(1, total);
}

// ─── Going live ──────────────────────────────────────────────────────────────

export type HotelMissing = 'STARS' | 'DESCRIPTION' | 'ADDRESS' | 'PHOTO' | 'ROOM_TYPE';

export interface GoLiveFields {
  starRating: number | null | undefined;
  descriptionEn: string;
  descriptionAr: string;
  locationAddress: string;
  coverImage: string | null;
}

export interface GoLiveInput extends GoLiveFields {
  roomTypes: readonly { status: string; deletedAt?: Date | null; rates: readonly { isActive: boolean }[] }[];
}

const isBlank = (text: string | null | undefined) => !text || text.trim() === '';

/** What the hotel's own fields still lack (everything except room types). */
export function missingHotelFields(hotel: GoLiveFields): HotelMissing[] {
  const missing: HotelMissing[] = [];
  if (hotel.starRating == null) missing.push('STARS');
  if (isBlank(hotel.descriptionEn) || isBlank(hotel.descriptionAr)) missing.push('DESCRIPTION');
  if (isBlank(hotel.locationAddress)) missing.push('ADDRESS');
  if (isBlank(hotel.coverImage)) missing.push('PHOTO');
  return missing;
}

/** A hotel can go live when nothing is missing. */
export function goLiveCheck(hotel: GoLiveInput): { canGoLive: boolean; missing: HotelMissing[] } {
  const missing = missingHotelFields(hotel);
  const sellable = hotel.roomTypes.some(
    (room) => room.status === 'ACTIVE' && !room.deletedAt && hasActiveRate(room.rates),
  );
  if (!sellable) missing.push('ROOM_TYPE');
  return { canGoLive: missing.length === 0, missing };
}

export function notReady(missing: readonly HotelMissing[]) {
  return hotelConflict('NOT_READY', 'This hotel is not ready to go live yet.', {
    missing: missing.join(','),
  });
}

// ─── Edits an admin wants to know about ──────────────────────────────────────

/** Hotel fields a guest sees. A vendor's change to one of these is reported to admins. */
export const HOTEL_REVIEW_FIELDS = [
  'titleEn',
  'titleAr',
  'descriptionEn',
  'descriptionAr',
  'coverImage',
  'gallery',
  'amenities',
  'locationAddress',
  'locationLat',
  'locationLng',
  'cityId',
  'areaId',
  'checkInTime',
  'checkOutTime',
] as const;

/** The same for a room type. Prices, room counts and minimum stay are not in it. */
export const ROOM_REVIEW_FIELDS = [
  'nameEn',
  'nameAr',
  'descriptionEn',
  'descriptionAr',
  'photos',
  'bedType',
  'sizeSqm',
  'baseAdults',
  'maxAdults',
  'maxKids',
  'maxExtraBeds',
] as const;

function sameValue(a: unknown, b: unknown): boolean {
  if (Array.isArray(a) && Array.isArray(b)) {
    return a.length === b.length && a.every((item, i) => item === b[i]);
  }
  return (a ?? null) === (b ?? null);
}

/**
 * The fields of `fields` whose value really differs. A key that is undefined
 * in `next` was not sent, so it did not change.
 */
export function changedFields<K extends string>(
  before: Partial<Record<K, unknown>>,
  next: Partial<Record<K, unknown>>,
  fields: readonly K[],
): K[] {
  return fields.filter((field) => next[field] !== undefined && !sameValue(before[field], next[field]));
}

/** Amenities in the order of the fixed list, so two saves of the same set compare equal. */
export function sortAmenities(codes: readonly string[]): string[] {
  const order = HOTEL_AMENITIES as readonly string[];
  return [...codes].sort((a, b) => order.indexOf(a) - order.indexOf(b));
}

export interface EditOutcome {
  notifyAdmins: boolean;
  backToPending: boolean;
}

/** What a VENDOR's save carried: how many fields in all, and how many review fields really changed. */
export interface VendorEdit {
  sent: number;
  reviewChanged: number;
}

/** An admin's edit, and a vendor's edit that needs no follow-up. */
export const NO_EDIT_OUTCOME: EditOutcome = { notifyAdmins: false, backToPending: false };

/**
 * What follows a VENDOR's edit of a hotel. A refused (BLOCKED) hotel goes
 * back to PENDING on any save, whatever was changed: the vendor was told to
 * change it and save. A live hotel stays live, and admins are told when a
 * review field changed. A hotel that is waiting or switched off is looked at
 * by an admin anyway.
 */
export function hotelEditOutcome(status: string, edit: VendorEdit): EditOutcome {
  if (status === 'BLOCKED') {
    return edit.sent > 0 ? { notifyAdmins: true, backToPending: true } : NO_EDIT_OUTCOME;
  }
  if (status === 'ACTIVE' && edit.reviewChanged > 0) return { notifyAdmins: true, backToPending: false };
  return NO_EDIT_OUTCOME;
}

/**
 * The same for a room type. A refused room type goes back to PENDING on any
 * save, a new price included. An approved room type the hotel paused is
 * still reported: the hotel can put it back on sale without a review.
 */
export function roomTypeEditOutcome(room: { status: string; approvedAt: Date | null }, edit: VendorEdit): EditOutcome {
  if (room.status === 'BLOCKED') {
    return edit.sent > 0 ? { notifyAdmins: true, backToPending: true } : NO_EDIT_OUTCOME;
  }
  const approved = room.approvedAt !== null && (room.status === 'ACTIVE' || room.status === 'INACTIVE');
  return approved && edit.reviewChanged > 0 ? { notifyAdmins: true, backToPending: false } : NO_EDIT_OUTCOME;
}

/**
 * A hotel may pause and resume a room type only after an admin approved it
 * once, and not while it is waiting (PENDING) or refused (BLOCKED).
 */
export function vendorMayToggleRoomType(room: { status: string; approvedAt: Date | null }): boolean {
  return room.approvedAt !== null && (room.status === 'ACTIVE' || room.status === 'INACTIVE');
}

// ─── Photos, occupancy, order ────────────────────────────────────────────────

/** Each photo once, in the order sent. A repeat is dropped, the first one stays. */
export function uniquePhotos(urls: readonly string[]): string[] {
  return [...new Set(urls)];
}

/**
 * The gallery as it is stored: each photo once, and never the cover photo
 * again. The cover is shown first on its own, so a second copy in the
 * gallery would show the same photo twice.
 */
export function galleryWithoutRepeats(gallery: readonly string[], coverImage: string | null | undefined): string[] {
  return uniquePhotos(gallery).filter((url) => url !== coverImage);
}

/** The cover photo takes one of the hotel's photo places, so the gallery gets one less. */
export function assertHotelPhotoCount(gallery: readonly string[]): void {
  if (gallery.length > HOTEL_LIMITS.maxPhotos - 1) {
    throw hotelBadRequest(
      'TOO_MANY_PHOTOS',
      `A hotel can have up to ${HOTEL_LIMITS.maxPhotos} photos, the cover photo included.`,
      { max: HOTEL_LIMITS.maxPhotos },
    );
  }
}

/**
 * The price covers baseAdults. Every adult above that needs an extra bed, so
 * the room cannot hold more adults than baseAdults plus its extra beds.
 */
export function assertRoomOccupancy(room: { baseAdults: number; maxAdults: number; maxExtraBeds: number }): void {
  if (room.baseAdults > room.maxAdults) {
    throw hotelBadRequest('ROOM_OCCUPANCY', 'The price cannot cover more adults than the room holds.');
  }
  if (room.maxAdults > room.baseAdults + room.maxExtraBeds) {
    throw hotelBadRequest(
      'ROOM_OCCUPANCY',
      'The room holds more adults than its beds allow. Add extra beds or lower the number of adults.',
    );
  }
}

/** A new order must name every room type of the hotel exactly once. */
export function assertSameIds(sent: readonly string[], current: readonly string[]): void {
  const unique = new Set(sent);
  const same =
    sent.length === current.length && unique.size === sent.length && current.every((id) => unique.has(id));
  if (!same) {
    throw hotelConflict('ORDER_MISMATCH', 'The room types changed. Reload the page and try again.');
  }
}

// ─── Dates ───────────────────────────────────────────────────────────────────

function assertRealDate(date: string): void {
  if (!isYmd(date)) throw hotelBadRequest('INVALID_DATE', 'This is not a valid date.', { date });
}

/** A calendar read: both ends real dates, in order, and not too far apart. */
export function assertCalendarRange(from: string, to: string): void {
  assertRealDate(from);
  assertRealDate(to);
  if (from > to) throw hotelBadRequest('RANGE_INVALID', 'The first date must not be after the last date.');
  if (daysBetween(from, to) + 1 > HOTEL_LIMITS.maxCalendarRangeDays) {
    throw hotelBadRequest('RANGE_TOO_LONG', 'Choose a shorter period.', {
      max: HOTEL_LIMITS.maxCalendarRangeDays,
    });
  }
}

/** Dates that get a price: each one today or later, and not too far ahead. */
export function assertFutureDates(dates: readonly string[], today: string): void {
  const last = addDays(today, HOTEL_LIMITS.maxDaysAhead);
  for (const date of dates) {
    assertRealDate(date);
    if (date < today) throw hotelBadRequest('DATE_IN_PAST', 'Dates must be today or later.', { date });
    if (date > last) {
      throw hotelBadRequest('DATE_TOO_FAR', `Dates can be at most ${HOTEL_LIMITS.maxDaysAhead} days ahead.`, {
        date,
        days: HOTEL_LIMITS.maxDaysAhead,
      });
    }
  }
}

// ─── Prices on chosen dates ──────────────────────────────────────────────────

export interface DatePricePatch {
  refundablePrice?: number | null;
  nonRefundablePrice?: number | null;
  minNights?: number | null;
}

export interface DatePriceValues {
  refundablePrice: Money | null;
  nonRefundablePrice: Money | null;
  minNights: number | null;
}

/** True when the request names none of the three values. */
export function isEmptyDatePricePatch(patch: DatePricePatch): boolean {
  return (
    patch.refundablePrice === undefined && patch.nonRefundablePrice === undefined && patch.minNights === undefined
  );
}

/** A date price changes a rate's price for one night, so that rate must exist. */
export function assertRatesExist(patch: DatePricePatch, kinds: readonly string[]): void {
  if (patch.refundablePrice != null && !kinds.includes('REFUNDABLE')) {
    throw hotelBadRequest('RATE_MISSING', 'This room type has no refundable price yet. Add it first.', {
      kind: 'REFUNDABLE',
    });
  }
  if (patch.nonRefundablePrice != null && !kinds.includes('NON_REFUNDABLE')) {
    throw hotelBadRequest('RATE_MISSING', 'This room type has no non-refundable price yet. Add it first.', {
      kind: 'NON_REFUNDABLE',
    });
  }
}

/**
 * The values one date ends up with. A value in the patch wins (null clears
 * it); a value left out keeps what the date had. Returns null when nothing is
 * left, which means the date needs no row.
 */
export function mergeDatePrice(existing: DatePriceValues | null, patch: DatePricePatch): DatePriceValues | null {
  const merged: DatePriceValues = {
    refundablePrice:
      patch.refundablePrice !== undefined ? patch.refundablePrice : (existing?.refundablePrice ?? null),
    nonRefundablePrice:
      patch.nonRefundablePrice !== undefined ? patch.nonRefundablePrice : (existing?.nonRefundablePrice ?? null),
    minNights: patch.minNights !== undefined ? patch.minNights : (existing?.minNights ?? null),
  };
  const empty = merged.refundablePrice === null && merged.nonRefundablePrice === null && merged.minNights === null;
  return empty ? null : merged;
}

export interface DatePriceWrites {
  /** Dates with no row yet that now need one. Its values are the patch's. */
  createDates: string[];
  /** Rows that keep at least one value: the patch is written to them. */
  updateIds: string[];
  /** Rows left with no value at all. */
  deleteIds: string[];
}

/** Sorts the requested dates into rows to add, rows to change and rows to remove. */
export function planDatePriceWrites(
  dates: readonly string[],
  existing: ReadonlyMap<string, DatePriceValues & { id: string }>,
  patch: DatePricePatch,
): DatePriceWrites {
  const writes: DatePriceWrites = { createDates: [], updateIds: [], deleteIds: [] };
  for (const date of dates) {
    const row = existing.get(date) ?? null;
    const merged = mergeDatePrice(row, patch);
    if (row && merged) writes.updateIds.push(row.id);
    else if (row) writes.deleteIds.push(row.id);
    else if (merged) writes.createDates.push(date);
  }
  return writes;
}

// ─── Closed nights ───────────────────────────────────────────────────────────

/**
 * A block closes the nights startDate..endDate, both included. `rooms` may be
 * left out to close every room of the type.
 */
export function assertBlockRequest(
  block: { startDate: string; endDate: string; rooms?: number | null },
  totalRooms: number,
  today: string,
): void {
  assertRealDate(block.startDate);
  assertRealDate(block.endDate);
  if (block.startDate > block.endDate) {
    throw hotelBadRequest('RANGE_INVALID', 'The first date must not be after the last date.');
  }
  if (block.startDate < today) {
    throw hotelBadRequest('DATE_IN_PAST', 'Dates must be today or later.', { date: block.startDate });
  }
  if (block.endDate > addDays(today, HOTEL_LIMITS.maxDaysAhead)) {
    throw hotelBadRequest('DATE_TOO_FAR', `Dates can be at most ${HOTEL_LIMITS.maxDaysAhead} days ahead.`, {
      date: block.endDate,
      days: HOTEL_LIMITS.maxDaysAhead,
    });
  }
  if (daysBetween(block.startDate, block.endDate) + 1 > HOTEL_LIMITS.maxBlockNights) {
    throw hotelBadRequest('RANGE_TOO_LONG', 'Choose a shorter period.', { max: HOTEL_LIMITS.maxBlockNights });
  }
  if (block.rooms != null && block.rooms > totalRooms) {
    throw hotelBadRequest('BLOCK_EXCEEDS_ROOMS', `This room type has only ${totalRooms} rooms.`, { totalRooms });
  }
}

// ─── Slug ────────────────────────────────────────────────────────────────────

/**
 * The slug of a hotel, made from its English name the way the web's slugify()
 * makes an activity's. Accented letters keep their base letter ("Mövenpick"
 * gives "movenpick"), because hotel brand names often have one. A name with
 * no Latin letters or digits gives "hotel".
 */
export function hotelSlugBase(titleEn: string): string {
  const slug = titleEn
    // Split "ö" into "o" and its accent mark, then drop the marks.
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, '')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .slice(0, 60)
    .replace(/^-+/, '')
    .replace(/-+$/, '');
  return slug || 'hotel';
}

/** First try is the plain slug, then name-2, name-3 and so on. */
export function slugCandidate(base: string, attempt: number): string {
  return attempt <= 1 ? base : `${base}-${attempt}`;
}

/** Words the site uses for its own pages can never be a listing's slug. */
export function isReservedSlug(slug: string): boolean {
  return RESERVED_SLUGS.has(slug);
}
