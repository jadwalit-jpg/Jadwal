'use client';

/**
 * Small building blocks shared by the hotel editor screens, plus the context
 * that tells every part which side it runs on (vendor or admin), which
 * language to print and which API routes to call.
 */
import { createContext, useContext, useEffect, useId, useState, type ReactNode } from 'react';
// CircleCheckBig, not CheckCircle2: the map picker's chunk carries that one, and
// having it here too makes the build write a second copy of that chunk.
import { Circle, CircleCheckBig, Loader2, Star } from 'lucide-react';
import { useCookieConsent } from '@/context/cookie-consent';
import { cn } from '@/lib/utils';
import type { HotelDetail, HotelMissing, HotelStatus } from '@/lib/hotel-types';
import type { HotelApi } from './hotel-api';
import { cleanNumber, type EditorMode, type FieldError } from './hotel-form';

/** Translator for keys under vendor.hotels. */
export type TT = (key: string, options?: Record<string, unknown>) => string;

/** The parts of the editor that can hold unsaved changes. */
export type DirtyPart = 'details' | 'room' | 'prices' | 'admin';

export interface HotelCtx {
  mode: EditorMode;
  /** Always 'en' on the admin side. */
  lang: 'en' | 'ar';
  tt: TT;
  api: HotelApi;
  hotelId: string;
  currency: string;
  /** Toast the right message for a failed call. */
  fail: (err: unknown) => void;
  /** Toast a success message (a key under vendor.hotels). */
  done: (key: string) => void;
  /** Load the hotel again after a change. */
  reload: () => void;
  /** Put a hotel the server just returned on screen without another request. */
  setHotel: (hotel: HotelDetail) => void;
  /** Tell the editor that a part has unsaved changes. */
  setDirty: (part: DirtyPart, dirty: boolean) => void;
}

const Ctx = createContext<HotelCtx | null>(null);
export const HotelProvider = Ctx.Provider;

export function useHotel(): HotelCtx {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error('useHotel must be used inside HotelEditor');
  return ctx;
}

/** The Arabic text when the screen is in Arabic and one was written, else the English one. */
export const byLang = (lang: string, en: string, ar?: string | null) => (lang === 'ar' && ar?.trim() ? ar : en);

/**
 * A price for reading: "12,500" or "540.50". Whole amounts have no decimals,
 * all others have two. Where the currency goes is left to the translation.
 * Never used for what is typed into a box or sent to the server.
 */
export function money(value: string | number): string {
  const n = Number(value);
  const digits = Number.isInteger(n) ? 0 : 2;
  return n.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits });
}

/** After a failed check: bring the first field with an error into view (it may be far up on a phone). */
export function showFirstError() {
  requestAnimationFrame(() => {
    // Fields on a tab that is not open are in the page but not on screen: skip them.
    const fields = Array.from(document.querySelectorAll<HTMLElement>('[data-invalid]'));
    fields.find((el) => el.offsetParent !== null)?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  });
}

// ─── Classes ─────────────────────────────────────────────────

export const cardCls = 'bg-white dark:bg-slate-900 border border-gray-200 dark:border-slate-800 rounded-2xl p-4 sm:p-6';
export const mutedCls = 'text-sm text-gray-500 dark:text-slate-400';

// 16 px text on phones: iOS zooms the page when a smaller input gets focus.
export const inputCls = (bad?: boolean) =>
  cn(
    'w-full min-h-11 px-3.5 py-2.5 bg-white dark:bg-slate-800 border rounded-xl text-base sm:text-sm text-gray-900 dark:text-white placeholder:text-gray-400 dark:placeholder:text-slate-500 focus:outline-none focus:ring-2 transition-colors',
    bad
      ? 'border-red-400 focus:ring-red-400/20'
      : 'border-gray-200 dark:border-slate-700 focus:ring-[#1d4f35]/20 focus:border-[#1d4f35]/50',
  );

/** A pill that is on or off: amenities, the cancellation choices, the room type picker. */
export const chipCls = (on: boolean) =>
  cn(
    'inline-flex min-h-11 items-center px-4 rounded-full border text-sm font-medium transition-colors cursor-pointer',
    on
      ? 'bg-[#1d4f35] border-[#1d4f35] text-white'
      : 'bg-stone-100 dark:bg-slate-800 border-stone-200 dark:border-slate-700 text-gray-700 dark:text-slate-300 hover:border-[#1d4f35]/40',
  );

const BTN = {
  primary: 'bg-[#1d4f35] hover:bg-[#164030] text-white',
  outline: 'border border-gray-300 dark:border-slate-700 text-gray-700 dark:text-slate-200 hover:bg-gray-50 dark:hover:bg-slate-800',
  danger: 'bg-red-600 hover:bg-red-500 text-white',
  dangerOutline: 'border border-red-200 dark:border-red-900/60 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-900/20',
};

export function Btn({
  kind = 'outline',
  busy,
  className,
  children,
  ...rest
}: React.ButtonHTMLAttributes<HTMLButtonElement> & { kind?: keyof typeof BTN; busy?: boolean }) {
  return (
    <button
      type="button"
      {...rest}
      disabled={rest.disabled || busy}
      className={cn(
        'inline-flex min-h-11 items-center justify-center gap-2 px-4 rounded-xl text-sm font-semibold transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed',
        BTN[kind],
        className,
      )}
    >
      {busy && <Loader2 className="h-4 w-4 animate-spin" />}
      {children}
    </button>
  );
}

// ─── Layout ──────────────────────────────────────────────────

export function Card({ title, hint, action, children }: { title?: string; hint?: string; action?: ReactNode; children: ReactNode }) {
  return (
    <section className={cardCls}>
      {(title || action) && (
        <div className="flex items-start justify-between gap-3 mb-4">
          <div className="min-w-0">
            <h2 className="text-lg font-bold text-gray-900 dark:text-white">{title}</h2>
            {hint && <p className={cn(mutedCls, 'mt-0.5')}>{hint}</p>}
          </div>
          {action}
        </div>
      )}
      {children}
    </section>
  );
}

export function Field({
  label,
  hint,
  error,
  required,
  className,
  children,
}: {
  label: string;
  hint?: string;
  error?: FieldError;
  required?: boolean;
  className?: string;
  children: ReactNode;
}) {
  const { tt } = useHotel();
  const id = useId();
  const texts = [hint && `${id}-hint`, error && `${id}-error`].filter(Boolean).join(' ');
  return (
    // The control can be a plain box or one of the shared pickers, so the
    // group around it carries the label, the hint and the error for screen readers.
    <div
      role="group"
      aria-labelledby={`${id}-label`}
      aria-describedby={texts || undefined}
      className={className}
      data-invalid={error ? '' : undefined}
    >
      <label id={`${id}-label`} className="block text-sm font-medium text-gray-700 dark:text-slate-300 mb-1.5">
        {label} {required && <span className="text-red-500">*</span>}
      </label>
      {children}
      {hint && (
        <p id={`${id}-hint`} className="text-xs text-gray-500 dark:text-slate-400 mt-1">
          {hint}
        </p>
      )}
      {error && (
        <p id={`${id}-error`} className="text-xs text-red-500 mt-1">
          {tt(`form.${error[0]}`, error[1])}
        </p>
      )}
    </div>
  );
}

/** A number box that opens the numeric keyboard and accepts Arabic digits. */
export function NumInput({
  value,
  onChange,
  money: isMoney,
  bad,
  suffix,
  ...rest
}: Omit<React.InputHTMLAttributes<HTMLInputElement>, 'onChange' | 'value'> & {
  value: string;
  onChange: (value: string) => void;
  money?: boolean;
  bad?: boolean;
  suffix?: string;
}) {
  return (
    <div className="relative">
      <input
        {...rest}
        type="text"
        inputMode={isMoney ? 'decimal' : 'numeric'}
        autoComplete="off"
        value={value}
        onChange={(e) => onChange(cleanNumber(e.target.value, !!isMoney))}
        className={cn(inputCls(bad), suffix && 'pe-14')}
      />
      {suffix && (
        <span className="pointer-events-none absolute inset-y-0 end-3.5 flex items-center text-xs text-gray-400 dark:text-slate-500">
          {suffix}
        </span>
      )}
    </div>
  );
}

/** An on/off switch with its label. The whole row is the tap target. */
export function Toggle({
  checked,
  onChange,
  label,
  hint,
  disabled,
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label: string;
  hint?: string;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className="flex w-full min-h-11 items-center gap-3 text-start cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
    >
      {/* The knob sits at the start or the end of the track, so it follows the reading direction by itself. */}
      <span
        className={cn(
          'flex h-6 w-11 shrink-0 items-center rounded-full p-1 transition-colors',
          checked ? 'justify-end bg-[#1d4f35]' : 'justify-start bg-gray-300 dark:bg-slate-600',
        )}
      >
        <span className="h-4 w-4 rounded-full bg-white shadow-sm" />
      </span>
      <span className="min-w-0">
        <span className="block text-sm font-medium text-gray-800 dark:text-slate-200">{label}</span>
        {hint && <span className="block text-xs text-gray-500 dark:text-slate-400">{hint}</span>}
      </span>
    </button>
  );
}

const STATUS_CLS: Record<HotelStatus, string> = {
  PENDING: 'bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-400',
  ACTIVE: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-400',
  INACTIVE: 'bg-gray-100 text-gray-600 dark:bg-slate-800 dark:text-slate-400',
  BLOCKED: 'bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-400',
};

/** `tt` is passed in because the vendor list page shows badges outside the editor. */
export function StatusBadge({ status, tt, room }: { status: HotelStatus; tt: TT; room?: boolean }) {
  return (
    <span className={cn('inline-flex shrink-0 items-center px-2.5 py-1 rounded-lg text-xs font-medium', STATUS_CLS[status] ?? STATUS_CLS.PENDING)}>
      {tt(room ? `roomStatus.${status}` : `status.${status}`, { defaultValue: status })}
    </span>
  );
}

/** Star rating. Read only without `onChange`; with it, tapping the current star again clears the rating. */
export function Stars({ value, onChange, label }: { value: number | null; onChange?: (value: number | null) => void; label: string }) {
  if (!onChange) {
    if (!value) return null;
    return (
      <span className="inline-flex items-center gap-0.5" role="img" aria-label={`${label}: ${value}`}>
        {Array.from({ length: value }, (_, i) => (
          <Star key={i} className="h-4 w-4 fill-amber-400 text-amber-400" />
        ))}
      </span>
    );
  }
  return (
    <div className="flex" role="group" aria-label={label}>
      {[1, 2, 3, 4, 5].map((n) => (
        <button
          key={n}
          type="button"
          aria-label={String(n)}
          aria-pressed={value === n}
          onClick={() => onChange(value === n ? null : n)}
          className="flex h-11 w-11 items-center justify-center cursor-pointer"
        >
          <Star className={cn('h-7 w-7', value && n <= value ? 'fill-amber-400 text-amber-400' : 'text-gray-300 dark:text-slate-600')} />
        </button>
      ))}
    </div>
  );
}

const GO_LIVE: HotelMissing[] = ['STARS', 'DESCRIPTION', 'ADDRESS', 'PHOTO', 'ROOM_TYPE'];

/** What the hotel still needs before it can go live. With `all`, the points that are done are listed too. */
export function GoLive({ missing, all }: { missing: HotelMissing[]; all?: boolean }) {
  const { tt } = useHotel();
  return (
    <ul className="space-y-1.5">
      {GO_LIVE.filter((point) => all || missing.includes(point)).map((point) => (
        <li key={point} className="flex items-start gap-2 text-sm text-gray-700 dark:text-slate-300">
          {missing.includes(point) ? (
            <Circle className="mt-0.5 h-4 w-4 shrink-0 text-amber-500" />
          ) : (
            <CircleCheckBig className="mt-0.5 h-4 w-4 shrink-0 text-emerald-500" />
          )}
          {tt(`missing.${point}`)}
        </li>
      ))}
    </ul>
  );
}

// ─── Dialogs and bars ────────────────────────────────────────

/**
 * A yes/no question in a small window. With `reason`, the answer needs a
 * written reason (refusing a hotel or a room type).
 */
export function Confirm({
  title,
  body,
  yes,
  danger,
  reason,
  reasonMax = 500,
  busy,
  onYes,
  onClose,
}: {
  title: string;
  body?: string;
  yes: string;
  danger?: boolean;
  reason?: boolean;
  /** Longest reason that can be typed. A hotel's refusal allows 300, a room type's 500. */
  reasonMax?: number;
  busy?: boolean;
  onYes: (reason: string) => void;
  onClose: () => void;
}) {
  const { tt } = useHotel();
  const [text, setText] = useState('');
  // Escape answers like Cancel, wherever the focus is.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm p-4" role="dialog" aria-modal="true" aria-label={title}>
      <div className="w-full max-w-sm rounded-2xl bg-white dark:bg-slate-900 p-5 shadow-2xl">
        <h3 className="text-lg font-bold text-gray-900 dark:text-white">{title}</h3>
        {body && <p className={cn(mutedCls, 'mt-2')}>{body}</p>}
        {reason && (
          <textarea
            value={text}
            onChange={(e) => setText(e.target.value)}
            maxLength={reasonMax}
            rows={3}
            autoFocus
            placeholder={tt('reasonPlaceholder')}
            className={cn(inputCls(), 'mt-3 resize-none')}
          />
        )}
        <div className="mt-5 flex justify-end gap-3">
          {/* Without a reason box the focus starts on Cancel, so Enter never confirms by accident. */}
          <Btn onClick={onClose} autoFocus={!reason}>
            {tt('cancel')}
          </Btn>
          <Btn kind={danger ? 'danger' : 'primary'} busy={busy} disabled={reason && !text.trim()} onClick={() => onYes(text.trim())}>
            {yes}
          </Btn>
        </div>
      </div>
    </div>
  );
}

const BANNER_ROOM = 224;

/**
 * How much room, in px, the cookie banner takes at the bottom of the screen.
 * 0 while it is closed. The banner lies above everything else, so until a new
 * visitor answers it the save buttons must sit higher than it.
 */
export function useCookieBannerRoom(): number {
  const { bannerOpen } = useCookieConsent();
  const [room, setRoom] = useState(0);
  useEffect(() => {
    if (!bannerOpen) return;
    const measure = () => {
      // The banner is the only dialog on the site that is also a live region.
      const banner = document.querySelector<HTMLElement>('[role="dialog"][aria-live="polite"]');
      // Not found (its markup changed): assume a tall banner, as on a phone.
      if (!banner) return setRoom(BANNER_ROOM);
      const gap = parseFloat(getComputedStyle(banner).bottom) || 0;
      setRoom(Math.ceil(banner.offsetHeight + gap));
    };
    measure();
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, [bannerOpen]);
  return bannerOpen ? room : 0;
}

/**
 * Save buttons that float at the bottom of the screen. They sit at the end
 * side of the page, clear of the sidebar, and above the corner where toasts
 * show. The editor keeps empty space under its last field (see HotelEditor),
 * so they never hide one.
 *
 * `wait` is a reason why saving is not possible right now. It is shown on
 * every screen size; `note` is left out on phones.
 */
export function SaveBar({ note, wait, children }: { note?: string; wait?: string; children: ReactNode }) {
  const { mode } = useHotel();
  const bannerRoom = useCookieBannerRoom();
  // The admin editor is always left to right, but the page around it follows
  // the admin's own language. The bar is placed by the page: on a right-to-left
  // page its end side is the left, away from the sidebar on the right.
  const pageDir = typeof document === 'undefined' ? '' : document.documentElement.dir;
  return (
    <div
      dir={pageDir || undefined}
      style={bannerRoom ? { bottom: bannerRoom + 12 } : undefined}
      className="fixed z-20 end-4 max-sm:start-4 bottom-[max(5rem,env(safe-area-inset-bottom))] rounded-2xl border border-gray-200 dark:border-slate-700 bg-white/95 dark:bg-slate-900/95 backdrop-blur p-2 shadow-xl"
    >
      <div dir={mode === 'admin' ? 'ltr' : undefined} className="flex flex-wrap items-center justify-end gap-x-3 gap-y-1">
        {wait ? (
          <p role="status" className="px-2 text-sm text-amber-600 dark:text-amber-400 max-sm:w-full">
            {wait}
          </p>
        ) : (
          note && <p className={cn(mutedCls, 'px-2 max-sm:hidden')}>{note}</p>
        )}
        {children}
      </div>
    </div>
  );
}
