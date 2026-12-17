/**
 * Small helpers for the admin hotel screens: the list, "New hotel" and the
 * areas of a city. No React and no API calls, so each one is tested alone.
 */
import type { HotelArea, HotelStatus } from '@/lib/hotel-types';

/** The same words the hotel editor prints for each status. */
export const HOTEL_STATUS_LABEL: Record<HotelStatus, string> = {
  PENDING: 'Waiting for approval',
  ACTIVE: 'Live',
  INACTIVE: 'Offline',
  BLOCKED: 'Refused',
};

export const USUAL_COMMISSION = "Vendor's usual";

/** "12.50" -> "12.5%". No commission of its own -> "Vendor's usual". */
export function commissionLabel(pct: string | null | undefined): string {
  if (pct == null || pct === '') return USUAL_COMMISSION;
  const n = Number(pct);
  return Number.isFinite(n) ? `${n}%` : USUAL_COMMISSION;
}

/** "450.00" + "QAR" -> "450 QAR". Nothing on sale yet ("0.00") -> null. */
export function fromPriceLabel(fromPrice: string, currency?: string): string | null {
  const n = Number(fromPrice);
  if (!Number.isFinite(n) || n <= 0) return null;
  const amount = n.toLocaleString('en-US', { maximumFractionDigits: 2 });
  return currency ? `${amount} ${currency}` : amount;
}

/**
 * The commission box. Empty -> null (use the vendor's usual commission),
 * "12.5" -> 12.5, anything else -> undefined (not a valid percent).
 */
export function parseCommission(raw: string): number | null | undefined {
  const text = raw.trim();
  if (!text) return null;
  if (!/^\d{1,3}(\.\d{1,2})?$/.test(text)) return undefined;
  const n = Number(text);
  return n <= 100 ? n : undefined;
}

/** The order box of an area. Empty -> 0, "12" -> 12, anything else -> undefined. */
export function parseOrder(raw: string): number | undefined {
  const text = raw.trim();
  if (!text) return 0;
  if (!/^\d{1,5}$/.test(text)) return undefined;
  const n = Number(text);
  return n <= 10000 ? n : undefined;
}

// The API accepts these characters only, and in production it does not say
// which rule a name broke. So the forms check first and say it in plain words.
const NAME_RULES = {
  hotel: { max: 200, chars: /^(?=.*[\p{L}0-9])[\p{L}\p{M}0-9 \-'(),.+&:]+$/u, allowed: "- ' ( ) , . + & :" },
  area: { max: 80, chars: /^(?=.*[\p{L}0-9])[\p{L}\p{M}0-9 \-'(),.]+$/u, allowed: "- ' ( ) , ." },
} as const;

/** What is wrong with a hotel or area name, or null when it is fine. */
export function nameProblem(value: string, kind: keyof typeof NAME_RULES): string | null {
  const rule = NAME_RULES[kind];
  const name = value.trim();
  if (!name) return 'Write a name.';
  if (name.length > rule.max) return `Use at most ${rule.max} characters.`;
  if (!rule.chars.test(name)) return `Use letters, numbers, spaces and ${rule.allowed} only.`;
  return null;
}

/** One English name per city, whatever the capitals. `exceptId` is the area being renamed. */
export function areaNameTaken(areas: readonly HotelArea[], nameEn: string, exceptId?: string): boolean {
  const wanted = nameEn.trim().toLowerCase();
  return areas.some((a) => a.id !== exceptId && a.nameEn.trim().toLowerCase() === wanted);
}

export interface AreaForm {
  nameEn: string;
  nameAr: string;
  sortOrder: number;
}

/** Only the fields that differ from the saved area, for PATCH /admin/areas/:id. */
export function areaChanges(saved: HotelArea, next: AreaForm): Partial<AreaForm> {
  const changes: Partial<AreaForm> = {};
  if (next.nameEn !== saved.nameEn) changes.nameEn = next.nameEn;
  if (next.nameAr !== saved.nameAr) changes.nameAr = next.nameAr;
  if (next.sortOrder !== saved.sortOrder) changes.sortOrder = next.sortOrder;
  return changes;
}

/** "Used by 2 hotels" / "Used by 1 hotel" / "No hotels". */
export function hotelCountLabel(count: number | undefined): string {
  if (!count) return 'No hotels';
  return `Used by ${count} ${count === 1 ? 'hotel' : 'hotels'}`;
}

/**
 * The hotel list does not carry a currency. A hotel's currency is the one of
 * its city's country, so it is looked up in the admin cities and countries lists.
 */
export function currencyByCity(
  cities: readonly { id: string; countryId: string }[],
  countries: readonly { id: string; currencyCode: string }[],
): Map<string, string> {
  const byCountry = new Map(countries.map((c) => [c.id, c.currencyCode]));
  const byCity = new Map<string, string>();
  for (const city of cities) {
    const currency = byCountry.get(city.countryId);
    if (currency) byCity.set(city.id, currency);
  }
  return byCity;
}

/**
 * Plain words for a hotel rule the server refused (errorCode "HOTEL.<CODE>").
 * null for any other error: the caller then shows the server's own message.
 */
export function hotelErrorWords(err: unknown): string | null {
  const data = (err as { response?: { data?: { errorCode?: unknown; params?: { hotels?: unknown; max?: unknown } } } })
    ?.response?.data;
  switch (data?.errorCode) {
    case 'HOTEL.VENDOR_NOT_ACTIVE':
      return 'This vendor is not approved, or the account is suspended. Choose an approved vendor.';
    case 'HOTEL.CITY_NOT_IN_COUNTRY':
      return "This city is not in the vendor's country. Choose another city.";
    case 'HOTEL.AREA_NOT_IN_CITY':
      return 'This area is not in the chosen city. Choose another area.';
    case 'HOTEL.AREA_EXISTS':
      return 'This city already has an area with this name.';
    case 'HOTEL.AREA_IN_USE': {
      const hotels = data.params?.hotels;
      return typeof hotels === 'number' && hotels > 1
        ? `${hotels} hotels use this area. Move them to another area first.`
        : 'A hotel uses this area. Move it to another area first.';
    }
    case 'HOTEL.TOO_MANY_AREAS': {
      const max = data.params?.max;
      return typeof max === 'number' ? `A city can have up to ${max} areas.` : 'This city has reached the limit of areas.';
    }
    default:
      return null;
  }
}
