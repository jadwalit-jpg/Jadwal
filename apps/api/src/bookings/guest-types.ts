/**
 * Guest types: guests priced apart from adults on a PER_PERSON listing (the
 * desert camps' "Kids (3-10)" at 150 and "Under 3" free). Set per listing in
 * the admin / vendor form like the add-ons list and stored on
 * `Activity.guestTypes`; adults are not a row, they pay the listing price.
 *
 * Rules (Ali, 3 Dec 2026):
 *   - The listing's minimum guests counts ADULTS only; kids come on top.
 *   - Capacity: adults + guest types with `countsTowardCapacity`.
 *   - Per-person add-ons: adults + guest types with `paysPerPersonExtras`.
 *   - Special dates may give each guest type its own price; a type with no
 *     special price that day pays its normal price.
 *
 * The request's `guestBreakdown` (already on CreateBookingDto) is keyed by
 * "adults" and guest type IDs (`gt_…`), never by name, so names with spaces,
 * brackets or Arabic letters cannot hit the key rule (the add-on bug of
 * 1 Dec). The booking stores the resolved lines, names included, in its
 * existing `guestBreakdown` column so every view can show "2 Adults, 2 Kids".
 *
 * A listing with no guest types (every listing until Ali adds them) resolves
 * to "every guest is an adult", which prices, counts and stores exactly as
 * before.
 */
import { randomBytes } from 'crypto';
import { BadRequestException } from '@nestjs/common';
import { BusinessBadRequestException } from '../common/exceptions/business-exception';

export interface GuestType {
  id: string;
  name: string;
  nameAr?: string;
  price: number;
  countsTowardCapacity: boolean;
  paysPerPersonExtras: boolean;
}

/** One line of a booking's guests, as stored on `Booking.guestBreakdown`. */
export interface GuestLine {
  key: string; // 'adults' or a guest type id
  name: string;
  nameAr?: string;
  count: number;
}

export const ADULTS_KEY = 'adults';
export const MAX_GUEST_TYPES = 10;
export const GUEST_TYPE_ID_RE = /^gt_[a-z0-9]{4,24}$/;
export const DEFAULT_ADULT_LABEL = 'Adults';
export const DEFAULT_ADULT_LABEL_AR = 'بالغين';

const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');

/** Read `Activity.guestTypes` defensively: malformed rows are dropped, flags default to on. */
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

/** Guest types that apply to bookings: PER_PERSON listings only (a flat price has no per-guest price). */
export function activeGuestTypes(activity: { pricingModel?: string | null; guestTypes?: unknown }): GuestType[] {
  if (activity.pricingModel === 'PER_UNIT') return [];
  return parseGuestTypes(activity.guestTypes);
}

export function newGuestTypeId(): string {
  return `gt_${randomBytes(6).toString('hex')}`;
}

/**
 * Guest types from the listing forms, ready to store. Rows keep their id when
 * it is well-formed (so special prices and bookings that point at it stay
 * valid) and get a fresh one otherwise; duplicate ids get a fresh one too.
 * Names are trimmed; flags default to on (Ali's defaults).
 */
export function normalizeGuestTypesInput(
  rows: ReadonlyArray<{ id?: string; name: string; nameAr?: string; price: number; countsTowardCapacity?: boolean; paysPerPersonExtras?: boolean }>,
): GuestType[] {
  const seen = new Set<string>();
  return rows.map((r) => {
    let id = str(r.id);
    if (!GUEST_TYPE_ID_RE.test(id) || seen.has(id)) id = newGuestTypeId();
    seen.add(id);
    const nameAr = str(r.nameAr);
    return {
      id,
      name: str(r.name),
      ...(nameAr ? { nameAr } : {}),
      price: Number(r.price),
      countsTowardCapacity: r.countsTowardCapacity !== false,
      paysPerPersonExtras: r.paysPerPersonExtras !== false,
    };
  });
}

export interface ResolvedGuests {
  adults: number;
  /** Guest type id → count, only types with a count above 0. */
  typeCounts: Record<string, number>;
  /** Everyone in the booking, under-3s included. */
  totalPeople: number;
  /** Places used against capacity: adults + types that count toward it. Stored as Booking.guests. */
  places: number;
  /** Guests charged for per-person add-ons: adults + types that pay them. */
  addOnPayers: number;
  /** Lines to store on the booking; null when the listing has no guest types. */
  lines: GuestLine[] | null;
}

export function minAdultsMessage(min: number): string {
  return `This booking needs at least ${min} adult${min === 1 ? '' : 's'}; children are added on top. For a different group, message us on WhatsApp and we will help you book.`;
}

/**
 * Turn `guests` + the optional `guestBreakdown` into adults, kids, places and
 * add-on payers for this listing. Throws a readable 400 when the breakdown
 * does not add up, names a guest type the listing does not have, or has fewer
 * adults than the listing's minimum.
 */
export function resolveGuests(
  activity: {
    pricingModel?: string | null;
    guestTypes?: unknown;
    minGuests?: number | null;
    adultLabel?: string | null;
    adultLabelAr?: string | null;
  },
  guests: number,
  breakdown: Record<string, number> | null | undefined,
): ResolvedGuests {
  const own = breakdown && typeof breakdown === 'object' ? Object.entries(breakdown) : null;
  if (own) {
    const sum = own.reduce((a, [, v]) => a + (Number.isInteger(v) && v >= 0 ? v : NaN), 0);
    if (sum !== guests) {
      throw new BadRequestException(`Guest breakdown total (${Number.isNaN(sum) ? 'invalid' : sum}) must equal guests (${guests})`);
    }
  }

  const types = activeGuestTypes(activity);
  if (types.length === 0) {
    // No guest types: every guest is an adult, exactly as before.
    return { adults: guests, typeCounts: {}, totalPeople: guests, places: guests, addOnPayers: guests, lines: null };
  }

  const byId = new Map(types.map((t) => [t.id, t]));
  let adults = guests; // no breakdown sent: everyone is an adult
  const typeCounts: Record<string, number> = {};
  if (own) {
    adults = 0;
    for (const [key, count] of own) {
      if (key === ADULTS_KEY) {
        adults = count;
      } else if (byId.has(key)) {
        if (count > 0) typeCounts[key] = count;
      } else {
        throw new BadRequestException('The guest breakdown names a guest type this listing does not have');
      }
    }
  }

  const minAdults = Number.isInteger(activity.minGuests) && (activity.minGuests as number) > 1 ? (activity.minGuests as number) : 1;
  if (adults < minAdults) {
    throw new BusinessBadRequestException('BOOKING.MIN_ADULTS', minAdultsMessage(minAdults), { count: minAdults });
  }

  let places = adults;
  let addOnPayers = adults;
  const lines: GuestLine[] = [{
    key: ADULTS_KEY,
    name: str(activity.adultLabel) || DEFAULT_ADULT_LABEL,
    nameAr: str(activity.adultLabelAr) || DEFAULT_ADULT_LABEL_AR,
    count: adults,
  }];
  for (const t of types) {
    const count = typeCounts[t.id] ?? 0;
    if (count === 0) continue;
    if (t.countsTowardCapacity) places += count;
    if (t.paysPerPersonExtras) addOnPayers += count;
    lines.push({ key: t.id, name: t.name, ...(t.nameAr ? { nameAr: t.nameAr } : {}), count });
  }
  return { adults, typeCounts, totalPeople: guests, places, addOnPayers, lines };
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

/** "2 Adults (11+), 2 Kids (3-10), 1 Under 3" — or null when the booking has no lines. */
export function formatGuestLines(stored: unknown, locale: 'EN' | 'AR' = 'EN'): string | null {
  const lines = readGuestLines(stored);
  if (!lines) return null;
  const parts = lines
    .filter((l) => l.count > 0)
    .map((l) => `${l.count} ${locale === 'AR' ? l.nameAr || l.name : l.name}`);
  return parts.length > 0 ? parts.join(locale === 'AR' ? '، ' : ', ') : null;
}

/**
 * Prisma data for the guest type fields of a listing create / update. Only
 * the fields the request sent are returned (a PATCH without them keeps the
 * stored values). An empty list clears the guest types; empty labels clear
 * back to the default "Adults" / "بالغين".
 */
export function guestTypeFields(dto: {
  guestTypes?: ReadonlyArray<{ id?: string; name: string; nameAr?: string; price: number; countsTowardCapacity?: boolean; paysPerPersonExtras?: boolean }> | null;
  adultLabel?: string | null;
  adultLabelAr?: string | null;
}): { guestTypes?: GuestType[]; adultLabel?: string | null; adultLabelAr?: string | null } {
  const out: { guestTypes?: GuestType[]; adultLabel?: string | null; adultLabelAr?: string | null } = {};
  if (dto.guestTypes !== undefined) {
    const rows = normalizeGuestTypesInput(dto.guestTypes ?? []);
    if (rows.length > MAX_GUEST_TYPES) throw new BadRequestException(`At most ${MAX_GUEST_TYPES} guest types`);
    if (rows.some((r) => !r.name)) throw new BadRequestException('Each guest type needs a name');
    if (rows.some((r) => !Number.isFinite(r.price) || r.price < 0)) throw new BadRequestException('Each guest type needs a price of 0 or more');
    out.guestTypes = rows;
  }
  if (dto.adultLabel !== undefined) out.adultLabel = str(dto.adultLabel) || null;
  if (dto.adultLabelAr !== undefined) out.adultLabelAr = str(dto.adultLabelAr) || null;
  return out;
}
