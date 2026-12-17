'use client';

/**
 * "Prices and closed dates" for one room type at a time: a month calendar to
 * give chosen dates their own price or minimum stay, and the list of nights on
 * which rooms are closed for sale. Loaded only when its tab is opened.
 *
 * The calendar follows components/block-date-calendar.tsx (month grid, tap to
 * select) but draws its own cells, because each day also shows its own price.
 */
import { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronLeft, ChevronRight, Lock, Trash2 } from 'lucide-react';
import CustomSelect from '@/components/custom-select';
import { HOTEL_LIMITS } from '@/lib/hotel-constants';
import type { HotelDatePrice, HotelDetail, HotelRoomBlock, HotelRoomType } from '@/lib/hotel-types';
import { cn } from '@/lib/utils';
import {
  BLANK_BLOCK,
  DATE_TOO_FAR,
  addDays,
  blockStarted,
  cellState,
  datePriceForm,
  datePriceTyped,
  datePriceValues,
  isClearedBox,
  monthCells,
  monthRange,
  nightsBetween,
  qatarToday,
  toggleDates,
  validateBlock,
  type BlockForm,
  type CellState,
  type DatePriceValues,
} from './hotel-calendar';
import type { Errors } from './hotel-form';
import { Btn, Card, Field, NumInput, byLang, chipCls, inputCls, money, mutedCls, useHotel } from './hotel-ui';

const navBtn =
  'flex h-11 w-11 items-center justify-center rounded-xl text-gray-500 dark:text-slate-400 hover:bg-gray-100 dark:hover:bg-slate-800 disabled:opacity-30 disabled:cursor-not-allowed cursor-pointer';
const NO_BLOCKS: HotelRoomBlock[] = [];
const BOXES = ['refundable', 'nonRefundable', 'minNights'] as const;

export default function HotelPrices({ hotel }: { hotel: HotelDetail }) {
  const { tt, lang } = useHotel();
  const rooms = hotel.roomTypes;
  const [roomId, setRoomId] = useState(rooms[0]?.id ?? '');
  const room = rooms.find((r) => r.id === roomId) ?? rooms[0];

  if (!room) {
    return (
      <Card title={tt('prices.title')}>
        <p className={mutedCls}>{tt('prices.noRooms')}</p>
      </Card>
    );
  }
  return (
    <div className="space-y-4">
      {rooms.length > 1 && (
        <Field label={tt('prices.room')}>
          <CustomSelect
            required
            className="[&>button]:min-h-11 sm:max-w-sm"
            options={rooms.map((r) => ({ value: r.id, label: byLang(lang, r.nameEn, r.nameAr) }))}
            value={room.id}
            onChange={setRoomId}
          />
        </Field>
      )}
      {/* A new key per room type starts with an empty selection and empty boxes. */}
      <RoomPrices key={room.id} room={room} />
    </div>
  );
}

/**
 * Shown in place of data that could not be loaded. An empty calendar or
 * "No closed dates." would read as "nothing is set", which may not be true.
 */
function LoadFailed({ busy, onRetry }: { busy: boolean; onRetry: () => void }) {
  const { tt } = useHotel();
  return (
    <div role="alert" className="rounded-xl bg-red-50 dark:bg-red-900/20 p-3">
      <p className="text-sm text-red-700 dark:text-red-300">{tt('loadFailed')}</p>
      <Btn className="mt-3" busy={busy} onClick={onRetry}>
        {tt('retry')}
      </Btn>
    </div>
  );
}

function RoomPrices({ room }: { room: HotelRoomType }) {
  const { tt, lang, mode, api, hotelId, currency, fail, done, setDirty } = useHotel();
  const qc = useQueryClient();
  const locale = lang === 'ar' ? 'ar-u-nu-latn' : 'en-US';
  const showDate = (date: string, withYear = true) =>
    new Date(`${date}T00:00:00.000Z`).toLocaleDateString(locale, {
      weekday: 'short',
      day: 'numeric',
      month: 'short',
      ...(withYear && { year: 'numeric' }),
      timeZone: 'UTC',
    });

  // Read on every render, not once: a page left open past midnight in Qatar
  // moves on to the new day with the next tap, as the server already has.
  const today = qatarToday();
  const last = addDays(today, HOTEL_LIMITS.maxDaysAhead);
  const [view, setView] = useState(() => ({ y: Number(today.slice(0, 4)), m: Number(today.slice(5, 7)) - 1 }));
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  // `form` is what the boxes hold now, `start` what the screen put into them.
  const [form, setForm] = useState(datePriceForm);
  const [start, setStart] = useState(form);
  const [errors, setErrors] = useState<Errors>({});
  const fill = (row?: HotelDatePrice) => {
    const next = datePriceForm(row);
    setForm(next);
    setStart(next);
  };

  const range = monthRange(view.y, view.m, today, last);
  const pricesKey = ['hotel-date-prices', mode, room.id];
  const pricesQ = useQuery({
    queryKey: [...pricesKey, view.y, view.m],
    queryFn: () => api.datePrices(hotelId, room.id, range!.from, range!.to),
    enabled: !!range,
  });
  const blocksKey = ['hotel-blocks', mode, room.id];
  const blocksQ = useQuery({ queryKey: blocksKey, queryFn: () => api.blocks(hotelId, room.id) });
  const rows = pricesQ.data;
  const blocks = blocksQ.data ?? NO_BLOCKS;
  // Without the closed dates the calendar would show closed nights as open, so either failure hides it.
  const failed = pricesQ.isError || blocksQ.isError;
  const retry = () => {
    if (pricesQ.isError) pricesQ.refetch();
    if (blocksQ.isError) blocksQ.refetch();
  };

  const prices = useMemo(() => new Map<string, HotelDatePrice>((rows ?? []).map((r) => [r.date, r])), [rows]);
  const cells = useMemo(() => monthCells(view.y, view.m), [view]);
  const open = (date: string | null): date is string => !!date && date >= today && date <= last;

  const tap = (dates: string[]) => {
    const next = toggleDates(selected, dates);
    // More dates than one save takes: keep the selection and say why.
    if (!next) return setErrors({ form: ['tooManyDates', { max: HOTEL_LIMITS.maxDatesPerRequest }] });
    setSelected(next);
    setErrors({});
    // One date: start from its own values. Several: keep what was typed.
    if (next.size === 1) fill(prices.get([...next][0]));
    else if (next.size === 0) fill();
  };

  const save = useMutation({
    mutationFn: (values: DatePriceValues) => api.setDatePrices(hotelId, room.id, { dates: [...selected].sort(), ...values }),
    onSuccess: () => {
      // The selection can span several months, so every loaded month is read again.
      qc.invalidateQueries({ queryKey: pricesKey });
      setSelected(new Set());
      fill();
      done('saved');
    },
    onError: fail,
  });
  const only = selected.size === 1 ? [...selected][0] : null;
  // Only with one date selected can an emptied box mean "back to the usual value":
  // then the boxes started with that date's own values.
  const own = only ? start : undefined;
  const submit = () => {
    const result = datePriceValues(form, own);
    setErrors(result.errors);
    if (!Object.keys(result.errors).length) save.mutate(result.values);
  };
  // Back to the usual price: null clears a value. A price is only cleared for a rate the room type has.
  const clear = () =>
    save.mutate({
      minNights: null,
      ...(room.rates.refundable && { refundablePrice: null }),
      ...(room.rates.nonRefundable && { nonRefundablePrice: null }),
    });

  // Typed prices and a started closed-dates form are unsaved input: the editor asks before they are lost.
  const [closing, setClosing] = useState(false);
  const unsaved = datePriceTyped(form, start) || closing;
  useEffect(() => {
    setDirty('prices', unsaved);
    return () => setDirty('prices', false);
  }, [unsaved, setDirty]);

  const shift = (step: -1 | 1) => {
    const d = new Date(Date.UTC(view.y, view.m + step, 1));
    setView({ y: d.getUTCFullYear(), m: d.getUTCMonth() });
  };
  const monthKey = (ymd: string) => ymd.slice(0, 7);
  const viewKey = `${view.y}-${String(view.m + 1).padStart(2, '0')}`;
  // Arabic has no short day names, and the full ones do not fit a column on a phone.
  const weekday = new Intl.DateTimeFormat(locale, { weekday: lang === 'ar' ? 'narrow' : 'short', timeZone: 'UTC' });
  const weekdayLong = new Intl.DateTimeFormat(locale, { weekday: 'long', timeZone: 'UTC' });
  const fullDate = new Intl.DateTimeFormat(locale, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
  // What a screen reader says for a day: the whole date, then what the cell shows (own price, closed rooms).
  const dayName = (date: string, s: CellState) =>
    [
      fullDate.format(new Date(`${date}T00:00:00.000Z`)),
      s.label,
      s.closed === 'all' ? tt('prices.legendClosed') : s.closed === 'some' ? tt('prices.legendSome') : '',
    ]
      .filter(Boolean)
      .join(tt('listJoin'));
  // By language, not by the page direction: the admin side is left to right inside a page that may not be.
  const arrow = cn('h-5 w-5', lang === 'ar' && '-scale-x-100');

  const priceBox = (kind: 'refundable' | 'nonRefundable') => {
    const rate = room.rates[kind];
    if (!rate) return null;
    const usual = money(rate.pricePerNight);
    // An emptied box of the one selected date says where its price goes and shows that price in grey.
    const cleared = isClearedBox(form, own, kind);
    return (
      <Field label={tt(`rooms.${kind}`)} hint={cleared ? tt('prices.reset') : tt('prices.usual', { price: usual, currency })} error={errors[kind]}>
        <NumInput
          money
          value={form[kind]}
          onChange={(v) => setForm({ ...form, [kind]: v })}
          bad={!!errors[kind]}
          suffix={currency}
          placeholder={cleared ? usual : undefined}
        />
      </Field>
    );
  };

  return (
    <>
      <Card title={tt('prices.title')} hint={tt('prices.hint')}>
        <div className="sm:max-w-md">
          <div className="mb-2 flex items-center justify-between">
            <button type="button" className={navBtn} aria-label={tt('prices.prevMonth')} disabled={viewKey <= monthKey(today)} onClick={() => shift(-1)}>
              <ChevronLeft className={arrow} />
            </button>
            <span className="text-sm font-semibold text-gray-900 dark:text-white">
              {new Date(Date.UTC(view.y, view.m, 1)).toLocaleDateString(locale, { month: 'long', year: 'numeric', timeZone: 'UTC' })}
            </span>
            <button type="button" className={navBtn} aria-label={tt('prices.nextMonth')} disabled={viewKey >= monthKey(last)} onClick={() => shift(1)}>
              <ChevronRight className={arrow} />
            </button>
          </div>

          {failed ? (
            <LoadFailed busy={pricesQ.isFetching || blocksQ.isFetching} onRetry={retry} />
          ) : (
            <>
              {/* Tapping a weekday selects that whole column, for example every Friday of the month. */}
              <div className="grid grid-cols-7 gap-0.5">
                {Array.from({ length: 7 }, (_, col) => {
                  // 1 January 2023 was a Sunday.
                  const day = new Date(Date.UTC(2023, 0, 1 + col));
                  return (
                    <button
                      key={col}
                      type="button"
                      aria-label={weekdayLong.format(day)}
                      onClick={() => tap(cells.filter((d, i) => i % 7 === col && open(d)) as string[])}
                      className="h-11 rounded-lg text-xs font-medium text-gray-500 dark:text-slate-400 hover:bg-[#1d4f35]/10 cursor-pointer"
                    >
                      {weekday.format(day)}
                    </button>
                  );
                })}
                {cells.map((date, i) => {
                  if (!date) return <span key={i} />;
                  const s = cellState(date, { today, last, selected, prices, blocks, totalRooms: room.totalRooms });
                  return (
                    <button
                      key={date}
                      type="button"
                      disabled={s.disabled}
                      aria-pressed={s.selected}
                      aria-label={dayName(date, s)}
                      onClick={() => tap([date])}
                      className={cn(
                        'relative flex h-12 flex-col items-center justify-center rounded-lg text-sm tabular-nums transition-colors',
                        s.disabled
                          ? 'text-gray-300 dark:text-slate-700 cursor-not-allowed'
                          : s.selected
                            ? 'bg-[#1d4f35] text-white cursor-pointer'
                            : s.closed === 'all'
                              ? 'bg-rose-500/10 text-rose-600 dark:text-rose-400 cursor-pointer'
                              : s.own
                                ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 cursor-pointer'
                                : 'text-gray-900 dark:text-white hover:bg-gray-100 dark:hover:bg-slate-800 cursor-pointer',
                      )}
                    >
                      <span className="font-semibold leading-none">{Number(date.slice(8))}</span>
                      <span dir="ltr" className="mt-1 flex h-2.5 items-center text-[9px] font-bold leading-none">
                        {s.closed === 'all' ? <Lock className="h-2.5 w-2.5" /> : s.label}
                      </span>
                      {s.closed === 'some' && <span className="absolute end-1 top-1 h-1.5 w-1.5 rounded-full bg-rose-500" />}
                    </button>
                  );
                })}
              </div>

              <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-gray-500 dark:text-slate-400">
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-2.5 w-2.5 rounded bg-emerald-500/40" />
                  {tt('prices.legendOwn')}
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <Lock className="h-2.5 w-2.5 text-rose-500" />
                  {tt('prices.legendClosed')}
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-1.5 w-1.5 rounded-full bg-rose-500" />
                  {tt('prices.legendSome')}
                </span>
              </div>
            </>
          )}
        </div>

        {selected.size === 0 ? (
          !failed && <p className={cn(mutedCls, 'mt-4')}>{tt('prices.tapHint')}</p>
        ) : (
          <div className="mt-4 space-y-3 rounded-xl border border-stone-200 dark:border-slate-700 bg-stone-50 dark:bg-slate-800/50 p-3">
            <div className="flex items-center justify-between gap-2">
              <p className="text-sm font-semibold text-gray-900 dark:text-white">
                {only ? showDate(only) : tt('prices.selected', { count: selected.size })}
              </p>
              <button type="button" onClick={() => tap([...selected])} className="min-h-11 px-2 text-sm font-medium text-[#1d4f35] dark:text-emerald-400 underline cursor-pointer">
                {tt('prices.unselect')}
              </button>
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              {priceBox('refundable')}
              {priceBox('nonRefundable')}
              <Field label={tt('rooms.minNights')} hint={tt('prices.usualNights', { count: room.minNights })} error={errors.minNights}>
                <NumInput
                  value={form.minNights}
                  onChange={(minNights) => setForm({ ...form, minNights })}
                  bad={!!errors.minNights}
                  maxLength={2}
                  placeholder={isClearedBox(form, own, 'minNights') ? String(room.minNights) : undefined}
                />
              </Field>
            </div>
            {/* An emptied box that held this date's own value goes back to the usual one; any other empty box is left alone. */}
            <p className="text-xs text-gray-500 dark:text-slate-400">
              {tt(BOXES.some((box) => isClearedBox(form, own, box)) ? 'prices.emptyUsual' : 'prices.emptyKeeps')}
            </p>
            {errors.form && <p className="text-xs text-red-500">{tt(`form.${errors.form[0]}`, errors.form[1])}</p>}
            <div className="flex flex-wrap gap-2">
              <Btn kind="primary" busy={save.isPending} onClick={submit}>
                {tt('prices.save')}
              </Btn>
              <Btn disabled={save.isPending} onClick={clear}>
                {tt('prices.reset')}
              </Btn>
            </div>
          </div>
        )}
      </Card>

      <ClosedDates
        room={room}
        blocks={blocksQ.data}
        failed={blocksQ.isError}
        retrying={blocksQ.isFetching}
        onRetry={retry}
        today={today}
        last={last}
        showDate={showDate}
        onChange={() => qc.invalidateQueries({ queryKey: blocksKey })}
        onStarted={setClosing}
      />
    </>
  );
}

// The phone's own date picker, as on the coupons page. min-w-0 lets the box shrink to its column on iOS.
const dateCls = (bad: boolean) => cn(inputCls(bad), 'block min-w-0');

function ClosedDates({
  room,
  blocks,
  failed,
  retrying,
  onRetry,
  today,
  last,
  showDate,
  onChange,
  onStarted,
}: {
  room: HotelRoomType;
  /** Not there yet while the list loads. */
  blocks: HotelRoomBlock[] | undefined;
  failed: boolean;
  retrying: boolean;
  onRetry: () => void;
  today: string;
  last: string;
  showDate: (date: string, withYear?: boolean) => string;
  onChange: () => void;
  /** Told whenever the form goes from empty to started or back. */
  onStarted: (started: boolean) => void;
}) {
  const { tt, api, hotelId, fail, done } = useHotel();
  const [form, setForm] = useState(BLANK_BLOCK);
  const [errors, setErrors] = useState<Errors>({});
  const set = (patch: Partial<BlockForm>) => {
    setForm((f) => ({ ...f, ...patch }));
    setErrors({});
  };
  const started = blockStarted(form);
  useEffect(() => {
    onStarted(started);
  }, [started, onStarted]);

  const add = useMutation({
    mutationFn: () =>
      api.addBlock(hotelId, room.id, {
        startDate: form.startDate,
        endDate: form.endDate,
        rooms: form.allRooms ? null : Number(form.rooms),
        ...(form.note.trim() && { note: form.note.trim() }),
      }),
    onSuccess: () => {
      setForm(BLANK_BLOCK);
      onChange();
      done('prices.closedAdded');
    },
    onError: fail,
  });
  const remove = useMutation({
    mutationFn: (blockId: string) => api.removeBlock(hotelId, room.id, blockId),
    onSuccess: () => {
      onChange();
      done('prices.closedRemoved');
    },
    onError: fail,
  });
  const submit = () => {
    const found = validateBlock(form, room.totalRooms, today, last);
    setErrors(found);
    if (!Object.keys(found).length) add.mutate();
  };
  // The one mistake whose text is not under form (see DATE_TOO_FAR), so Field cannot print it.
  const endTooFar = errors.endDate?.[0] === DATE_TOO_FAR;

  const upcoming = [...(blocks ?? [])].sort((a, b) => a.startDate.localeCompare(b.startDate));
  return (
    <Card title={tt('prices.closedTitle')} hint={tt('prices.closedHint')}>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <Field label={tt('prices.firstNight')} required error={errors.startDate}>
          <input
            type="date"
            value={form.startDate}
            onChange={(e) => {
              const startDate = e.target.value;
              set({ startDate, ...(form.endDate && form.endDate < startDate ? { endDate: startDate } : {}) });
            }}
            min={today}
            max={last}
            className={dateCls(!!errors.startDate)}
          />
        </Field>
        <Field label={tt('prices.lastNight')} hint={tt('prices.lastNightHint')} required error={endTooFar ? undefined : errors.endDate}>
          <input
            type="date"
            value={form.endDate}
            onChange={(e) => set({ endDate: e.target.value })}
            min={form.startDate || today}
            max={last}
            className={dateCls(!!errors.endDate)}
          />
          {endTooFar && <p className="mt-1 text-xs text-red-500">{tt('errors.DATE_TOO_FAR')}</p>}
        </Field>
        <Field label={tt('prices.whichRooms')} error={errors.rooms}>
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" aria-pressed={form.allRooms} onClick={() => set({ allRooms: true })} className={chipCls(form.allRooms)}>
              {tt('prices.allRooms')}
            </button>
            <button type="button" aria-pressed={!form.allRooms} onClick={() => set({ allRooms: false })} className={chipCls(!form.allRooms)}>
              {tt('prices.someRooms')}
            </button>
            {!form.allRooms && (
              <div className="w-28">
                <NumInput
                  value={form.rooms}
                  onChange={(rooms) => set({ rooms })}
                  bad={!!errors.rooms}
                  maxLength={4}
                  aria-label={tt('prices.someRooms')}
                  placeholder={tt('prices.ofRooms', { count: room.totalRooms })}
                />
              </div>
            )}
          </div>
        </Field>
        <Field label={tt('prices.note')}>
          <input value={form.note} onChange={(e) => set({ note: e.target.value })} maxLength={200} className={inputCls()} placeholder={tt('prices.notePlaceholder')} />
        </Field>
      </div>
      <div className="mt-4 flex flex-wrap gap-2">
        <Btn kind="primary" busy={add.isPending} onClick={submit}>
          {tt('prices.close')}
        </Btn>
        {/* A started form counts as unsaved input, so there is a way to drop it. */}
        {started && (
          <Btn disabled={add.isPending} onClick={() => set(BLANK_BLOCK)}>
            {tt('discard')}
          </Btn>
        )}
      </div>

      <h3 className="mt-6 mb-2 text-sm font-semibold text-gray-900 dark:text-white">{tt('prices.upcoming')}</h3>
      {failed ? (
        <LoadFailed busy={retrying} onRetry={onRetry} />
      ) : !blocks ? (
        <div className="h-11 w-full jadwal-skeleton rounded-xl" aria-busy="true" />
      ) : upcoming.length === 0 ? (
        <p className={mutedCls}>{tt('prices.noClosed')}</p>
      ) : (
        <ul className="divide-y divide-gray-100 dark:divide-slate-800">
          {upcoming.map((b) => (
            <li key={b.id} className="flex items-center gap-3 py-2">
              <div className="min-w-0 flex-1 text-sm">
                <p className="font-medium text-gray-900 dark:text-white">
                  {b.startDate === b.endDate ? showDate(b.startDate) : `${showDate(b.startDate, false)} – ${showDate(b.endDate)}`}
                </p>
                <p className="text-gray-500 dark:text-slate-400">
                  {tt('prices.nights', { count: nightsBetween(b.startDate, b.endDate) })} ·{' '}
                  {b.rooms == null ? tt('prices.allRooms') : tt('rooms.count', { count: b.rooms })}
                  {b.note ? ` · ${b.note}` : ''}
                </p>
              </div>
              <button
                type="button"
                aria-label={tt('prices.reopen')}
                title={tt('prices.reopen')}
                disabled={remove.isPending}
                onClick={() => remove.mutate(b.id)}
                className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-gray-500 hover:bg-red-50 hover:text-red-600 dark:text-slate-400 dark:hover:bg-red-900/20 disabled:opacity-50 cursor-pointer"
              >
                <Trash2 className="h-4 w-4" />
              </button>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
