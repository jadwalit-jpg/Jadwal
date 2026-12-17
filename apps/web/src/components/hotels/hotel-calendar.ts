/**
 * Date maths and cell state for the "Prices and closed dates" calendar.
 * Dates are plain "YYYY-MM-DD" strings, which sort and compare as text.
 * No React here, so everything is unit tested (hotel-calendar.test.ts).
 */
import { HOTEL_LIMITS } from '@/lib/hotel-constants';
import type { HotelDatePrice, HotelRoomBlock } from '@/lib/hotel-types';
import { parseMoney, type Errors } from './hotel-form';

const DAY_MS = 86_400_000;
const toMs = (ymd: string) => Date.parse(`${ymd}T00:00:00.000Z`);
const toYmd = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/** Today in Qatar. The server checks dates against the same clock (UTC+3, no summer time). */
export function qatarToday(now: Date = new Date()): string {
  return toYmd(now.getTime() + 3 * 3_600_000);
}

export function addDays(ymd: string, days: number): string {
  return toYmd(toMs(ymd) + days * DAY_MS);
}

/** Nights in a block: both ends are closed nights, so 1 Jan to 1 Jan is one night. */
export function nightsBetween(start: string, end: string): number {
  return Math.round((toMs(end) - toMs(start)) / DAY_MS) + 1;
}

/** The month grid, Sunday first: null for the blanks before day 1, then one date per day. */
export function monthCells(year: number, month: number): (string | null)[] {
  const first = Date.UTC(year, month, 1);
  const blanks = new Date(first).getUTCDay();
  const days = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  return [
    ...Array<null>(blanks).fill(null),
    ...Array.from({ length: days }, (_, i) => toYmd(first + i * DAY_MS)),
  ];
}

/** The part of a month that can still be edited: from `today` to `last`. null when none of it can. */
export function monthRange(year: number, month: number, today: string, last: string): { from: string; to: string } | null {
  const first = toYmd(Date.UTC(year, month, 1));
  const end = toYmd(Date.UTC(year, month + 1, 0));
  const from = first < today ? today : first;
  const to = end > last ? last : end;
  return from <= to ? { from, to } : null;
}

/** How many rooms are closed on a night. A block without a number closes them all. */
export function closedRooms(blocks: HotelRoomBlock[], date: string, totalRooms: number): number {
  let closed = 0;
  for (const b of blocks) {
    if (b.startDate <= date && date <= b.endDate) closed += b.rooms ?? totalRooms;
  }
  return Math.min(closed, totalRooms);
}

/** A price as it fits in a calendar cell: 450, 1250, 12.5k. */
export function shortPrice(price: string): string {
  const n = Number(price);
  return n >= 10_000 ? `${Math.round(n / 100) / 10}k` : String(Math.round(n));
}

export interface CellState {
  /** Before today or past the last day that can be set. */
  disabled: boolean;
  selected: boolean;
  closed: 'all' | 'some' | null;
  /** The date has its own price or minimum stay. */
  own: boolean;
  /** Its own price, or "≥3" for an own minimum stay only. */
  label: string;
}

export function cellState(
  date: string,
  ctx: {
    today: string;
    last: string;
    selected: ReadonlySet<string>;
    prices: ReadonlyMap<string, HotelDatePrice>;
    blocks: HotelRoomBlock[];
    totalRooms: number;
  },
): CellState {
  const disabled = date < ctx.today || date > ctx.last;
  const row = disabled ? undefined : ctx.prices.get(date);
  const closed = disabled ? 0 : closedRooms(ctx.blocks, date, ctx.totalRooms);
  const price = row?.refundablePrice ?? row?.nonRefundablePrice;
  return {
    disabled,
    selected: !disabled && ctx.selected.has(date),
    closed: closed === 0 ? null : closed >= ctx.totalRooms ? 'all' : 'some',
    own: !!row,
    label: price ? shortPrice(price) : row?.minNights ? `≥${row.minNights}` : '',
  };
}

/**
 * Selection after tapping dates: all of them are added, or all removed when
 * every one was already selected. One date is a day tap, several are a
 * weekday column. Returns null when the result would be more than one save takes.
 */
export function toggleDates(selected: ReadonlySet<string>, dates: string[]): Set<string> | null {
  const next = new Set(selected);
  const allIn = dates.length > 0 && dates.every((d) => next.has(d));
  for (const d of dates) {
    if (allIn) next.delete(d);
    else next.add(d);
  }
  return next.size > HOTEL_LIMITS.maxDatesPerRequest ? null : next;
}

// ─── Date prices ─────────────────────────────────────────────

export interface DatePriceForm {
  refundable: string;
  nonRefundable: string;
  minNights: string;
}

/** The boxes start with a date's own values when exactly one date is selected, else empty. */
export function datePriceForm(row?: HotelDatePrice): DatePriceForm {
  const text = (v: string | number | null | undefined) => (v == null ? '' : String(Number(v)));
  return { refundable: text(row?.refundablePrice), nonRefundable: text(row?.nonRefundablePrice), minNights: text(row?.minNights) };
}

export interface DatePriceValues {
  refundablePrice?: number;
  nonRefundablePrice?: number;
  minNights?: number;
}

/**
 * What "Save" sends for the selected dates: only the boxes that were filled
 * in, so an empty box leaves that value as it is. `errors.form` is set when
 * every box is empty.
 */
export function datePriceValues(form: DatePriceForm): { values: DatePriceValues; errors: Errors } {
  const values: DatePriceValues = {};
  const errors: Errors = {};
  for (const [field, key] of [['refundable', 'refundablePrice'], ['nonRefundable', 'nonRefundablePrice']] as const) {
    const n = parseMoney(form[field]);
    if (Number.isNaN(n)) errors[field] = ['price'];
    else if (n != null) values[key] = n;
  }
  const nights = form.minNights.trim();
  if (nights) {
    const n = Number(nights);
    const max = HOTEL_LIMITS.maxMinNights;
    if (!Number.isInteger(n) || n < 1 || n > max) errors.minNights = ['number', { min: 1, max }];
    else values.minNights = n;
  }
  if (!Object.keys(errors).length && !Object.keys(values).length) errors.form = ['nothingToSet'];
  return { values, errors };
}

// ─── Closed dates ────────────────────────────────────────────

export interface BlockForm {
  startDate: string;
  endDate: string;
  /** false = only `rooms` rooms are closed. */
  allRooms: boolean;
  rooms: string;
  note: string;
}

export function validateBlock(form: BlockForm, totalRooms: number, today: string, last: string): Errors {
  const errors: Errors = {};
  if (!form.startDate || form.startDate < today) errors.startDate = ['required'];
  if (!form.endDate || form.endDate > last) errors.endDate = ['required'];
  else if (form.startDate && form.endDate < form.startDate) errors.endDate = ['dateOrder'];
  else if (form.startDate && nightsBetween(form.startDate, form.endDate) > HOTEL_LIMITS.maxBlockNights) {
    errors.endDate = ['blockTooLong', { max: HOTEL_LIMITS.maxBlockNights }];
  }
  if (!form.allRooms) {
    const n = Number(form.rooms.trim());
    if (!form.rooms.trim() || !Number.isInteger(n) || n < 1 || n > totalRooms) {
      errors.rooms = ['number', { min: 1, max: totalRooms }];
    }
  }
  return errors;
}
