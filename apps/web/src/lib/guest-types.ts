/**
 * Guest types (kids prices) on the web: a copy of the reading rules in
 * apps/api/src/bookings/guest-types.ts. The server decides the price and
 * refuses a bad breakdown; this file only lets the pages show the pickers,
 * the listing line and the stored "2 Adults, 2 Kids" lines.
 *
 * Guest types only apply to PER_PERSON listings. Adults are not a row: they
 * pay the listing price under the listing's adult label (default "Adults" /
 * "بالغين"). The booking request keys the breakdown by "adults" and guest
 * type ids, never by name.
 */

import { formatMoney } from '@/lib/money';

export interface GuestType {
  id: string;
  name: string;
  nameAr?: string;
  price: number;
  countsTowardCapacity: boolean;
  paysPerPersonExtras: boolean;
}

/** One stored line of a booking's guests (`Booking.guestBreakdown`). */
export interface GuestLine {
  key: string;
  name: string;
  nameAr?: string;
  count: number;
}

export const ADULTS_KEY = 'adults';
export const MAX_GUEST_TYPES = 10;
export const DEFAULT_ADULT_LABEL = 'Adults';
export const DEFAULT_ADULT_LABEL_AR = 'بالغين';
const GUEST_TYPE_ID_RE = /^gt_[a-z0-9]{4,24}$/;

const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');
const isAr = (lang: string | undefined) => !!lang && lang.toLowerCase().startsWith('ar');

/** Read `Activity.guestTypes` defensively; flags default to on. */
export function parseGuestTypes(raw: unknown): GuestType[] {
  if (!Array.isArray(raw)) return [];
  const out: GuestType[] = [];
  const seen = new Set<string>();
  for (const row of raw.slice(0, MAX_GUEST_TYPES)) {
    if (!row || typeof row !== 'object') continue;
    const o = row as Record<string, unknown>;
    const id = str(o.id);
    const name = str(o.name);
    const price = Number(o.price);
    if (!GUEST_TYPE_ID_RE.test(id) || seen.has(id) || !name || !Number.isFinite(price) || price < 0) continue;
    seen.add(id);
    const nameAr = str(o.nameAr);
    out.push({
      id,
      name,
      ...(nameAr ? { nameAr } : {}),
      price,
      countsTowardCapacity: o.countsTowardCapacity !== false,
      paysPerPersonExtras: o.paysPerPersonExtras !== false,
    });
  }
  return out;
}

/** Guest types that apply to bookings: PER_PERSON listings only. */
export function activeGuestTypes(activity: { pricingModel?: string | null; guestTypes?: unknown } | null | undefined): GuestType[] {
  if (!activity || activity.pricingModel === 'PER_UNIT') return [];
  return parseGuestTypes(activity.guestTypes);
}

/** The listing's adult label in the page language. */
export function adultLabel(
  activity: { adultLabel?: string | null; adultLabelAr?: string | null } | null | undefined,
  lang: string | undefined,
): string {
  if (isAr(lang)) return str(activity?.adultLabelAr) || DEFAULT_ADULT_LABEL_AR;
  return str(activity?.adultLabel) || DEFAULT_ADULT_LABEL;
}

/** A guest type's (or stored line's) name in the page language. */
export function guestTypeName(t: { name: string; nameAr?: string }, lang: string | undefined): string {
  return isAr(lang) ? str(t.nameAr) || t.name : t.name;
}

export interface GuestGroup {
  /** Guest type id → count, known types with a count above 0 only. */
  typeCounts: Record<string, number>;
  /** Everyone, under-3s included. Sent as `guests`. */
  totalPeople: number;
  /** Adults + types that count toward capacity. */
  places: number;
  /** Adults + types that pay per-person add-ons. */
  addOnPayers: number;
}

/** Same counting as the server's resolveGuests. With no guest types everyone is an adult. */
export function guestGroup(types: ReadonlyArray<GuestType>, adults: number, counts: Readonly<Record<string, number>>): GuestGroup {
  const typeCounts: Record<string, number> = {};
  let totalPeople = adults;
  let places = adults;
  let addOnPayers = adults;
  for (const t of types) {
    const c = Math.max(0, Math.floor(Number(counts[t.id]) || 0));
    if (c === 0) continue;
    typeCounts[t.id] = c;
    totalPeople += c;
    if (t.countsTowardCapacity) places += c;
    if (t.paysPerPersonExtras) addOnPayers += c;
  }
  return { typeCounts, totalPeople, places, addOnPayers };
}

/** The request's `guestBreakdown`: adults + each guest type with a count. */
export function breakdownPayload(adults: number, typeCounts: Readonly<Record<string, number>>): Record<string, number> {
  return { [ADULTS_KEY]: adults, ...typeCounts };
}

/** Lines stored on a booking (null for bookings made without guest types). */
export function readGuestLines(stored: unknown): GuestLine[] | null {
  if (!Array.isArray(stored)) return null;
  const lines: GuestLine[] = [];
  for (const row of stored) {
    if (!row || typeof row !== 'object') continue;
    const o = row as Record<string, unknown>;
    const key = str(o.key);
    const name = str(o.name);
    const count = Number(o.count);
    if (!key || !name || !Number.isInteger(count) || count < 0) continue;
    const nameAr = str(o.nameAr);
    lines.push({ key, name, ...(nameAr ? { nameAr } : {}), count });
  }
  return lines.length > 0 ? lines : null;
}

/** "2 Adults, 2 Kids (3-10), 1 Under 3" in the page language, or null when the booking has no lines. */
export function formatGuestLines(stored: unknown, lang: string | undefined): string | null {
  const lines = readGuestLines(stored);
  if (!lines) return null;
  const parts = lines.filter((l) => l.count > 0).map((l) => `${l.count} ${guestTypeName(l, lang)}`);
  return parts.length > 0 ? parts.join(isAr(lang) ? '، ' : ', ') : null;
}

/**
 * The listing page line next to the price: "Kids (3-10) QAR 150 · Under 3 free".
 * On an Arabic page the amount reads the Arabic way ("150 ر.ق"); the price
 * itself is the listing's, as given. Empty string when the listing has no
 * guest types.
 */
export function guestTypesPriceLine(
  types: ReadonlyArray<GuestType>,
  currency: string,
  lang: string | undefined,
  freeLabel: string,
): string {
  const moneyLang = isAr(lang) ? 'ar' : 'en';
  return types
    .map((t) => `${guestTypeName(t, lang)} ${t.price > 0 ? formatMoney(t.price, currency, moneyLang) : freeLabel}`)
    .join(' · ');
}
