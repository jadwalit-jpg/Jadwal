/**
 * Plain functions behind the hotel editor: form state <-> API bodies, the
 * checks that run before a save, and server error codes -> message keys.
 * No React and no network here, so everything is unit tested (hotel-form.test.ts).
 */
import { HOTEL_AMENITIES, HOTEL_LIMITS } from '@/lib/hotel-constants';
import type {
  HotelDetail,
  HotelDetailsInput,
  HotelRate,
  HotelRoomType,
  HotelRoomTypeInput,
} from '@/lib/hotel-types';
import { sanitize } from '@/lib/validation';

export type EditorMode = 'vendor' | 'admin';

/** A message key under vendor.hotels.form plus its {{values}}. */
export type FieldError = [key: string, params?: Record<string, number>];
export type Errors = Record<string, FieldError>;

// Same limits and title characters as the activity DTOs on the server.
const TITLE_MAX = 200;
const DESCRIPTION_MAX = 5000;
const ADDRESS_MAX = 500;
const TITLE_CHARS = /^(?=.*[\p{L}0-9])[\p{L}\p{M}0-9 \-'(),.+&:]+$/u;
const MONEY = /^\d+(\.\d{1,2})?$/;

/** Free cancellation choices offered as buttons, in hours before check-in. */
export const CANCEL_PRESETS = [0, 24, 48, 72, 168] as const;

// ─── Numbers typed on a phone ────────────────────────────────

/** Arabic and Persian digits and decimal marks -> the Latin ones the API reads. */
export function latinDigits(raw: string): string {
  return raw.replace(/[٠-٩۰-۹]/g, (d) => String(d.charCodeAt(0) & 0xf)).replace(/[٫,]/g, '.');
}

/** What a number box keeps while the user types. */
export function cleanNumber(raw: string, money: boolean): string {
  const s = latinDigits(raw);
  return money ? s.replace(/[^\d.]/g, '') : s.replace(/\D/g, '');
}

/** '' -> null, a valid price -> number, anything else -> NaN. */
export function parseMoney(raw: string): number | null {
  const s = raw.trim();
  if (!s) return null;
  if (!MONEY.test(s)) return NaN;
  const n = Number(s);
  return n > 0 && n <= HOTEL_LIMITS.maxPricePerNight ? n : NaN;
}

function checkInt(errors: Errors, field: string, raw: string, min: number, max: number, optional = false) {
  const s = raw.trim();
  if (!s && optional) return;
  const n = Number(s);
  if (!s || !Number.isInteger(n) || n < min || n > max) errors[field] = ['number', { min, max }];
}

function checkMoney(errors: Errors, field: string, raw: string) {
  if (Number.isNaN(parseMoney(raw))) errors[field] = ['price'];
}

// ─── Hotel details ───────────────────────────────────────────

export interface HotelForm {
  titleEn: string;
  titleAr: string;
  descriptionEn: string;
  descriptionAr: string;
  cityId: string;
  /** '' = no area. */
  areaId: string;
  locationAddress: string;
  locationLat: number;
  locationLng: number;
  /** The first photo is the cover, the rest is the gallery. */
  photos: string[];
  checkInTime: string;
  checkOutTime: string;
  amenities: string[];
  kidsFreeUnderAge: string;
  freeKidsDontCount: boolean;
  extraBedPrice: string;
  breakfastPrice: string;
  freeCancelHours: string;
  /** Admin only. */
  starRating: number | null;
}

const moneyText = (v: string | null) => (v == null ? '' : String(Number(v)));

export function hotelToForm(h: HotelDetail): HotelForm {
  return {
    titleEn: h.titleEn,
    titleAr: h.titleAr,
    descriptionEn: h.descriptionEn,
    descriptionAr: h.descriptionAr,
    cityId: h.cityId,
    areaId: h.hotel.areaId ?? '',
    locationAddress: h.locationAddress,
    locationLat: Number(h.locationLat),
    locationLng: Number(h.locationLng),
    photos: [...(h.coverImage ? [h.coverImage] : []), ...h.gallery],
    checkInTime: h.checkInTime,
    checkOutTime: h.checkOutTime,
    amenities: h.hotel.amenities,
    kidsFreeUnderAge: String(h.hotel.kidsFreeUnderAge),
    freeKidsDontCount: h.hotel.freeKidsDontCount,
    extraBedPrice: moneyText(h.hotel.extraBedPrice),
    breakfastPrice: moneyText(h.hotel.breakfastPrice),
    freeCancelHours: String(h.hotel.freeCancelHours),
    starRating: h.hotel.starRating,
  };
}

function hotelInput(f: HotelForm): Required<HotelDetailsInput> {
  const kidsAge = Number(f.kidsFreeUnderAge) || 0;
  return {
    titleEn: sanitize(f.titleEn),
    titleAr: sanitize(f.titleAr),
    descriptionEn: sanitize(f.descriptionEn),
    descriptionAr: sanitize(f.descriptionAr),
    cityId: f.cityId,
    areaId: f.areaId || null,
    locationAddress: sanitize(f.locationAddress),
    locationLat: f.locationLat,
    locationLng: f.locationLng,
    coverImage: f.photos[0] ?? null,
    gallery: f.photos.slice(1),
    checkInTime: f.checkInTime,
    checkOutTime: f.checkOutTime,
    // Always in the order of the fixed list, as the server stores them. So
    // switching one off and on again is not a change.
    amenities: HOTEL_AMENITIES.map((a) => a.code).filter((code) => f.amenities.includes(code)),
    kidsFreeUnderAge: kidsAge,
    // The switch means nothing without a free age, so it is saved as off.
    freeKidsDontCount: kidsAge > 0 && f.freeKidsDontCount,
    extraBedPrice: parseMoney(f.extraBedPrice),
    breakfastPrice: parseMoney(f.breakfastPrice),
    freeCancelHours: Number(f.freeCancelHours) || 0,
    starRating: f.starRating,
  };
}

/**
 * The PATCH body: only what differs from the saved hotel. A field the user did
 * not touch is never sent, so a save cannot undo what the other side (vendor
 * or admin) changed after this page was loaded.
 */
export function hotelChanges(form: HotelForm, saved: HotelForm, mode: EditorMode): HotelDetailsInput {
  const now = hotelInput(form);
  const before = hotelInput(saved);
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(now) as (keyof HotelDetailsInput)[]) {
    // Stars are Jadwal's to set. The vendor route answers 400 if it sees the field.
    if (key === 'starRating' && mode !== 'admin') continue;
    // A price that cannot be read is NaN, and JSON prints NaN like "no price"
    // (null). It still is a change: the save bar shows and the check names it.
    const unreadable = typeof now[key] === 'number' && Number.isNaN(now[key]);
    if (unreadable || JSON.stringify(now[key]) !== JSON.stringify(before[key])) out[key] = now[key];
  }
  // An area belongs to one city, so a new city always travels with its area (or none).
  if ('cityId' in out) out.areaId = now.areaId;
  if ('locationLat' in out || 'locationLng' in out) {
    out.locationLat = now.locationLat;
    out.locationLng = now.locationLng;
  }
  return out as HotelDetailsInput;
}

/**
 * The hotel was loaded again while the user has unsaved changes (`seen` is the
 * hotel the form was started from). Field by field:
 * - the user changed it: the user's value stays, whatever the other side did;
 * - only the other side (vendor or admin) changed it: the loaded value shows,
 *   so a later save cannot send the old one back;
 * - nobody changed it: the box keeps its text as typed, so a reload does not
 *   cut a space or a half-typed number off under the user's hands.
 *
 * "The user changed it" means what a save would send (see hotelChanges): a box
 * that was touched and left with the same value (a space at the end, an
 * amenity switched off and on, "50.0" over 50) is not a change.
 */
export function rebaseHotelForm(form: HotelForm, seen: HotelForm, loaded: HotelForm): HotelForm {
  const now: Record<string, unknown> = hotelInput(form);
  const before: Record<string, unknown> = hotelInput(seen);
  const differs = (key: string) => {
    const unreadable = typeof now[key] === 'number' && Number.isNaN(now[key]);
    return unreadable || JSON.stringify(now[key]) !== JSON.stringify(before[key]);
  };
  const mine = (key: keyof HotelForm) => {
    if (key === 'photos') return differs('coverImage') || differs('gallery');
    // What is saved for this switch depends on the age box, so the switch itself is compared.
    if (key === 'freeKidsDontCount') return form.freeKidsDontCount !== seen.freeKidsDontCount;
    return differs(key);
  };
  // Both come from the server, so they can be compared as they are.
  const theirs = (key: keyof HotelForm) => JSON.stringify(loaded[key]) !== JSON.stringify(seen[key]);

  const next: Record<string, unknown> = { ...form };
  for (const key of Object.keys(form) as (keyof HotelForm)[]) {
    if (!mine(key) && theirs(key)) next[key] = loaded[key];
  }
  // An area belongs to one city, so it comes from the side the city comes from.
  if (mine('cityId')) next.areaId = form.areaId;
  else if (theirs('cityId')) next.areaId = loaded.areaId;
  // The pin is one thing: both numbers come from the same side.
  if (mine('locationLat') || mine('locationLng')) {
    next.locationLat = form.locationLat;
    next.locationLng = form.locationLng;
  }
  return next as unknown as HotelForm;
}

/** `live`: the hotel is ACTIVE, so guests can see it. */
export function validateHotel(form: HotelForm, saved: HotelForm, live: boolean): Errors {
  const errors: Errors = {};
  for (const field of ['titleEn', 'titleAr'] as const) {
    const v = form[field].trim();
    if (!v) errors[field] = ['required'];
    else if (v.length > TITLE_MAX) errors[field] = ['tooLong', { max: TITLE_MAX }];
    else if (!TITLE_CHARS.test(v)) errors[field] = ['titleChars'];
  }
  const texts = [
    ['descriptionEn', DESCRIPTION_MAX],
    ['descriptionAr', DESCRIPTION_MAX],
    ['locationAddress', ADDRESS_MAX],
  ] as const;
  for (const [field, max] of texts) {
    const v = form[field].trim();
    // The server takes an empty text until the hotel is live. A live hotel
    // must keep its descriptions and its address (the server answers NOT_READY).
    if (!v && live && saved[field].trim()) errors[field] = ['required'];
    else if (v.length > max) errors[field] = ['tooLong', { max }];
  }
  if (!form.cityId) errors.cityId = ['required'];
  if (!form.checkInTime) errors.checkInTime = ['required'];
  if (!form.checkOutTime) errors.checkOutTime = ['required'];
  checkInt(errors, 'kidsFreeUnderAge', form.kidsFreeUnderAge, 0, HOTEL_LIMITS.kidsFreeUnderAgeMax);
  checkInt(errors, 'freeCancelHours', form.freeCancelHours, 0, HOTEL_LIMITS.freeCancelHoursMax);
  checkMoney(errors, 'extraBedPrice', form.extraBedPrice);
  checkMoney(errors, 'breakfastPrice', form.breakfastPrice);
  return errors;
}

/** '' = use the vendor's usual commission. Returns undefined when the text is not a valid percentage. */
export function parseCommission(raw: string): number | null | undefined {
  const s = raw.trim();
  if (!s) return null;
  if (!MONEY.test(s) || Number(s) > 100) return undefined;
  return Number(s);
}

// ─── Room types ──────────────────────────────────────────────

export interface RateForm {
  price: string;
  on: boolean;
}

export interface RoomForm {
  nameEn: string;
  nameAr: string;
  descriptionEn: string;
  descriptionAr: string;
  photos: string[];
  bedType: string;
  sizeSqm: string;
  baseAdults: string;
  maxAdults: string;
  maxKids: string;
  maxExtraBeds: string;
  totalRooms: string;
  minNights: string;
  refundable: RateForm;
  nonRefundable: RateForm;
}

const rateForm = (r: HotelRate | null): RateForm => ({ price: moneyText(r?.pricePerNight ?? null), on: !!r?.isActive });

/** The form for a saved room type, or a blank one for "Add room type". */
export function roomToForm(room?: HotelRoomType): RoomForm {
  if (!room) {
    return {
      nameEn: '', nameAr: '', descriptionEn: '', descriptionAr: '', photos: [], bedType: '', sizeSqm: '',
      baseAdults: '2', maxAdults: '2', maxKids: '0', maxExtraBeds: '0', totalRooms: '', minNights: '1',
      refundable: { price: '', on: true },
      nonRefundable: { price: '', on: false },
    };
  }
  return {
    nameEn: room.nameEn,
    nameAr: room.nameAr,
    descriptionEn: room.descriptionEn,
    descriptionAr: room.descriptionAr,
    photos: room.photos,
    bedType: room.bedType,
    sizeSqm: room.sizeSqm == null ? '' : String(room.sizeSqm),
    baseAdults: String(room.baseAdults),
    maxAdults: String(room.maxAdults),
    maxKids: String(room.maxKids),
    maxExtraBeds: String(room.maxExtraBeds),
    totalRooms: String(room.totalRooms),
    minNights: String(room.minNights),
    refundable: rateForm(room.rates.refundable),
    nonRefundable: rateForm(room.rates.nonRefundable),
  };
}

export function validateRoom(form: RoomForm): Errors {
  const errors: Errors = {};
  const L = HOTEL_LIMITS;
  for (const field of ['nameEn', 'nameAr'] as const) {
    const v = form[field].trim();
    if (!v) errors[field] = ['required'];
    else if (v.length > L.nameMax) errors[field] = ['tooLong', { max: L.nameMax }];
  }
  for (const field of ['descriptionEn', 'descriptionAr'] as const) {
    if (form[field].trim().length > L.roomDescriptionMax) errors[field] = ['tooLong', { max: L.roomDescriptionMax }];
  }
  if (!form.bedType) errors.bedType = ['required'];
  checkInt(errors, 'sizeSqm', form.sizeSqm, 1, 10000, true);
  checkInt(errors, 'maxAdults', form.maxAdults, 1, L.maxAdultsPerRoom);
  checkInt(errors, 'baseAdults', form.baseAdults, 1, L.maxAdultsPerRoom);
  checkInt(errors, 'maxKids', form.maxKids, 0, L.maxKidsPerRoom);
  checkInt(errors, 'maxExtraBeds', form.maxExtraBeds, 0, L.maxExtraBedsPerRoom);
  checkInt(errors, 'totalRooms', form.totalRooms, 1, L.maxRoomsPerType);
  checkInt(errors, 'minNights', form.minNights, 1, L.maxMinNights);
  if (!errors.baseAdults && !errors.maxAdults && !errors.maxExtraBeds) {
    const base = Number(form.baseAdults);
    const max = Number(form.maxAdults);
    if (base > max) errors.baseAdults = ['baseAdults'];
    // Every adult above the ones the price covers sleeps in an extra bed.
    else if (max > base + Number(form.maxExtraBeds)) errors.maxAdults = ['occupancy'];
  }
  for (const kind of ['refundable', 'nonRefundable'] as const) {
    const { price, on } = form[kind];
    const n = parseMoney(price);
    if (Number.isNaN(n) || (on && n == null)) errors[kind] = ['price'];
  }
  return errors;
}

function rateInput(f: RateForm, saved: HotelRate | null | undefined) {
  const price = parseMoney(f.price);
  if (price != null) return { pricePerNight: price, isActive: f.on };
  // A saved rate is never removed. Clearing its price only switches it off.
  return saved ? { pricePerNight: Number(saved.pricePerNight), isActive: false } : undefined;
}

/** Body for POST (new) or PATCH (saved room type). Call after validateRoom passes. */
export function roomInput(form: RoomForm, saved?: HotelRoomType): HotelRoomTypeInput {
  const refundable = rateInput(form.refundable, saved?.rates.refundable);
  const nonRefundable = rateInput(form.nonRefundable, saved?.rates.nonRefundable);
  return {
    nameEn: sanitize(form.nameEn),
    nameAr: sanitize(form.nameAr),
    descriptionEn: sanitize(form.descriptionEn),
    descriptionAr: sanitize(form.descriptionAr),
    photos: form.photos,
    bedType: form.bedType,
    sizeSqm: form.sizeSqm.trim() ? Number(form.sizeSqm) : null,
    baseAdults: Number(form.baseAdults),
    maxAdults: Number(form.maxAdults),
    maxKids: Number(form.maxKids),
    maxExtraBeds: Number(form.maxExtraBeds),
    totalRooms: Number(form.totalRooms),
    minNights: Number(form.minNights),
    ...(refundable || nonRefundable
      ? { rates: { ...(refundable && { refundable }), ...(nonRefundable && { nonRefundable }) } }
      : {}),
  };
}

/** Lowest nightly price on sale for this room type, or null when no rate is on. */
export function roomFromPrice(room: HotelRoomType): number | null {
  const prices = [room.rates.refundable, room.rates.nonRefundable]
    .filter((r): r is HotelRate => !!r && r.isActive)
    .map((r) => Number(r.pricePerNight));
  return prices.length ? Math.min(...prices) : null;
}

/** The id list after moving one room type a step up (-1) or down (+1); null when it cannot move. */
export function moveId(ids: string[], id: string, step: -1 | 1): string[] | null {
  const from = ids.indexOf(id);
  const to = from + step;
  if (from < 0 || to < 0 || to >= ids.length) return null;
  const next = [...ids];
  [next[from], next[to]] = [next[to], next[from]];
  return next;
}

// ─── Server errors ───────────────────────────────────────────

type Translate = (key: string, options?: Record<string, unknown>) => string;

/** "NOT_READY" for a response with errorCode "HOTEL.NOT_READY"; null for anything else. */
export function hotelErrorCode(err: unknown): string | null {
  const code = (err as { response?: { data?: { errorCode?: unknown } } })?.response?.data?.errorCode;
  const match = typeof code === 'string' ? /^HOTEL\.([A-Z][A-Z_]{0,40})$/.exec(code) : null;
  return match ? match[1] : null;
}

/** "STARS,PHOTO" -> "star rating, cover photo" in the editor's language. */
export function missingWords(codes: unknown, tt: Translate): string {
  if (typeof codes !== 'string') return '';
  return codes
    .split(',')
    .filter((c) => /^[A-Z_]{1,20}$/.test(c))
    .map((c) => tt(`missing.${c}`, { defaultValue: c }))
    .join(tt('listJoin'));
}

/**
 * The text shown for a failed hotel call. HOTEL.* codes have their own message
 * under vendor.hotels.errors; everything else goes to the app-wide reader.
 */
export function hotelErrorText(
  err: unknown,
  tt: Translate,
  other: (err: unknown, fallback: string) => string,
): string {
  const code = hotelErrorCode(err);
  if (code) {
    const params = (err as { response: { data: { params?: Record<string, unknown> } } }).response.data.params;
    const text = tt(`errors.${code}`, { defaultValue: '', missing: missingWords(params?.missing, tt) });
    if (text) return text;
  }
  return other(err, tt('errors.generic'));
}
