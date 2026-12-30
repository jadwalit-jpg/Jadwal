'use client';

import { LocaleLink as Link } from '@/components/locale-link';
import { useParams, useRouter, useSearchParams } from 'next/navigation';
import { useState, useMemo, useCallback, useEffect, useRef } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { motion, AnimatePresence } from 'framer-motion';
import {
  Award,
  Calendar,
  ChevronLeft,
  ChevronRight,
  Clock,
  Gift,
  MapPin,
  User,
  X,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import api from '@/lib/api';
import { getApiError } from '@/lib/api-error';
import { sanitizeObject } from '@/lib/validation';
import { fbTrack } from '@/lib/fb-pixel';
import { trackEvent } from '@/lib/track';
import { localized } from '@/lib/localize';
import { currencyLabel, formatAmount, formatMoney } from '@/lib/money';
import { dateLocale } from '@/lib/date-locale';
import { localePath } from '@/lib/locale-path';
import { useAuth } from '@/context/auth-context';
import { useGeo } from '@/context/geo-context';
import TermsAcceptModal from '@/components/terms-accept-modal';
import { useToast } from '@/components/toast';
import { BookingPhoneModal } from '@/components/booking-phone-modal';
import Navbar from '@/components/navbar';
import Footer from '@/components/footer';
import { BookActivityPageSkeleton } from '@/components/ui/skeletons';
import BookingCalendar, { type CalendarDay } from '@/components/booking-calendar';
import { HourRangePicker } from '@/components/hour-range-picker';
import { Button, Stepper } from '@/components/ui';
import {
  chargedGuests,
  dailyBaseCents,
  dailyGuestTypesBaseCents,
  guestGroupCents,
  guestRatesFor,
  hourlyBaseCents,
  hourlyGuestTypesBaseCents,
} from '@/lib/booking-pricing';
import { activeGuestTypes, adultLabel, breakdownPayload, guestGroup, guestTypeName } from '@/lib/guest-types';
import { existingBookingHref, findExistingBookingForSlot, isExistingBookingConflict } from '@/lib/booking-conflict';
import { extrasBreakdown, normalizeSelection, selectionToPayload } from '@/lib/booking-extras';
import { AddonsPicker } from '@/components/addons-picker';

/** Wraps text in Unicode first-strong isolates so mixed Arabic/Latin parts of
 *  a price line (e.g. "QAR 250 × 2 ضيوف (الحد الأدنى) × 1 ليلة") keep their own
 *  order instead of being reshuffled by the bidi algorithm. */
const bidiIsolate = (s: string) => `\u2068${s}\u2069`;

/** A signed amount ("+QAR 300", "-QAR 12.50"). On Arabic pages a left-to-right
 *  mark keeps the sign in front of the digits ("+300 ر.ق"); without it the bidi
 *  algorithm moves a leading sign to the far side of the number. */
const withSign = (sign: '+' | '-', money: string, lang: string) =>
  lang === 'ar' ? `\u200E${sign}${money}` : `${sign}${money}`;

/** A bare figure in a price formula line ("1,500 × 2 nights"). Display only:
 *  the same whole number the line always showed (toFixed first), now with the
 *  thousands separator the amounts above it have. */
const amount0 = (n: number) => formatAmount(Number(n.toFixed(0)));

/** The "Remove" text buttons in the price breakdown. On phones they are 44px
 *  to tap; the negative margin keeps their row from growing by as much. */
const removeButtonClass =
  'shrink-0 text-xs text-gray-400 hover:text-red-500 transition-colors max-sm:inline-flex max-sm:min-h-11 max-sm:items-center max-sm:px-2 max-sm:-my-2';

/* ─── Types ───────────────────────────────────────────────── */

interface ActivityBookingData {
  id: string;
  titleEn: string;
  titleAr: string;
  slug: string;
  pricePerPerson: number;
  capacity: number | null;
  hasUnits: boolean;
  unitCount: number;
  unitCapacity: number;
  coverImage: string | null;
  gallery: string[];
  bookingType: string;
  pricingModel: string;
  /** Minimum guests charged on a PER_PERSON listing (1 = no minimum). */
  minGuests?: number;
  durationValue: number | null;
  checkInTime: string | null;
  checkOutTime: string | null;
  activeDays: string[];
  extraServices: { name: string; nameAr?: string; price: number; perPerson?: boolean; wholeGroup?: boolean }[] | null;
  /** Kids prices: guest types priced apart from adults (PER_PERSON only). */
  guestTypes?: unknown;
  adultLabel?: string | null;
  adultLabelAr?: string | null;
  cancellationPolicy: string | null;
  category: { nameEn: string } | null;
  country: { nameEn: string; currencyCode: string; serviceFeeFixed?: number } | null;
  vendor: { businessNameEn: string; slug: string } | null;
}

interface CalendarResponse {
  activityId: string;
  month: string;
  bookingType: string;
  pricingModel: string;
  checkInTime: string;
  checkOutTime: string;
  durationValue: number | null;
  currencyCode: string;
  activeDays: string[];
  hasUnits: boolean;
  units?: { id: string; nameEn: string; nameAr: string; capacity: number }[];
  days: CalendarDay[];
}

interface HourlySlot {
  slotStart: string;
  slotEnd: string;
  isPast?: boolean;
  isBlocked?: boolean;
  capacity?: number | null;
  booked?: number;
  available?: number;
  totalAvailable?: number;
  units?: {
    unitNumber: number;
    capacity: number;
    booked: number;
    available: number;
  }[];
}

interface HourlyResponse {
  date: string;
  bookingType: string;
  slots: HourlySlot[];
}

/* ─── Helpers ─────────────────────────────────────────────── */

function getCurrentMonth(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
}

function getNextMonth(month: string): string {
  const [y, m] = month.split('-').map(Number);
  return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`;
}

function shiftMonth(month: string, dir: -1 | 1): string {
  const [y, m] = month.split('-').map(Number);
  if (dir === 1) return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`;
  return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`;
}

function countNights(checkIn: string, checkOut: string): number {
  const a = new Date(checkIn + 'T00:00:00Z');
  const b = new Date(checkOut + 'T00:00:00Z');
  return Math.round((b.getTime() - a.getTime()) / (1000 * 60 * 60 * 24));
}

function formatDate(dateStr: string, locale: string): string {
  const d = new Date(dateStr + 'T00:00:00Z');
  // timeZone:'UTC' — dateStr is a plain calendar date tagged midnight-UTC; without
  // this a non-UTC browser can render the day off by one (must match the times,
  // which are already UTC-pinned across the app).
  return d.toLocaleDateString(locale, { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' });
}

/** "3:30 PM" on English pages, "3:30 م" on Arabic ones. Display only: the
 *  HH:mm values sent to the API are never formatted. */
function formatTime12h(time: string, am: string, pm: string): string {
  const [h, m] = time.split(':').map(Number);
  const ampm = h >= 12 ? pm : am;
  const hour12 = h === 0 ? 12 : h > 12 ? h - 12 : h;
  return `${hour12}:${String(m).padStart(2, '0')} ${ampm}`;
}

/** Get 3-letter day code from YYYY-MM-DD (matches backend DAYS format) */
const DAY_CODES = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'];
function getDayName(dateStr: string): string {
  return DAY_CODES[new Date(dateStr + 'T00:00:00Z').getUTCDay()];
}

function getTodayStr(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

/* ─── Component ───────────────────────────────────────────── */

export default function BookActivityPage() {
  const { slug } = useParams<{ slug: string }>();
  const router = useRouter();
  const searchParams = useSearchParams();
  const { user, checkAuth } = useAuth();
  const { country: geoCountry } = useGeo();
  const { toast } = useToast();
  const { t, i18n } = useTranslation();
  // Arabic with Latin numerals — date names localise, numbers stay Western to
  // match the calendar cells. Passed to formatDate (the selected-date summary).
  const fmtLocale = dateLocale(i18n.language);
  // The page language for money, times and links ('ar' or 'en').
  const lang = i18n.language?.toLowerCase().startsWith('ar') ? 'ar' : 'en';
  const formatTime = useCallback(
    (time: string) => formatTime12h(time, t('time.am', { defaultValue: 'AM' }), t('time.pm', { defaultValue: 'PM' })),
    [t],
  );
  const queryClient = useQueryClient();
  const [showPhoneModal, setShowPhoneModal] = useState(false);
  // Server error from the booking POST, shown under the phone field while the
  // pop-up stays open (item 3). Cleared on the next Save & Continue.
  const [phoneSubmitError, setPhoneSubmitError] = useState<string | null>(null);
  const [phoneSubmitAction, setPhoneSubmitAction] = useState<{ label: string; href: string } | null>(null);
  // Per-booking phone the customer enters via the modal. Distinct from
  // `user.phone` (account-level) — customer may use a different number
  // for this specific booking. Submitted as `bookingPhone` in the
  // create-booking payload; backend DTO @IsNotEmpty enforces it.
  const [bookingPhone, setBookingPhone] = useState('');

  // Shared state
  const [calendarMonth, setCalendarMonth] = useState(getCurrentMonth());
  const initialGuests = Math.max(1, parseInt(searchParams.get('guests') || '1', 10) || 1);
  // With guest types (kids prices) `guests` is the number of ADULTS and
  // `typeCounts` holds the other guests by guest type id.
  const [guests, setGuests] = useState(initialGuests);
  const [typeCounts, setTypeCounts] = useState<Record<string, number>>({});

  // Daily state
  const [checkIn, setCheckIn] = useState<string | null>(null);
  const [checkOut, setCheckOut] = useState<string | null>(null);

  // Hourly state — the customer picks a continuous range on an hour strip.
  // `selectedSlot` is the start tick (HH:00), `selectedSlotEnd` is the end.
  // A legacy single-slot booking is simply start + durationValue hours.
  const [selectedDate, setSelectedDate] = useState<string | null>(null);
  const [selectedSlot, setSelectedSlot] = useState<string | null>(null);
  const [selectedSlotEnd, setSelectedSlotEnd] = useState<string | null>(null);
  // Kept in sync with the backend's BOOKING_MAX_SLOT_UNITS env cap. A desynced
  // client still falls under the server's authoritative cap at POST time.
  const MAX_SLOT_UNITS_CLIENT = 24;

  // Extra services (paid add-ons) — key: name, value: quantity (per-booking = 1 when selected, per-person = 1..guests)
  const [selectedExtras, setSelectedExtras] = useState<Map<string, number>>(new Map());

  // Vendor coupon (manual code entry)
  const [couponInput, setCouponInput] = useState('');
  const [appliedCoupon, setAppliedCoupon] = useState<{ code: string; discount: number; discountType: string; discountValue: number } | null>(null);
  const [couponLoading, setCouponLoading] = useState(false);
  const [couponError, setCouponError] = useState('');

  // Platform voucher (claimed from /offers)
  const [selectedVoucher, setSelectedVoucher] = useState<{ claimId: string; couponId: string; discount: number; discountType: string; discountValue: number; maxDiscount: number | null } | null>(null);

  // Loyalty points redemption
  const [usePoints, setUsePoints] = useState(false);
  const [redeemPoints, setRedeemPoints] = useState(0);

  // ─── Restore form state after login-redirect round-trip ──
  // The handleSubmit path below saves state to sessionStorage right before
  // bouncing to /login. When the user returns authenticated, hydrate the
  // form so they don't have to re-enter dates/guests/coupon. Key is
  // slug-scoped so two tabs booking different activities don't collide.
  // sessionStorage (not localStorage) is tab-scoped — stale state can't
  // leak across tabs or survive browser close.
  const FORM_STATE_KEY = `book:${slug}:formState`;
  useEffect(() => {
    try {
      const raw = typeof window !== 'undefined' ? sessionStorage.getItem(FORM_STATE_KEY) : null;
      if (!raw) return;
      const s = JSON.parse(raw) as {
        guests?: number;
        checkIn?: string | null;
        checkOut?: string | null;
        selectedDate?: string | null;
        selectedSlot?: string | null;
        selectedSlotEnd?: string | null;
        selectedExtras?: [string, number][];
        couponInput?: string;
        typeCounts?: Record<string, number>;
      };
      if (typeof s.guests === 'number' && s.guests > 0) setGuests(s.guests);
      if (s.typeCounts && typeof s.typeCounts === 'object') setTypeCounts(s.typeCounts);
      if (typeof s.checkIn !== 'undefined') setCheckIn(s.checkIn ?? null);
      if (typeof s.checkOut !== 'undefined') setCheckOut(s.checkOut ?? null);
      if (typeof s.selectedDate !== 'undefined') setSelectedDate(s.selectedDate ?? null);
      if (typeof s.selectedSlot !== 'undefined') setSelectedSlot(s.selectedSlot ?? null);
      if (typeof s.selectedSlotEnd !== 'undefined') setSelectedSlotEnd(s.selectedSlotEnd ?? null);
      if (Array.isArray(s.selectedExtras)) setSelectedExtras(new Map(s.selectedExtras));
      if (typeof s.couponInput === 'string') setCouponInput(s.couponInput);
    } catch {
      // Malformed payload — ignore, user just re-enters. No need to alarm.
    } finally {
      try { sessionStorage.removeItem(FORM_STATE_KEY); } catch { /* private mode */ }
    }
    // Run once on mount for this slug. Intentionally narrow dep list.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [slug]);

  // ─── Fetch activity detail ───────────────────────────────
  const { data: activity, isLoading: activityLoading } = useQuery<ActivityBookingData>({
    queryKey: ['booking-activity', slug],
    queryFn: () => api.get(`/catalog/activities/${slug}`).then(r => r.data),
    staleTime: 5 * 60 * 1000,
    enabled: !!slug,
  });

  // Fetch customer's claimed vouchers
  const { data: myVouchers = [] } = useQuery<{ claimId: string; couponId: string; discountType: string; discountValue: number; maxDiscount: number | null; minOrderAmount: number | null; expiresAt: string }[]>({
    queryKey: ['my-vouchers'],
    queryFn: () => api.get('/offers/my-vouchers').then(r => r.data),
    enabled: !!user,
    staleTime: 60_000,
  });

  // Fetch loyalty points + config
  const { data: loyaltyData } = useQuery<{ loyaltyPoints: number; pointsPerQar: number; qarPerPoint: number; minRedemption: number }>({
    queryKey: ['user-points-checkout'],
    queryFn: () => api.get('/users/points').then(r => r.data),
    enabled: !!user,
    staleTime: 60_000,
  });

  const isHourly = activity?.bookingType === 'HOURLY';
  const isDaily = activity?.bookingType === 'DAILY';

  // ─── Daily: calendar availability ────────────────────────
  const rightMonth = getNextMonth(calendarMonth);

  const { data: calLeft, isLoading: calLeftLoading } = useQuery<CalendarResponse>({
    queryKey: ['calendar', activity?.id, calendarMonth],
    queryFn: () => api.get(`/availability/calendar/${activity!.id}?month=${calendarMonth}`).then(r => r.data),
    staleTime: 60 * 1000,
    enabled: !!activity?.id && isDaily,
  });

  const { data: calRight, isLoading: calRightLoading } = useQuery<CalendarResponse>({
    queryKey: ['calendar', activity?.id, rightMonth],
    queryFn: () => api.get(`/availability/calendar/${activity!.id}?month=${rightMonth}`).then(r => r.data),
    staleTime: 60 * 1000,
    enabled: !!activity?.id && isDaily,
  });

  const calendarLoading = calLeftLoading || calRightLoading;

  // ─── Hourly: calendar + slot availability ────────────────
  const { data: hourlyCalLeft, isLoading: hCalLeftLoading } = useQuery<CalendarResponse>({
    queryKey: ['hourly-cal', activity?.id, calendarMonth],
    queryFn: () => api.get(`/availability/calendar/${activity!.id}?month=${calendarMonth}`).then(r => r.data),
    staleTime: 60 * 1000,
    enabled: !!activity?.id && isHourly,
  });

  const { data: hourlyCalRight, isLoading: hCalRightLoading } = useQuery<CalendarResponse>({
    queryKey: ['hourly-cal', activity?.id, rightMonth],
    queryFn: () => api.get(`/availability/calendar/${activity!.id}?month=${rightMonth}`).then(r => r.data),
    staleTime: 60 * 1000,
    enabled: !!activity?.id && isHourly,
  });

  const hourlyCalendarLoading = hCalLeftLoading || hCalRightLoading;

  // Fetch time slots for the selected date
  const { data: hourlySlots, isLoading: slotsLoading } = useQuery<HourlyResponse>({
    queryKey: ['hourly-slots', activity?.id, selectedDate],
    queryFn: () => api.get(`/availability/hourly/${activity!.id}?date=${selectedDate}`).then(r => r.data),
    staleTime: 30 * 1000,
    enabled: !!activity?.id && isHourly && !!selectedDate,
  });

  // ─── Daily: date selection ───────────────────────────────
  // DAILY durationValue = MINIMUM nights (null/0 = flexible day-by-day booking).
  const minNights = activity?.durationValue ?? null;

  // Checkout date for check-in + minNights — the minimum stay, pre-selected on pick.
  const minCheckout = useCallback(
    (cinStr: string): string => {
      const cin = new Date(cinStr + 'T00:00:00Z');
      cin.setUTCDate(cin.getUTCDate() + (minNights ?? 1));
      return cin.toISOString().split('T')[0];
    },
    [minNights],
  );

  const handleDailyDateSelect = useCallback(
    (date: string) => {
      // Tapping the currently-selected check-in again clears the whole
      // selection (toggle off) — no need to click an earlier date to reset.
      if (date === checkIn) {
        setCheckIn(null);
        setCheckOut(null);
        return;
      }
      if (minNights && minNights > 0) {
        // Minimum-stay model: the first pick (or a pick on/before the current
        // check-in) sets check-in and INSTANTLY pre-selects the minimum stay;
        // a pick AFTER check-in extends the stay; a too-short pick snaps back to
        // the minimum. The customer can extend but never drop below the minimum.
        if (!checkIn || date <= checkIn) {
          setCheckIn(date);
          setCheckOut(minCheckout(date));
          return;
        }
        const cin = new Date(checkIn + 'T00:00:00Z');
        const clicked = new Date(date + 'T00:00:00Z');
        const nights = Math.round((clicked.getTime() - cin.getTime()) / 86400000);
        setCheckOut(nights < minNights ? minCheckout(checkIn) : date);
        return;
      }
      // Flexible (no minimum) — standard range picker.
      if (!checkIn || checkOut) {
        setCheckIn(date);
        setCheckOut(null);
      } else if (date <= checkIn) {
        setCheckIn(date);
        setCheckOut(null);
      } else {
        setCheckOut(date);
      }
    },
    [checkIn, checkOut, minNights, minCheckout],
  );

  // ─── Hourly: date selection ──────────────────────────────
  const handleHourlyDateSelect = useCallback(
    (date: string) => {
      // Check if this day is valid (active day + not past + not fully booked)
      if (!activity) return;
      const today = getTodayStr();
      if (date < today) return;
      const dayCode = getDayName(date);
      if (activity.activeDays.length > 0 && !activity.activeDays.some(
        (ad: string) => ad.toUpperCase() === dayCode || ad.toUpperCase().startsWith(dayCode),
      )) return;
      setSelectedDate(date);
      setSelectedSlot(null); // Reset slot on date change
      setSelectedSlotEnd(null);
    },
    [activity],
  );

  // ─── Month navigation ───────────────────────────────────
  const handleMonthChange = useCallback((dir: -1 | 1) => {
    setCalendarMonth((m) => shiftMonth(m, dir));
  }, []);

  // ─── Pricing ─────────────────────────────────────────────
  const currency = activity?.country?.currencyCode ?? 'QAR';
  const price = Number(activity?.pricePerPerson ?? 0);
  // Display only: an amount in the page's language ("QAR 1,500" / "1,500 ر.ق").
  // toFixed first, so each figure keeps the rounding this page always showed
  // (whole numbers in the breakdown, two decimals on discounts and the total).
  const money0 = (n: number) => formatMoney(Number(n.toFixed(0)), currency, lang);
  const money2 = (n: number) => formatMoney(Number(n.toFixed(2)), currency, lang, { decimals: 'always' });
  const nightsText = useCallback(
    (count: number) => t('booking.nightsCount', {
      count,
      defaultValue_one: '{{count}} night',
      defaultValue_other: '{{count}} nights',
      // For a plural form with no default of its own (Arabic has six forms).
      defaultValue: '{{count}} nights',
    }),
    [t],
  );

  // Per-date prices from the loaded calendar months — these already include any
  // special-price overrides (the calendar endpoint applies them). Lets the
  // preview match the server's per-date charge instead of always using the base.
  const priceByDate = useMemo(() => {
    const m = new Map<string, number>();
    for (const cal of [calLeft, calRight, hourlyCalLeft, hourlyCalRight]) {
      for (const d of cal?.days ?? []) {
        if (typeof d.price === 'number') m.set(d.date, d.price);
      }
    }
    return m;
  }, [calLeft, calRight, hourlyCalLeft, hourlyCalRight]);

  // Effective per-unit price for the selected date (special override or base).
  // HOURLY books a single date via `selectedDate`; DAILY uses `checkIn` (the
  // total sums each night below). Keying off the wrong one made HOURLY
  // special-price dates fall back to the base price in the preview.
  const priceLookupDate = isHourly ? selectedDate : checkIn;

  // Kids prices: guest types and each special date's per-type prices.
  const guestTypes = useMemo(() => activeGuestTypes(activity), [activity]);
  const hasGuestTypes = guestTypes.length > 0;
  const group = useMemo(() => guestGroup(guestTypes, guests, typeCounts), [guestTypes, guests, typeCounts]);
  const typePricesByDate = useMemo(() => {
    const m = new Map<string, Record<string, number>>();
    for (const cal of [calLeft, calRight, hourlyCalLeft, hourlyCalRight]) {
      for (const d of cal?.days ?? []) {
        if (d.guestTypePrices) m.set(d.date, d.guestTypePrices);
      }
    }
    return m;
  }, [calLeft, calRight, hourlyCalLeft, hourlyCalRight]);
  // One date's adult + guest type prices, the way the server prices that date.
  const ratesFor = useCallback((ds: string | null) => {
    const dayPrice = ds ? priceByDate.get(ds) : undefined;
    const special = dayPrice !== undefined ? { price: dayPrice, guestTypePrices: typePricesByDate.get(ds!) } : null;
    return guestRatesFor(Math.round(price * 100), guestTypes, special);
  }, [priceByDate, typePricesByDate, price, guestTypes]);
  const effectivePrice = (priceLookupDate ? priceByDate.get(priceLookupDate) : undefined) ?? price;

  const nights = checkIn && checkOut ? countNights(checkIn, checkOut) : 0;
  const isPerUnit = activity?.pricingModel === 'PER_UNIT';
  // Minimum guests (PER_PERSON only). The customer still picks the real number
  // (1 stays allowed); the price uses max(guests, minGuests) — the same rule the
  // server applies when it records the booking (lib/booking-pricing.ts).
  const pricingModel = activity?.pricingModel ?? 'PER_PERSON';
  const minGuests = activity?.minGuests ?? 1;
  const pricedGuests = chargedGuests(pricingModel, guests, minGuests);
  // With guest types the minimum counts adults and is a rule, not a charge:
  // the server refuses fewer adults with a readable sentence.
  const minGuestsApplied = !isPerUnit && !hasGuestTypes && pricedGuests > guests;
  const minAdults = hasGuestTypes && Number.isInteger(minGuests) && minGuests > 1 ? minGuests : 1;
  const adultsBelowMin = hasGuestTypes && guests < minAdults;
  // Guests charged for per-person add-ons (adults + guest types that pay them).
  const addOnPayers = group.addOnPayers;

  const paidExtras = useMemo(() =>
    activity?.extraServices?.filter(s => s.price > 0) ?? [],
    [activity?.extraServices],
  );

  // One line per chosen add-on and their sum. A whole-group add-on follows the
  // REAL guest count (not the minimum charged for the base price); the server
  // prices it the same way and ignores any other quantity.
  const extras = useMemo(() => extrasBreakdown(paidExtras, selectedExtras, addOnPayers), [paidExtras, selectedExtras, addOnPayers]);
  const extrasTotal = extras.total;

  // Total hours the customer is booking. Defaults to the activity's baseline
  // `durationValue` when no end time has been picked (single-slot booking).
  // Capped at durationValue × MAX_SLOT_UNITS_CLIENT so the server's DoS
  // bound doesn't reject a picked range later.
  const slotHours = useMemo(() => {
    const baseline = activity?.durationValue ?? 0;
    if (!selectedSlot || !selectedSlotEnd || baseline <= 0) return baseline;
    // Minute-accurate so a :30 start (KAN-12) is measured correctly. Booking
    // lengths are whole hours (server + picker enforce span % 60 === 0), so this
    // stays an integer that matches the server's hoursBooked exactly — the old
    // `endH - startH` dropped minutes and mis-priced a half-hour-offset range.
    const toMin = (t: string) => {
      const [h, m] = t.split(':').map(Number);
      return h * 60 + (m || 0);
    };
    const hours = (toMin(selectedSlotEnd) - toMin(selectedSlot)) / 60;
    const maxHours = MAX_SLOT_UNITS_CLIENT * baseline;
    return Math.max(baseline, Math.min(hours, maxHours));
  }, [selectedSlot, selectedSlotEnd, activity?.durationValue]);

  const bookingCost = useMemo(() => {
    let base: number;
    if (hasGuestTypes) {
      // Kids prices: adults × adult price + each guest type × its price, per
      // night (or for the slot's date) — the server's guest type pricing.
      if (isHourly) {
        const durHours = activity?.durationValue ?? 1;
        const rates = ratesFor(selectedDate);
        base = durHours > 0
          ? hourlyGuestTypesBaseCents(rates, Math.max(durHours, slotHours), durHours, guests, group.typeCounts) / 100
          : guestGroupCents(rates, guests, group.typeCounts) / 100;
      } else if (checkIn && checkOut && nights > 0) {
        const start = new Date(`${checkIn}T00:00:00Z`).getTime();
        const nightRates = Array.from({ length: nights }, (_, i) =>
          ratesFor(new Date(start + i * 86400000).toISOString().slice(0, 10)));
        base = dailyGuestTypesBaseCents(nightRates, guests, group.typeCounts) / 100;
      } else {
        base = (guestGroupCents(ratesFor(checkIn), guests, group.typeCounts) / 100) * Math.max(1, nights);
      }
      return base + extrasTotal;
    }
    if (isHourly) {
      // Pro-rata hourly pricing — the backend computes the authoritative
      // total as `priceCents × hoursBooked / durationValue` (× guests for
      // PER_PERSON). We mirror that here so the UI preview matches the
      // charge the server records. A tampered slotHours can't get the user
      // a discount because the server re-derives from the datetimes.
      const durHours = activity?.durationValue ?? 1;
      const hours = Math.max(durHours, slotHours);
      base = durHours > 0
        ? hourlyBaseCents(Math.round(effectivePrice * 100), hours, durHours, pricingModel, guests, minGuests) / 100
        : effectivePrice * chargedGuests(pricingModel, guests, minGuests);
    } else {
      // DAILY: sum each night's price (special override or base) so the preview
      // matches the server, which prices each night by its own date. PER_PERSON
      // multiplies by max(guests, minGuests); PER_UNIT (the default) does not.
      if (checkIn && checkOut && nights > 0) {
        const start = new Date(`${checkIn}T00:00:00Z`).getTime();
        const nightCents: number[] = [];
        for (let i = 0; i < nights; i++) {
          const ds = new Date(start + i * 86400000).toISOString().slice(0, 10);
          nightCents.push(Math.round((priceByDate.get(ds) ?? price) * 100));
        }
        base = dailyBaseCents(nightCents, pricingModel, guests, minGuests) / 100;
      } else {
        base = effectivePrice * Math.max(1, nights) * chargedGuests(pricingModel, guests, minGuests);
      }
    }
    return base + extrasTotal;
  }, [isHourly, effectivePrice, guests, nights, slotHours, extrasTotal, activity?.durationValue, checkIn, checkOut, price, priceByDate, pricingModel, minGuests, hasGuestTypes, ratesFor, selectedDate, group.typeCounts]);

  // DAILY booking with no check-in/check-out yet. Display-only flag: the price
  // box shows "Select your dates to see the total" instead of the 1-night
  // fallback breakdown. The calculation above is deliberately untouched.
  const needsDates = !isHourly && nights === 0;

  // Per-night prices for the DAILY breakdown label — so a stay mixing special and
  // normal nights is shown explicitly (e.g. "2000 + 300") instead of a misleading
  // flat "rate × N nights". The total above already sums these.
  const dailyNightPrices = useMemo(() => {
    if (isHourly || !checkIn || !checkOut || nights <= 0) return [] as number[];
    const start = new Date(`${checkIn}T00:00:00Z`).getTime();
    return Array.from({ length: nights }, (_, i) => {
      const ds = new Date(start + i * 86400000).toISOString().slice(0, 10);
      return priceByDate.get(ds) ?? price;
    });
  }, [isHourly, checkIn, checkOut, nights, priceByDate, price]);
  const dailyMixedNightly = useMemo(() => new Set(dailyNightPrices).size > 1, [dailyNightPrices]);

  // Kids prices: "2 Adults, 2 Kids (3-10)" for the summary, and one price line
  // per group ("Kids (3-10) · 2 × QAR 150 × 2 nights"; mixed nights show each
  // night's price; free types say "free").
  const guestSummary = useMemo(() => {
    if (!hasGuestTypes) return '';
    const parts = [`${guests} ${adultLabel(activity, i18n.language)}`];
    for (const gt of guestTypes) {
      const c = group.typeCounts[gt.id];
      if (c) parts.push(`${c} ${guestTypeName(gt, i18n.language)}`);
    }
    return parts.join(i18n.language?.startsWith('ar') ? '، ' : ', ');
  }, [hasGuestTypes, guests, activity, i18n.language, guestTypes, group.typeCounts]);
  const guestPriceLines = useMemo(() => {
    if (!hasGuestTypes || needsDates) return [] as { key: string; text: string }[];
    const dates: (string | null)[] = isHourly
      ? [selectedDate]
      : Array.from({ length: Math.max(1, nights) }, (_, i) =>
          checkIn ? new Date(new Date(`${checkIn}T00:00:00Z`).getTime() + i * 86400000).toISOString().slice(0, 10) : null);
    const rates = dates.map((d) => ratesFor(d));
    const nightsLabel = !isHourly && nights > 0 ? nightsText(nights) : null;
    const rows: { key: string; name: string; count: number; cents: number[] }[] = [
      { key: 'adults', name: adultLabel(activity, i18n.language), count: guests, cents: rates.map((r) => r.adultCents) },
      ...guestTypes
        .filter((gt) => (group.typeCounts[gt.id] ?? 0) > 0)
        .map((gt) => ({ key: gt.id, name: guestTypeName(gt, i18n.language), count: group.typeCounts[gt.id], cents: rates.map((r) => r.typeCents[gt.id] ?? 0) })),
    ];
    return rows.map((row) => {
      const mixed = new Set(row.cents).size > 1;
      const unit = mixed
        ? `(${row.cents.length <= 6 ? row.cents.map((c) => amount0(c / 100)).join(' + ') : nightsLabel})`
        : row.cents[0] > 0 ? formatMoney(Number((row.cents[0] / 100).toFixed(0)), currency, lang) : t('booking.guestTypeFree');
      const parts = [`${row.count}`, unit, ...(!mixed && nightsLabel && nights > 1 ? [nightsLabel] : [])];
      return { key: row.key, text: `${row.name} · ${parts.map(bidiIsolate).join(' × ')}` };
    });
  }, [hasGuestTypes, needsDates, isHourly, selectedDate, nights, checkIn, ratesFor, t, nightsText, activity, i18n.language, lang, guests, guestTypes, group.typeCounts, currency]);

  // ─── Loyalty points calculations ────────────────────────
  // Service fee is platform revenue, normally added on top of bookingCost.
  // When the customer redeems enough Wanasa points to fully cover the
  // activity price (post-coupon), the platform waives this fee as a
  // loyalty incentive — the backend mirrors this rule when creating the
  // booking. Partial redemptions keep the fee intact.
  const serviceFee = Number(activity?.country?.serviceFeeFixed ?? 0);
  const couponPart = appliedCoupon?.discount ?? selectedVoucher?.discount ?? 0;
  // What the customer would owe for the event itself (post-coupon). This
  // is the ceiling we cap Wanasa redemption against — anything beyond
  // this would land on the (soon-to-be-waived) fee anyway.
  const activityPayable = Math.max(0, bookingCost - couponPart);
  // Wanasa redemption: enough points to cover the whole activity → full
  // coverage (fee waived, nothing left to pay); fewer than that but at least
  // the minimum → PARTIAL (redeem the whole balance, pay the rest in cash, fee
  // kept); below the minimum → the option is locked. One toggle drives all
  // three — it redeems as much as helps (capped at full coverage).
  // 1 point = 1 QAR (qarPerPoint default 1.0). Points are QAR-denominated and
  // fractional, so the points needed to fully cover the price is an exact 2-dp
  // amount (matches the backend's round2(activityPrice / qarPerPoint)), not a
  // whole-point ceil.
  const qarPerPoint = loyaltyData?.qarPerPoint ?? 1;
  const requiredPoints = activityPayable > 0 && qarPerPoint > 0
    ? Math.round((activityPayable / qarPerPoint) * 100) / 100
    : 0;
  const minRedemption = loyaltyData?.minRedemption ?? 1;
  // Show the Wanasa block only when redemption is configured AND the
  // required points are above the minimum (tiny bookings that need fewer
  // points than the floor shouldn't show this option at all).
  const canRedeemPoints = !!(
    loyaltyData && loyaltyData.qarPerPoint > 0 &&
    requiredPoints > 0 && requiredPoints >= minRedemption
  );
  const hasEnoughPoints = !!(loyaltyData && loyaltyData.loyaltyPoints >= requiredPoints);
  // Partial redemption: the toggle redeems as many points as help — the full
  // requirement when the customer has it, otherwise their ENTIRE balance (they
  // then pay the remaining cash). Capped at requiredPoints so nothing is burned
  // past full coverage.
  const pointsBalance = loyaltyData?.loyaltyPoints ?? 0;
  const redeemablePoints = Math.min(pointsBalance, requiredPoints);
  // Usable when the amount actually redeemed clears the configured minimum —
  // no longer requires covering the FULL price (the old all-or-nothing limit).
  const canUsePoints = !!(loyaltyData && qarPerPoint > 0 && redeemablePoints >= minRedemption);
  // Full coverage (fee waived, nothing left to pay) vs partial (pay difference).
  const isFullCoverage = hasEnoughPoints;

  const pointsDiscount = useMemo(() => {
    if (!usePoints || !loyaltyData || redeemPoints <= 0) return 0;
    // Matches backend cap: points never discount more than the activity price.
    return Math.min(redeemPoints * qarPerPoint, activityPayable);
  }, [usePoints, loyaltyData, redeemPoints, qarPerPoint, activityPayable]);

  // When redemption fully covers the activity, platform waives the service
  // fee. This flag drives both the breakdown display (fee line hidden) and
  // the total computation.
  const serviceFeeWaived = usePoints && pointsDiscount >= activityPayable && pointsDiscount > 0;
  const effectiveServiceFee = serviceFeeWaived ? 0 : serviceFee;
  const grossPayable = bookingCost + effectiveServiceFee;

  // Cash still owed after coupon + points. 0 means "fully paid with points"
  // — the CTA and summary treat this specially to signal no PAY2M step.
  const cashDue = useMemo(() => {
    const gross = Math.max(0, grossPayable - couponPart - pointsDiscount);
    // Round to 2dp to match backend cents arithmetic
    return Math.round(gross * 100) / 100;
  }, [grossPayable, couponPart, pointsDiscount]);
  const isPointsOnly = usePoints && cashDue === 0 && pointsDiscount > 0;

  // Wanasa mode: toggle ON → redeem `redeemablePoints` (full requirement if the
  // customer has it, otherwise their whole balance → partial, pay the rest);
  // toggle OFF → clear. Defensively clears if the toggle is on but redemption
  // is no longer usable (e.g. requiredPoints shifts after a guest-count change
  // and the balance now falls below the minimum) so we never submit an
  // insufficient amount.
  useEffect(() => {
    if (!usePoints) {
      if (redeemPoints !== 0) setRedeemPoints(0);
      return;
    }
    if (!canUsePoints) {
      if (usePoints) setUsePoints(false);
      if (redeemPoints !== 0) setRedeemPoints(0);
      return;
    }
    if (redeemPoints !== redeemablePoints) {
      setRedeemPoints(redeemablePoints);
    }
  }, [usePoints, canUsePoints, redeemablePoints, redeemPoints]);

  // ─── Max guests ──────────────────────────────────────────
  // When the activity has units, cap at unitCapacity (one booking = one unit)
  const perUnitCap = activity?.hasUnits && activity.unitCapacity > 0
    ? activity.unitCapacity
    : null;

  // Helper — availability of a single hourly slot object (handles both unit and
  // flat activities, returns null when unknown).
  const slotAvailOf = useCallback((slot: HourlySlot | undefined): number | null => {
    if (!slot) return null;
    if (typeof slot.available === 'number' && slot.available !== Infinity) return slot.available;
    if (typeof slot.totalAvailable === 'number') return slot.totalAvailable;
    return null;
  }, []);

  // Peak-concurrent capacity across the current range = min(available) across
  // the covered non-overlapping slots. Mirrors the server's
  // maxConcurrentInWindow sweep on a tiled range.
  const maxGuests = useMemo(() => {
    if (isHourly && selectedSlot && hourlySlots && activity?.durationValue) {
      const duration = activity.durationValue;
      // Minute-based so a :30 start (KAN-12) matches the server's 30-min slot
      // keys. Walk the tiled duration-long slots the range covers.
      const toMin = (t: string) => {
        const [h, m] = t.split(':').map(Number);
        return h * 60 + (m || 0);
      };
      const fromMin = (mins: number) =>
        `${String(Math.floor(mins / 60)).padStart(2, '0')}:${String(mins % 60).padStart(2, '0')}`;
      const startMin = toMin(selectedSlot);
      const endMin = selectedSlotEnd ? toMin(selectedSlotEnd) : startMin + duration * 60;
      let minAvail: number | null = null;
      for (let mm = startMin; mm < endMin; mm += duration * 60) {
        const slot = hourlySlots.slots.find((s) => s.slotStart === fromMin(mm));
        const a = slotAvailOf(slot);
        if (a === null) continue;
        minAvail = minAvail === null ? a : Math.min(minAvail, a);
      }
      if (minAvail !== null) {
        return perUnitCap ? Math.min(perUnitCap, minAvail) : minAvail;
      }
    }
    if (perUnitCap) return perUnitCap;
    if (activity?.capacity) return activity.capacity;
    return 99;
  }, [activity, isHourly, selectedSlot, selectedSlotEnd, hourlySlots, perUnitCap, slotAvailOf]);

  // Clamp guests when maxGuests shrinks (e.g. switching slot or activity with units)
  useEffect(() => {
    setGuests(g => Math.min(g, maxGuests) || 1);
  }, [maxGuests]);

  // Kids prices: capacity counts adults + guest types that count toward it.
  // Drop counting guests that no longer fit when the capacity shrinks.
  useEffect(() => {
    if (!hasGuestTypes || group.places <= maxGuests) return;
    let room = Math.max(0, maxGuests - Math.min(guests, maxGuests));
    const next: Record<string, number> = { ...typeCounts };
    for (const t of guestTypes) {
      if (!t.countsTowardCapacity) continue;
      const keep = Math.min(next[t.id] ?? 0, room);
      next[t.id] = keep;
      room -= keep;
    }
    setTypeCounts(next);
  }, [hasGuestTypes, group.places, maxGuests, guests, typeCounts, guestTypes]);

  // Start a kids-prices listing at its minimum adults (the minimum is a rule there).
  const adultsStarted = useRef(false);
  useEffect(() => {
    if (!activity || adultsStarted.current) return;
    adultsStarted.current = true;
    if (hasGuestTypes) setGuests(g => Math.max(g, minAdults));
  }, [activity, hasGuestTypes, minAdults]);

  // Keep the add-ons in step with the guest count: a whole-group add-on is
  // always `guests`, a per-person one never exceeds it. normalizeSelection
  // returns the same map when nothing changes, so this does not loop.
  useEffect(() => {
    // Not before the listing has loaded: with no add-ons known yet, every
    // restored choice (from the listing page or a login round-trip) would be
    // dropped as "unknown".
    if (!activity) return;
    setSelectedExtras(prev => normalizeSelection(paidExtras, prev, addOnPayers));
  }, [activity, addOnPayers, paidExtras]);

  // ─── Can submit ──────────────────────────────────────────
  const canSubmit = useMemo(() => {
    if (!activity || guests < 1 || adultsBelowMin) return false;
    if (isHourly) return !!selectedDate && !!selectedSlot;
    return !!checkIn && !!checkOut;
  }, [activity, guests, adultsBelowMin, isHourly, selectedDate, selectedSlot, checkIn, checkOut]);

  // Points can only apply to a SUBMITTABLE booking. The price card shows a
  // total before any date/slot is picked (the pre-selection estimate), so
  // without this guard a user could toggle points to "cover" that estimate →
  // the summary shows "Paid with points" while Confirm stays (correctly)
  // disabled for lack of a selection — the "full-points button stuck disabled"
  // bug. If the selection becomes invalid, drop any applied points so the two
  // states can never disagree.
  useEffect(() => {
    if (!canSubmit && usePoints) setUsePoints(false);
  }, [canSubmit, usePoints]);

  // Meta Pixel: customer reached checkout. Fired once when the activity loads
  // (no-ops unless the pixel loaded after cookie consent — see lib/fb-pixel.ts).
  const checkoutTracked = useRef(false);
  useEffect(() => {
    if (activity && !checkoutTracked.current) {
      checkoutTracked.current = true;
      fbTrack('InitiateCheckout', { currency, value: bookingCost });
    }
  }, [activity, currency, bookingCost]);

  // ─── Coupon validation ──────────────────────────────────
  const handleApplyCoupon = async () => {
    if (!couponInput.trim() || !activity) return;
    setCouponLoading(true);
    setCouponError('');
    try {
      const { data } = await api.get('/bookings/validate-coupon', {
        params: { code: couponInput.trim(), activityId: activity.id, amount: bookingCost },
      });
      setAppliedCoupon({ code: data.code, discount: data.discount, discountType: data.discountType, discountValue: data.discountValue });
      toast(t('activity.toast.couponApplied', { amount: data.discount.toFixed(2) }), 'success');
    } catch (err) {
      setAppliedCoupon(null);
      setCouponError(getApiError(err, t('errors.COUPON.INVALID', { defaultValue: 'Invalid coupon code' })));
    } finally {
      setCouponLoading(false);
    }
  };

  const handleRemoveCoupon = () => {
    setAppliedCoupon(null);
    setCouponInput('');
    setCouponError('');
  };

  // Generated once per form session. Stable across retries (double-click, network
  // hiccup). The backend returns the existing booking if this key was already used.
  const idempotencyKey = useRef(crypto.randomUUID()).current;

  // The summary pill under the title scrolls to the date picker (hourly: the
  // "Select date" step; daily: check-in / check-out).
  const datesRef = useRef<HTMLDivElement>(null);
  const scrollToDates = useCallback(() => {
    datesRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, []);

  // ─── Submit booking ──────────────────────────────────────
  const bookMutation = useMutation({
    mutationFn: (payload: Record<string, unknown>) =>
      api.post('/bookings', payload).then(r => r.data),
    onSuccess: (data) => {
      const bookingId = data?.booking?.id;
      // Invalidate every cached view that now has stale data so the user
      // sees the fresh state immediately after navigating away. Without
      // this the infinite-query list at /bookings serves the 30s-stale
      // cache and the new booking appears missing until a manual refresh.
      //
      // refetchType: 'all' forces TanStack to refetch INACTIVE queries too
      // — the /bookings list is unmounted right now, so the default
      // ('active') would only flag it stale and wait for mount. We want
      // the request in-flight the moment the user lands on /bookings.
      queryClient.invalidateQueries({ queryKey: ['my-bookings'], refetchType: 'all' });
      // Loyalty balance changed (points redeemed + earn preview). Both
      // keys exist across the app; invalidate both to be safe.
      queryClient.invalidateQueries({ queryKey: ['user-points-checkout'], refetchType: 'all' });
      queryClient.invalidateQueries({ queryKey: ['loyalty'], refetchType: 'all' });
      // Availability: seat consumed. Refreshes calendar heat map + slot
      // list so the next customer (or a back-navigation to same activity)
      // doesn't see the now-unavailable slot as free.
      queryClient.invalidateQueries({ queryKey: ['hourly-slots'], refetchType: 'all' });
      queryClient.invalidateQueries({ queryKey: ['hourly-cal'], refetchType: 'all' });
      queryClient.invalidateQueries({ queryKey: ['calendar'], refetchType: 'all' });
      // The phone pop-up stays mounted during the request (item 3); close it
      // before leaving so a back-navigation doesn't restore it open.
      setPhoneSubmitError(null);
      setPhoneSubmitAction(null);
      setShowPhoneModal(false);
      router.push(`/bookings/${bookingId}`);
    },
    onError: (err) => {
      // The booking POST is what the phone pop-up's "Save & Continue" ends up
      // calling, so a failure here is where customers were silently lost
      // (toast only, pop-up already closed). Record WHAT the server answered —
      // HTTP status + error code only, never the phone number — and surface the
      // message inside the still-open pop-up (see BookingPhoneModal below).
      const response = (err as { response?: { status?: number; data?: { errorCode?: unknown; message?: unknown } } })?.response;
      const status = typeof response?.status === 'number' ? response.status : 0;
      const serverCode = typeof response?.data?.errorCode === 'string' ? response.data.errorCode : undefined;
      trackEvent('phone_save_failed', {
        stage: 'server',
        status,
        code: serverCode ?? (status === 0 ? 'NETWORK' : `HTTP_${status}`),
      });

      // Server-side consent guard (TermsAcceptedGuard) — defense in depth if the
      // inline accept step below was somehow bypassed. Refresh so the inline
      // accept prompt surfaces, and show a clear message instead of a generic error.
      const detail = String(response?.data?.message ?? '');
      if (/TERMS_NOT_ACCEPTED/i.test(detail)) {
        void checkAuth();
        const msg = t('booking.termsRequired', 'Please accept our Terms & Privacy to book.');
        setPhoneSubmitError(msg);
        toast(msg, 'error');
        return;
      }
      // The duplicate guard: the customer already holds an active booking for
      // this slot (usually a PENDING one from an abandoned checkout, blocked
      // for the 15-minute hold). Say so plainly and offer to open that booking
      // so they pay for it instead of booking again. The request, the guard
      // and the hold are unchanged; the booking id comes from the customer's
      // own list because the 409 carries none.
      if (isExistingBookingConflict(status, detail)) {
        const msg = t('booking.existingBookingForSlot', 'You already have an unfinished booking for this time. Open it to pay for it instead of booking again.');
        setPhoneSubmitError(msg);
        setPhoneSubmitAction({ label: t('booking.openMyBookings', 'Open my bookings'), href: existingBookingHref(null) });
        toast(msg, 'error');
        const chosenDate = isHourly ? selectedDate : checkIn;
        api.get('/bookings/my', { params: { limit: 20 } })
          .then((r) => {
            const id = findExistingBookingForSlot(r.data?.data ?? [], activity?.id, chosenDate);
            if (id) setPhoneSubmitAction({ label: t('booking.openExistingBooking', 'Open that booking'), href: existingBookingHref(id) });
          })
          .catch(() => { /* keep the My bookings link */ });
        return;
      }
      const msg = getApiError(err, t('booking.createFailed', { defaultValue: 'Failed to create booking' }));
      setPhoneSubmitError(msg);
      toast(msg, 'error');
    },
  });

  const handleSubmit = () => {
    if (!user) {
      // Funnel measurement: "Continue to Book" tapped while signed out (the
      // step right before the login redirect). No personal data in params.
      trackEvent('continue_to_book_click', {
        activity_slug: slug,
        booking_type: isHourly ? 'HOURLY' : 'DAILY',
      });
      // Save everything the user has picked so the redirect round-trip
      // doesn't force them to re-enter it. useEffect above hydrates from
      // the same key on mount and clears it. sessionStorage is tab-scoped,
      // so stale state can't leak across tabs or survive the browser.
      try {
        sessionStorage.setItem(
          FORM_STATE_KEY,
          JSON.stringify({
            guests,
            checkIn,
            checkOut,
            selectedDate,
            selectedSlot,
            selectedSlotEnd,
            selectedExtras: Array.from(selectedExtras.entries()),
            couponInput,
            typeCounts,
          }),
        );
      } catch {
        // Private mode / quota — degrade gracefully (user re-enters).
      }
      router.push(`/login?callbackUrl=/activity/${slug}/book`);
      return;
    }
    // Gate: customer must supply a per-booking phone before we hit the
    // backend. The modal collects + normalises to E.164, writes into the
    // `bookingPhone` state, AND directly invokes submitWithPhone() — so the
    // customer doesn't have to click "Continue to Pay" a second time after
    // the modal closes (a setState batch would have left `bookingPhone`
    // empty for the rest of this tick anyway).
    if (!bookingPhone) {
      setShowPhoneModal(true);
      return;
    }
    submitWithPhone(bookingPhone);
  };

  // Phone-arg-passed submit. Called from handleSubmit() once bookingPhone
  // is already in state, AND directly from the modal's onSubmit so the
  // freshly-entered phone is used immediately (no second click).
  const submitWithPhone = (phone: string) => {
    if (!activity || !canSubmit) return;

    // Add-ons as names + quantities, normalised to the rules (whole group =
    // every guest). The server re-derives the quantities itself.
    const { selectedExtras: extrasPayload, selectedExtrasQty: extrasQtyPayload } =
      selectionToPayload(normalizeSelection(paidExtras, selectedExtras, addOnPayers));
    // Kids prices: `guests` is everyone; the breakdown says who is who, keyed
    // by "adults" and guest type ids. The server prices it and checks it adds up.
    const guestFields = hasGuestTypes
      ? { guests: group.totalPeople, guestBreakdown: breakdownPayload(guests, group.typeCounts) }
      : { guests };

    if (isHourly) {
      bookMutation.mutate(sanitizeObject({
        activityId: activity.id,
        checkInDate: selectedDate,
        slotTime: selectedSlot,
        // Only send slotEndTime when the customer picked a range longer than
        // the activity's baseline duration — keeps the legacy single-slot
        // request shape for backward compatibility.
        ...(selectedSlotEnd && slotHours > (activity.durationValue ?? 0)
          ? { slotEndTime: selectedSlotEnd }
          : {}),
        ...guestFields,
        bookingPhone: phone,
        selectedExtras: extrasPayload,
        selectedExtrasQty: extrasQtyPayload,
        couponCode: appliedCoupon?.code || undefined,
        voucherId: selectedVoucher?.claimId || undefined,
        redeemPoints: usePoints && redeemPoints > 0 ? redeemPoints : undefined,
        idempotencyKey,
      }));
    } else {
      bookMutation.mutate(sanitizeObject({
        activityId: activity.id,
        checkInDate: checkIn,
        checkOutDate: checkOut,
        ...guestFields,
        bookingPhone: phone,
        selectedExtras: extrasPayload,
        selectedExtrasQty: extrasQtyPayload,
        couponCode: appliedCoupon?.code || undefined,
        voucherId: selectedVoucher?.claimId || undefined,
        redeemPoints: usePoints && redeemPoints > 0 ? redeemPoints : undefined,
        idempotencyKey,
      }));
    }
  };

  // ─── Loading state ──────────────────────────────────────
  // Shape skeleton composed with Navbar — same component the route-level
  // loading.tsx renders, so the cold-navigation flash flows continuously
  // into this state with no spinner-to-skeleton jump.
  if (activityLoading) {
    return (
      <div className="min-h-screen bg-jadwal-bg font-outfit">
        <Navbar variant="solid" />
        <BookActivityPageSkeleton />
      </div>
    );
  }

  if (!activity) {
    return (
      <div className="min-h-screen bg-jadwal-bg font-outfit">
        <Navbar variant="solid" />
        <div className="pt-24 max-w-6xl mx-auto px-4 sm:px-6 text-center py-20">
          <p className="text-jadwal-text-muted">{t('activity.notFound')}</p>
          <Link
            href="/explore"
            className="text-jadwal-primary hover:underline text-sm mt-2 inline-block max-sm:inline-flex max-sm:min-h-11 max-sm:items-center"
          >
            {t('activity.backToExplore')}
          </Link>
        </div>
      </div>
    );
  }

  const coverSrc = activity.coverImage || activity.gallery?.[0];

  return (
    <div className="min-h-screen bg-jadwal-bg font-outfit text-jadwal-text">
      {/* Direct-URL defense: a no-consent user who lands here (not via the
          gated "Book now") still gets the accept popup. Accept → stays & books;
          cancel → back to the activity page. Server guard remains the boundary. */}
      <TermsAcceptModal
        open={!!user?.needsTermsAcceptance}
        onAccepted={() => { /* needsTermsAcceptance flips false → modal closes */ }}
        onCancel={() => router.push(localePath(`/activity/${slug}`, lang))}
      />
      <Navbar variant="solid" />

      <div className="pt-24 max-w-6xl mx-auto px-4 sm:px-6 pb-16">
        {/* Back link + title. max-w-full + min-w-0: a long title is cut with an
            ellipsis inside the screen (40ch alone is wider than a phone). On
            phones the link is 44px tall; the negative margins keep the text
            where it was. */}
        <Link
          href={`/activity/${slug}`}
          className="inline-flex max-w-full items-center gap-1.5 text-sm text-jadwal-text-muted hover:text-jadwal-primary transition-colors mb-2.5 max-sm:min-h-11 max-sm:-mt-3 max-sm:-mb-0.5"
        >
          <ChevronLeft className="h-4 w-4 shrink-0 rtl:rotate-180" aria-hidden="true" />
          <span className="min-w-0 truncate max-w-[40ch]">
            {localized(activity, 'title')}
          </span>
        </Link>
        <h1 className="font-display text-[22px] md:text-[30px] font-semibold tracking-[-0.8px] rtl:tracking-normal text-jadwal-text leading-[1.2] m-0">
          {t('booking.confirmAndPay')}
        </h1>

        <div className="grid grid-cols-1 lg:grid-cols-5 gap-6 md:gap-8 mt-6 md:mt-8">
          {/* ─── Left Column — Booking Form ──────────────── */}
          <div className="lg:col-span-3 space-y-5">
            {/* Booking Type Badge */}
            <div>
              {/* Looks like a button, and customers tap it (Clarity): make the
                  tap do the obvious thing and jump to the date picker. */}
              <button
                type="button"
                onClick={scrollToDates}
                data-testid="booking-summary-pill"
                aria-label={t('booking.jumpToDates', { defaultValue: 'Jump to dates' })}
                className="inline-flex max-w-full flex-wrap items-center gap-x-2 gap-y-1 px-4 py-2.5 max-sm:min-h-11 rounded-2xl bg-jadwal-surface-raised border border-jadwal-border-subtle text-jadwal-text text-sm font-medium shadow-jadwal text-start cursor-pointer hover:bg-jadwal-surface-muted focus:outline-none focus-visible:ring-2 focus-visible:ring-jadwal-primary"
              >
                {isHourly ? (
                  <>
                    <Clock className="h-3.5 w-3.5 shrink-0 text-jadwal-primary" aria-hidden="true" />
                    {activity.durationValue
                      ? `${t('booking.hoursShort', { hours: activity.durationValue, defaultValue: '{{hours}}h' })} ${t('home.perUnit')}`
                      : t('activity.hourlyBooking')}
                    <span className="text-jadwal-text-faint">·</span>
                    <span className="tabular-nums">
                      {money0(effectivePrice)} /{' '}
                      {isPerUnit ? t('activity.unit') : t('activity.person')}
                    </span>
                  </>
                ) : minNights && minNights > 1 ? (
                  <>
                    <Calendar className="h-3.5 w-3.5 shrink-0 text-jadwal-primary" aria-hidden="true" />
                    {`${t('activity.minStay', 'Min')} ${nightsText(minNights)}`}
                    <span className="text-jadwal-text-faint">·</span>
                    {/* Inclusive minimum total (minNights × price). The headline
                        used to show ONLY the per-night rate, which reads as the full
                        price on a min-stay activity (reported bug — e.g. "QAR 2600 /
                        night" when 3 nights are required = QAR 7800 minimum). */}
                    <span className="tabular-nums font-semibold">
                      {money0(effectivePrice * minNights * (isPerUnit ? 1 : minGuests))}
                    </span>
                    <span className="text-jadwal-text-faint tabular-nums text-xs">
                      ({money0(effectivePrice)}/{isPerUnit ? '' : `${t('activity.person')}/`}{t('activity.night')})
                    </span>
                  </>
                ) : (
                  <>
                    <Calendar className="h-3.5 w-3.5 shrink-0 text-jadwal-primary" aria-hidden="true" />
                    {minNights
                      ? `${t('activity.minStay', 'Min')} ${nightsText(minNights)}`
                      : t('activity.dailyBooking')}
                    <span className="text-jadwal-text-faint">·</span>
                    <span className="tabular-nums">
                      {money0(effectivePrice)} /{' '}
                      {isPerUnit ? '' : `${t('activity.person')} / `}{t('activity.night')}
                    </span>
                  </>
                )}
                {!isPerUnit && minGuests > 1 && (
                  <>
                    <span className="text-jadwal-text-faint">·</span>
                    <span>{t('activity.minGuestsNote', { count: minGuests, defaultValue: 'Minimum {{count}} guests' })}</span>
                  </>
                )}
              </button>
            </div>

            {/* ─── HOURLY FLOW ──────────────────────────────── */}
            {isHourly && (
              <>
                {/* Step 1: Select Date */}
                <div ref={datesRef} data-testid="booking-dates" className="scroll-mt-24">
                  <h2 className="text-base font-semibold text-gray-900 dark:text-white mb-3">
                    <span className="inline-flex items-center justify-center w-6 h-6 rounded-full bg-sky-600 text-white text-xs font-bold me-2">1</span>
                    {t('booking.selectDate')}
                  </h2>
                  <BookingCalendar
                    month={calendarMonth}
                    daysLeft={hourlyCalLeft?.days ?? []}
                    daysRight={hourlyCalRight?.days ?? []}
                    onMonthChange={handleMonthChange}
                    checkIn={selectedDate}
                    checkOut={null}
                    onDateSelect={handleHourlyDateSelect}
                    currency={currency}
                    showPrices={false}
                    // One day then a time slot — there is no stay here, so the
                    // range rules must not read `checkIn` as an arrival.
                    selectionMode="single"
                    isLoading={hourlyCalendarLoading}
                  />
                  {selectedDate && (
                    <p className="mt-3 text-sm text-gray-600 dark:text-slate-300">
                      <span className="text-gray-400 dark:text-slate-500">{t('booking.date')}: </span>
                      <span className="font-medium">{formatDate(selectedDate, fmtLocale)}</span>
                    </p>
                  )}
                </div>

                {/* Step 2: Select Time Slot */}
                <AnimatePresence>
                  {selectedDate && (
                    <motion.div
                      initial={{ opacity: 0, height: 0 }}
                      animate={{ opacity: 1, height: 'auto' }}
                      exit={{ opacity: 0, height: 0 }}
                      transition={{ duration: 0.3 }}
                    >
                      <h2 className="text-base font-semibold text-gray-900 dark:text-white mb-3">
                        <span className="inline-flex items-center justify-center w-6 h-6 rounded-full bg-sky-600 text-white text-xs font-bold me-2">2</span>
                        {t('booking.selectTime')}
                      </h2>

                      {slotsLoading ? (
                        <div className="p-6 rounded-2xl border border-gray-200/80 dark:border-slate-800/60 bg-white dark:bg-slate-900/50">
                          <div className="flex gap-2 overflow-hidden">
                            {Array.from({ length: 10 }).map((_, i) => (
                              <div key={i} className="h-14 w-16 shrink-0 bg-gray-100 dark:bg-slate-800/60 rounded-xl animate-pulse" />
                            ))}
                          </div>
                        </div>
                      ) : hourlySlots && hourlySlots.slots.filter((s: any) => !s.isPast).length > 0 && activity.checkInTime && activity.checkOutTime && activity.durationValue ? (
                        <div className="p-4 sm:p-6 rounded-2xl border border-gray-200/80 dark:border-slate-800/60 bg-white dark:bg-slate-900/50">
                          <HourRangePicker
                            slots={hourlySlots.slots}
                            checkInTime={activity.checkInTime}
                            checkOutTime={activity.checkOutTime}
                            durationValue={activity.durationValue}
                            guests={guests}
                            maxSlotUnits={MAX_SLOT_UNITS_CLIENT}
                            start={selectedSlot}
                            end={selectedSlotEnd}
                            onChange={(s, e) => {
                              setSelectedSlot(s);
                              setSelectedSlotEnd(e);
                            }}
                            onBlockedAttempt={() => toast(t('booking.cantBookOverOffHours', { defaultValue: "Can't book over the host's off-hours — pick a time that doesn't cross a locked slot." }), 'error')}
                            formatTime={formatTime}
                            labels={{
                              // i18n interpolation: {{hours}} and {{closing}} are
                              // filled at render time with the activity's actual
                              // durationValue and closing time. Translators only
                              // edit the surrounding sentence.
                              selectStart: t('booking.selectStartTime', {
                                hours: activity.durationValue,
                                defaultValue: 'Tap an hour to start — the next {{hours}}h are auto-selected',
                              }),
                              clear: t('booking.clear', { defaultValue: 'Clear' }),
                              hint: t('booking.hourRangeHint', {
                                hours: activity.durationValue,
                                closing: formatTime(activity.checkOutTime),
                                defaultValue: 'Minimum {{hours}}h. Tap a later hour to extend. Closing: {{closing}}.',
                              }),
                              blocked: t('booking.slotBlocked', { defaultValue: 'blocked by host' }),
                              blockedLegend: t('booking.slotBlockedLegend', {
                                defaultValue: 'Times marked with a lock are blocked by the host.',
                              }),
                            }}
                          />
                        </div>
                      ) : (
                        <div className="p-8 rounded-2xl border border-gray-200/80 dark:border-slate-800/60 bg-white dark:bg-slate-900/50 text-center">
                          <Clock className="h-8 w-8 text-gray-300 dark:text-slate-600 mx-auto mb-3" />
                          <p className="text-sm text-gray-500 dark:text-slate-400">{t('booking.noSlotsAvailable')}</p>
                          <p className="text-xs text-gray-400 dark:text-slate-500 mt-1">{t('booking.tryDifferentDate')}</p>
                        </div>
                      )}
                    </motion.div>
                  )}
                </AnimatePresence>
              </>
            )}

            {/* ─── DAILY FLOW ───────────────────────────────── */}
            {isDaily && (
              <div ref={datesRef} data-testid="booking-dates" className="scroll-mt-24">
                <h2 className="text-base font-semibold text-gray-900 dark:text-white mb-3">
                  {t('booking.checkInCheckOut')}
                </h2>
                <BookingCalendar
                  month={calendarMonth}
                  daysLeft={calLeft?.days ?? []}
                  daysRight={calRight?.days ?? []}
                  onMonthChange={handleMonthChange}
                  checkIn={checkIn}
                  checkOut={checkOut}
                  onDateSelect={handleDailyDateSelect}
                  onBlockedAttempt={() => toast(t('booking.cantBookOverUnavailable', { defaultValue: "Your stay would cover a date that isn't available — pick dates that don't include it." }), 'error')}
                  currency={currency}
                  showPrices={false}
                  minNights={minNights}
                  isLoading={calendarLoading}
                />
                {(checkIn || checkOut) && (
                  <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-gray-600 dark:text-slate-300">
                    {checkIn && (
                      <span>
                        <span className="text-gray-400 dark:text-slate-500">{t('booking.checkIn')}: </span>
                        <span className="font-medium">{formatDate(checkIn, fmtLocale)}</span>
                      </span>
                    )}
                    {checkOut && (
                      <span>
                        <span className="text-gray-400 dark:text-slate-500">{t('booking.checkOut')}: </span>
                        <span className="font-medium">{formatDate(checkOut, fmtLocale)}</span>
                      </span>
                    )}
                    {nights > 0 && (
                      <span className="text-sky-600 dark:text-sky-400 font-medium">
                        {nightsText(nights)}
                      </span>
                    )}
                    {/* Clear/reset — lets the customer change the check-in date or
                        start the range over (no visible reset was the reported bug). */}
                    <button
                      type="button"
                      onClick={() => { setCheckIn(null); setCheckOut(null); }}
                      className="ms-auto inline-flex items-center gap-1 max-sm:min-h-11 max-sm:px-2 max-sm:-me-2 text-xs font-medium text-gray-400 hover:text-sky-600 dark:text-slate-500 dark:hover:text-sky-400 transition-colors"
                    >
                      <X className="h-3.5 w-3.5" aria-hidden="true" />
                      {t('booking.clearDates')}
                    </button>
                  </div>
                )}
              </div>
            )}

            {/* ─── Guests ─────────────────────────────────── */}
            <div>
              <h2 className="text-base font-semibold text-jadwal-text mb-3 flex items-center">
                {isHourly && selectedSlot ? (
                  <span className="inline-flex items-center justify-center w-6 h-6 rounded-full bg-jadwal-primary text-jadwal-on-primary text-xs font-bold me-2">
                    3
                  </span>
                ) : null}
                <span>{t('activity.guests')}</span>
              </h2>
              {hasGuestTypes ? (
                // Kids prices: one picker for adults (the listing's adult label)
                // and one per guest type, in the listing's order.
                <div data-testid="guest-type-pickers" className="rounded-xl border border-jadwal-border-subtle bg-jadwal-surface divide-y divide-jadwal-border-subtle">
                  <div className="p-4 flex items-center justify-between gap-3">
                    <div className="flex items-center gap-3 min-w-0">
                      {/* Icon hidden on phones: beside the stepper the name needs the room. */}
                      <User className="h-4 w-4 text-jadwal-primary shrink-0 max-sm:hidden" aria-hidden="true" />
                      <div className="min-w-0">
                        <p className="user-text text-sm font-medium text-jadwal-text">{adultLabel(activity, i18n.language)}</p>
                        <p className="text-xs text-jadwal-text-muted">{bidiIsolate(money0(price))}</p>
                      </div>
                    </div>
                    <Stepper
                      value={guests}
                      min={1}
                      max={Math.max(1, maxGuests - (group.places - guests))}
                      onChange={setGuests}
                      ariaLabel={adultLabel(activity, i18n.language)}
                      className="shrink-0"
                      editable
                    />
                  </div>
                  {guestTypes.map((gt) => {
                    const count = group.typeCounts[gt.id] ?? 0;
                    const name = guestTypeName(gt, i18n.language);
                    return (
                      <div key={gt.id} data-testid="guest-type-picker" className="p-4 flex items-center justify-between gap-3">
                        <div className="flex items-center gap-3 min-w-0">
                          <User className="h-4 w-4 text-jadwal-text-muted shrink-0 max-sm:hidden" aria-hidden="true" />
                          <div className="min-w-0">
                            <p className="user-text text-sm font-medium text-jadwal-text">{name}</p>
                            <p className="text-xs text-jadwal-text-muted">
                              {gt.price > 0 ? bidiIsolate(money0(gt.price)) : t('booking.guestTypeFree')}
                            </p>
                          </div>
                        </div>
                        <Stepper
                          value={count}
                          min={0}
                          max={gt.countsTowardCapacity ? Math.max(0, maxGuests - (group.places - count)) : 20}
                          onChange={(n) => setTypeCounts((prev) => ({ ...prev, [gt.id]: n }))}
                          ariaLabel={name}
                          className="shrink-0"
                          editable
                        />
                      </div>
                    );
                  })}
                </div>
              ) : (
              <div className="rounded-xl border border-jadwal-border-subtle bg-jadwal-surface p-4 flex items-center justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  <User
                    className="h-4 w-4 text-jadwal-primary shrink-0"
                    aria-hidden="true"
                  />
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-jadwal-text">
                      {t('activity.guests')}
                    </p>
                  </div>
                </div>
                <Stepper
                  value={guests}
                  min={1}
                  max={maxGuests}
                  onChange={setGuests}
                  ariaLabel={t('activity.guests')}
                  className="shrink-0"
                  // Typed entry bound to the same `guests` state and the same
                  // 1..maxGuests bounds the +/− buttons enforce.
                  editable
                />
              </div>
              )}
              {adultsBelowMin ? (
                <p data-testid="min-adults-note" role="alert" className="mt-2 text-xs text-jadwal-warning leading-relaxed">
                  {t('errors.BOOKING.MIN_ADULTS', { count: minAdults })}
                </p>
              ) : null}
              {group.places >= maxGuests && maxGuests < 99 ? (
                <p className="mt-2 text-xs text-jadwal-warning leading-relaxed">
                  {t('booking.maxGuestsNote', { count: maxGuests, defaultValue: 'Maximum {{count}} guests' })}
                </p>
              ) : null}
            </div>

            {/* ─── Optional add-ons: right under the guests, so on a phone they
                come before the price breakdown instead of inside it. ─── */}
            {paidExtras.length > 0 && (
              <div data-testid="booking-addons">
                <AddonsPicker
                  extras={paidExtras}
                  selected={selectedExtras}
                  guests={addOnPayers}
                  currency={currency}
                  onChange={setSelectedExtras}
                />
              </div>
            )}
          </div>

          {/* ─── Right Column — Summary Card (Sticky) ────── */}
          <div className="lg:col-span-2">
            <div className="sticky top-24">
              <motion.div
                initial={{ opacity: 0, y: 20 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ delay: 0.15 }}
                className="p-5 md:p-6 rounded-[20px] border border-jadwal-border-subtle bg-jadwal-surface shadow-jadwal-lg"
              >
                {/* Activity Summary */}
                <div className="flex items-start gap-3 mb-6 pb-5 border-b border-gray-100 dark:border-slate-800/60">
                  {coverSrc ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={coverSrc}
                      alt={localized(activity, 'title')}
                      width={64}
                      height={64}
                      loading="lazy"
                      decoding="async"
                      className="w-16 h-16 rounded-xl object-cover shrink-0"
                    />
                  ) : (
                    <div className="w-16 h-16 rounded-xl bg-gray-100 dark:bg-slate-800 flex items-center justify-center shrink-0">
                      <MapPin className="h-6 w-6 text-gray-300 dark:text-slate-600" />
                    </div>
                  )}
                  <div className="min-w-0">
                    {/* On phones the whole title shows (it is what the customer is
                        paying for) and wraps, long words included; from sm up it
                        stays on one line as before. */}
                    <p className="user-text sm:truncate font-semibold text-gray-900 dark:text-white text-sm leading-tight">
                      {/* Link back to the activity page (same slug) so the
                          customer can re-check details without the back button.
                          Phones: padding makes it 44px to tap, the negative
                          margin keeps the lines where they were. */}
                      <Link href={`/activity/${slug}`} className="hover:text-jadwal-primary hover:underline transition-colors max-sm:inline-block max-sm:min-w-11 max-sm:py-3.5 max-sm:-my-3.5">
                        {localized(activity, 'title')}
                      </Link>
                    </p>
                    {activity.category && (
                      <p className="text-xs text-gray-400 dark:text-slate-500 mt-0.5 truncate">
                        {localized(activity.category, 'name')}
                      </p>
                    )}
                    {activity.vendor && (
                      <p className="user-text sm:truncate text-xs text-sky-600 dark:text-sky-400 mt-0.5">
                        {localized(activity.vendor, 'businessName')}
                      </p>
                    )}
                  </div>
                </div>

                {/* Booking Summary */}
                {(isHourly ? (selectedDate && selectedSlot) : (checkIn && checkOut)) && (
                  <div className="mb-5 pb-4 border-b border-gray-100 dark:border-slate-800/60 space-y-2 text-sm">
                    {isHourly ? (
                      <>
                        <div className="flex items-center justify-between gap-3">
                          <span className="text-gray-500 dark:text-slate-400">{t('booking.date')}</span>
                          <span className="text-gray-900 dark:text-white font-medium text-end">{formatDate(selectedDate!, fmtLocale)}</span>
                        </div>
                        <div className="flex items-center justify-between gap-3">
                          <span className="text-gray-500 dark:text-slate-400">{t('booking.time')}</span>
                          <span className="text-gray-900 dark:text-white font-medium text-end">
                            {formatTime(selectedSlot!)}
                            {selectedSlotEnd && slotHours > (activity.durationValue ?? 0) ? (
                              <>
                                {' — '}
                                {formatTime(selectedSlotEnd)}
                              </>
                            ) : null}
                            {activity.durationValue && (
                              <span className="text-gray-400 dark:text-slate-500 font-normal ms-1">
                                ({t('booking.hoursShort', { hours: slotHours, defaultValue: '{{hours}}h' })})
                              </span>
                            )}
                          </span>
                        </div>
                      </>
                    ) : (
                      <>
                        <div className="flex items-center justify-between gap-3">
                          <span className="text-gray-500 dark:text-slate-400">{t('booking.checkIn')}</span>
                          <span className="text-gray-900 dark:text-white font-medium text-end">{formatDate(checkIn!, fmtLocale)}</span>
                        </div>
                        <div className="flex items-center justify-between gap-3">
                          <span className="text-gray-500 dark:text-slate-400">{t('booking.checkOut')}</span>
                          <span className="text-gray-900 dark:text-white font-medium text-end">{formatDate(checkOut!, fmtLocale)}</span>
                        </div>
                        <div className="flex items-center justify-between gap-3">
                          <span className="text-gray-500 dark:text-slate-400">{t('activity.duration')}</span>
                          <span className="text-sky-600 dark:text-sky-400 font-medium text-end">{nightsText(nights)}</span>
                        </div>
                      </>
                    )}
                    <div className="flex items-start justify-between gap-3">
                      <span className="shrink-0 text-gray-500 dark:text-slate-400">{t('booking.guests')}</span>
                      <span className="user-text text-gray-900 dark:text-white font-medium text-end">{hasGuestTypes ? guestSummary : guests}</span>
                    </div>
                  </div>
                )}

                {/* Price Breakdown */}
                <h3 className="font-semibold text-gray-900 dark:text-white mb-3">{t('booking.priceBreakdown')}</h3>
                {/* DAILY with no dates yet: `bookingCost` still holds the 1-night
                    fallback (see the useMemo above — unchanged), which rendered as
                    "QAR 1200 × 0 night / Total 1200.00". Display-only: show a
                    prompt instead of that misleading breakdown until dates exist. */}
                {needsDates ? (
                  <p className="text-sm text-gray-500 dark:text-slate-400">
                    {t('booking.selectDatesForTotal', {
                      defaultValue: 'Select your dates to see the total',
                    })}
                  </p>
                ) : (
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between gap-3 text-sm">
                    <span className="text-gray-500 dark:text-slate-400">{t('booking.basePrice')}</span>
                    <span className="text-gray-900 dark:text-white font-medium text-end">
                      {(bookingCost - extrasTotal) > 0
                        ? money0(bookingCost - extrasTotal)
                        : lang === 'ar' ? `— ${currencyLabel(currency, lang)}` : `${currencyLabel(currency, lang)} —`}
                    </span>
                  </div>
                  {hasGuestTypes && guestPriceLines.length > 0 && (
                    // Kids prices: one line per guest group, e.g. "Kids (3-10) · 2 × QAR 150 × 2 nights".
                    <div className="-mt-1 space-y-0.5" data-testid="breakdown-guest-lines">
                      {guestPriceLines.map((line) => (
                        <p key={line.key} className="user-text text-xs text-gray-400 dark:text-slate-500">{line.text}</p>
                      ))}
                    </div>
                  )}
                  {!hasGuestTypes && (bookingCost - extrasTotal) > 0 && (
                    <p className="text-xs text-gray-400 dark:text-slate-500 -mt-1 ps-0">
                      {isHourly
                        ? isPerUnit
                          ? `${amount0(effectivePrice)} / ${t('activity.unit')}`
                          : minGuestsApplied
                            ? [money0(effectivePrice), t('booking.guestsCountMinimum', { count: pricedGuests, defaultValue: '{{count}} guests (minimum)' })].map(bidiIsolate).join(' × ')
                            : `${amount0(effectivePrice)} × ${guests} ${t('activity.guests')}`
                        : !isPerUnit
                          // DAILY per person: "QAR 250 × 2 guests (minimum) × 1 night"
                          ? [
                              dailyMixedNightly
                                ? `(${dailyNightPrices.length <= 6 ? dailyNightPrices.map((p) => amount0(p)).join(' + ') : nightsText(nights)})`
                                : money0(effectivePrice),
                              minGuestsApplied
                                ? t('booking.guestsCountMinimum', { count: pricedGuests, defaultValue: '{{count}} guests (minimum)' })
                                : t('booking.guestsCount', { count: pricedGuests, defaultValue: '{{count}} guests' }),
                              ...(dailyMixedNightly ? [] : [nightsText(nights)]),
                            ].map(bidiIsolate).join(' × ')
                          : dailyMixedNightly
                            ? (dailyNightPrices.length <= 6
                                ? dailyNightPrices.map((p) => amount0(p)).join(' + ')
                                : nightsText(nights))
                            : `${amount0(effectivePrice)} × ${nightsText(nights)}`
                      }
                    </p>
                  )}
                  {minGuestsApplied && (bookingCost - extrasTotal) > 0 && (
                    <p className="text-xs font-medium text-amber-700 dark:text-amber-400 -mt-1">
                      {t('booking.minChargeNote', { count: minGuests, defaultValue: 'Minimum charge: {{count}} guests' })}
                    </p>
                  )}
                  {extrasTotal > 0 && (
                    <>
                      {/* One line per add-on: "Vip cabin · 100 × 3 guests · +QAR 300" */}
                      {extras.lines.map((line) => (
                        <div key={line.svc.name} data-testid="breakdown-addon" className="flex items-center max-sm:items-start justify-between gap-2 text-xs">
                          {/* Phones: the add-on name wraps (long words too) instead of being cut. */}
                          <span className="text-gray-500 dark:text-slate-400 user-text sm:truncate">
                            {localized(line.svc, 'name')} · {line.mode === 'perBooking'
                              ? t('booking.addonPerBooking', { defaultValue: 'per booking' })
                              : `${amount0(line.unitPrice)} × ${t('booking.guestsCount', { count: line.qty, defaultValue: '{{count}} guests' })}`}
                          </span>
                          <span className="text-gray-700 dark:text-slate-200 font-medium whitespace-nowrap">{withSign('+', money0(line.total), lang)}</span>
                        </div>
                      ))}
                      <div className="flex items-center justify-between gap-3 text-sm">
                        <span className="text-gray-500 dark:text-slate-400">{t('booking.extras')}</span>
                        <span className="text-gray-900 dark:text-white font-medium whitespace-nowrap">{withSign('+', money0(extrasTotal), lang)}</span>
                      </div>
                    </>
                  )}
                  {/* Coupon discount */}
                  {appliedCoupon && (
                    <div className="flex items-center justify-between gap-3 text-sm">
                      <div className="flex min-w-0 items-center gap-1.5">
                        {/* A code is up to 50 characters with no space: it breaks instead of pushing the amount off the card. */}
                        <span className="user-text text-emerald-600 dark:text-emerald-400">{t('booking.couponCode')} (<bdi>{appliedCoupon.code}</bdi>)</span>
                        <button type="button" onClick={handleRemoveCoupon} className={removeButtonClass}>{t('booking.remove')}</button>
                      </div>
                      <span className="shrink-0 whitespace-nowrap text-emerald-600 dark:text-emerald-400 font-medium">{withSign('-', money2(appliedCoupon.discount), lang)}</span>
                    </div>
                  )}
                  {/* Voucher discount */}
                  {selectedVoucher && (
                    <div className="flex items-center justify-between gap-3 text-sm">
                      <div className="flex min-w-0 items-center gap-1.5">
                        <span className="min-w-0 text-purple-600 dark:text-purple-400">{t('booking.useVoucher')}</span>
                        <button type="button" onClick={() => setSelectedVoucher(null)} className={removeButtonClass}>{t('booking.remove')}</button>
                      </div>
                      <span className="shrink-0 whitespace-nowrap text-purple-600 dark:text-purple-400 font-medium">{withSign('-', money2(selectedVoucher.discount), lang)}</span>
                    </div>
                  )}
                </div>
                )}

                {/* Vendor coupon code input — only show when logged in and no voucher selected */}
                {!appliedCoupon && !selectedVoucher && user && (
                  <div className="mt-3">
                    <div className="flex gap-2">
                      <input
                        type="text"
                        value={couponInput}
                        onChange={(e) => { setCouponInput(e.target.value.toUpperCase()); setCouponError(''); }}
                        placeholder={t('booking.couponCode')}
                        maxLength={50}
                        // dir="auto": a code typed on an Arabic page keeps its
                        // order ("50-OFF", not "OFF-50"); rtl:text-right keeps
                        // the Arabic placeholder on the right while it is empty.
                        dir="auto"
                        // min-w-0: a text field is about 180px wide by default and
                        // pushed Apply off a 320px screen.
                        className="flex-1 min-w-0 max-sm:min-h-11 px-3 py-2 bg-white dark:bg-slate-900 border border-gray-200 dark:border-slate-700 rounded-xl text-sm text-gray-900 dark:text-white placeholder:text-gray-400 outline-none focus:border-blue-500 uppercase rtl:text-right"
                      />
                      <button
                        type="button"
                        onClick={handleApplyCoupon}
                        disabled={!couponInput.trim() || couponLoading}
                        className="shrink-0 max-sm:min-h-11 px-4 py-2 bg-gray-900 dark:bg-slate-700 hover:bg-gray-800 dark:hover:bg-slate-600 text-white text-sm font-medium rounded-xl transition-colors disabled:opacity-40 cursor-pointer"
                      >
                        {couponLoading ? '...' : t('booking.apply')}
                      </button>
                    </div>
                    {couponError && <p className="text-xs text-red-500 mt-1">{couponError}</p>}
                  </div>
                )}

                {/* Platform voucher toggle — show if customer has claimed vouchers and no vendor coupon applied */}
                {user && myVouchers.length > 0 && !appliedCoupon && (
                  <div className="mt-3 space-y-2">
                    <p className="text-xs font-semibold text-gray-500 dark:text-slate-400 uppercase tracking-wider rtl:tracking-normal">{t('booking.useVoucher')}</p>
                    {myVouchers.map((v) => {
                      const isSelected = selectedVoucher?.claimId === v.claimId;
                      // Wording only; the discount itself is worked out below, unchanged.
                      const label = v.discountType === 'PERCENTAGE'
                        ? v.maxDiscount
                          ? t('booking.voucherPercentOffMax', { value: v.discountValue, max: v.maxDiscount, defaultValue: '{{value}}% off (max {{max}})' })
                          : t('booking.voucherPercentOff', { value: v.discountValue, defaultValue: '{{value}}% off' })
                        : t('booking.voucherAmountOff', { value: v.discountValue, currency: currencyLabel(currency, lang), defaultValue: '{{value}} {{currency}} off' });
                      const tooLow = v.minOrderAmount ? bookingCost < v.minOrderAmount : false;

                      // Calculate voucher discount for preview
                      let vDiscount = 0;
                      if (v.discountType === 'PERCENTAGE') {
                        vDiscount = bookingCost * v.discountValue / 100;
                        if (v.maxDiscount) vDiscount = Math.min(vDiscount, v.maxDiscount);
                      } else {
                        vDiscount = Math.min(v.discountValue, bookingCost);
                      }
                      vDiscount = Math.round(vDiscount * 100) / 100;

                      return (
                        <button
                          key={v.claimId}
                          type="button"
                          disabled={tooLow}
                          onClick={() => {
                            if (isSelected) {
                              setSelectedVoucher(null);
                            } else {
                              setSelectedVoucher({ claimId: v.claimId, couponId: v.couponId, discount: vDiscount, discountType: v.discountType, discountValue: v.discountValue, maxDiscount: v.maxDiscount });
                              setCouponInput('');
                              setCouponError('');
                            }
                          }}
                          className={`w-full flex items-center justify-between gap-2 px-3 py-2.5 max-sm:min-h-11 rounded-xl border-2 text-sm transition-all cursor-pointer ${
                            isSelected
                              ? 'border-purple-500 bg-purple-50 dark:bg-purple-900/20'
                              : tooLow
                                ? 'border-gray-100 dark:border-slate-800 opacity-50 cursor-not-allowed'
                                : 'border-gray-200 dark:border-slate-700 hover:border-purple-300 dark:hover:border-purple-700'
                          }`}
                        >
                          <span className={`min-w-0 text-start font-medium ${isSelected ? 'text-purple-700 dark:text-purple-300' : 'text-gray-700 dark:text-slate-300'}`}>
                            {label}
                          </span>
                          <span className={`shrink-0 text-xs ${isSelected ? 'text-purple-600 dark:text-purple-400 font-semibold' : 'text-gray-400 dark:text-slate-500'}`}>
                            {isSelected
                              ? withSign('-', money2(vDiscount), lang)
                              : tooLow
                                ? t('booking.voucherMin', { amount: v.minOrderAmount, defaultValue: 'Min. {{amount}}' })
                                : t('booking.apply')}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                )}

                {/* Loyalty Points Redemption — one toggle, three outcomes:
                    full coverage (fee waived), PARTIAL (redeem the whole
                    balance, pay the difference, fee kept), or locked when the
                    balance is below the minimum. ON redeems min(balance,
                    requiredPoints) — as much as helps, capped at full. */}
                {user && canRedeemPoints && bookingCost > 0 && canSubmit && (
                  <div className="mt-4 pt-4 border-t border-gray-100 dark:border-slate-800/60">
                    <div className="flex items-center justify-between gap-3">
                      <div className="flex items-center gap-2 min-w-0">
                        <Award className="h-4 w-4 text-amber-500 shrink-0" aria-hidden="true" />
                        <div className="min-w-0">
                          <p className="text-sm font-medium text-gray-700 dark:text-slate-300">
                            {t('loyalty.usePoints', { defaultValue: 'Pay with Wanasa points' })}
                          </p>
                          <p className="text-xs text-gray-500 dark:text-slate-400 mt-0.5">
                            {isFullCoverage
                              ? t('loyalty.needsPoints', {
                                  defaultValue: 'Needs {{n}} points · service fee waived',
                                  // formatAmount: Western digits like every price here,
                                  // whatever the phone's own language is.
                                  n: formatAmount(requiredPoints, { decimals: 'always' }),
                                })
                              : canUsePoints
                                // One {{amount}} ("QAR 50.00" / "50.00 ر.ق") so each
                                // language puts the currency on its own side.
                                ? t('loyalty.partialPointsSave', {
                                    defaultValue: 'Use your {{have}} points · save {{amount}}, pay the rest',
                                    have: formatAmount(pointsBalance, { decimals: 'always' }),
                                    amount: money2(redeemablePoints * qarPerPoint),
                                  })
                                : t('loyalty.belowMinPoints', {
                                    defaultValue: 'You have {{have}} · minimum {{min}} points to redeem',
                                    have: formatAmount(pointsBalance, { decimals: 'always' }),
                                    min: formatAmount(minRedemption),
                                  })}
                          </p>
                        </div>
                      </div>
                      {/* The button is the tap area (44px tall on phones); the
                          track inside it keeps its size. */}
                      <button
                        type="button"
                        role="switch"
                        aria-checked={usePoints}
                        aria-label={t('loyalty.usePoints', { defaultValue: 'Pay with Wanasa points' })}
                        aria-disabled={!canUsePoints}
                        disabled={!canUsePoints}
                        onClick={() => canUsePoints && setUsePoints(!usePoints)}
                        className={`inline-flex shrink-0 items-center rounded-full max-sm:min-h-11 ${canUsePoints ? 'cursor-pointer' : 'cursor-not-allowed'}`}
                      >
                        <span
                          className={`relative inline-flex h-6 w-11 shrink-0 rounded-full border-2 border-transparent transition-colors duration-200 ${
                            !canUsePoints
                              ? 'bg-gray-200 dark:bg-slate-700 opacity-60'
                              : usePoints
                                ? 'bg-amber-500'
                                : 'bg-gray-200 dark:bg-slate-700'
                          }`}
                        >
                          {/* rtl: the knob starts at the right edge, so "on" moves it left. */}
                          <span className={`pointer-events-none inline-block h-5 w-5 rounded-full bg-white shadow-sm transition-transform duration-200 ${
                            usePoints ? 'translate-x-5 rtl:-translate-x-5' : 'translate-x-0'
                          }`} />
                        </span>
                      </button>
                    </div>
                  </div>
                )}

                {/* Points discount line in breakdown */}
                {usePoints && pointsDiscount > 0 && (
                  <div className="flex items-center justify-between gap-3 text-sm mt-2">
                    <div className="flex min-w-0 items-center gap-1.5">
                      <span className="min-w-0 text-amber-600 dark:text-amber-400">{t('loyalty.pointsDiscount')}</span>
                      <button type="button" onClick={() => { setUsePoints(false); setRedeemPoints(0); }} className={removeButtonClass}>{t('booking.remove')}</button>
                    </div>
                    <span className="shrink-0 whitespace-nowrap text-amber-600 dark:text-amber-400 font-medium">{withSign('-', money2(pointsDiscount), lang)}</span>
                  </div>
                )}

                {/* Service fee line — hidden when the customer redeems
                    enough Wanasa points to fully cover the activity price.
                    The platform waives the fee as a loyalty incentive, so
                    showing "QAR 5" alongside "Waived" would be misleading.
                    The waived-fee state renders a purple note instead. */}
                {serviceFee > 0 && !serviceFeeWaived && (
                  <div className="flex items-center justify-between gap-3 text-sm mt-2">
                    <span className="text-gray-500 dark:text-slate-400">
                      {t('booking.serviceFee', { defaultValue: 'Service fee' })}
                    </span>
                    <span className="text-gray-900 dark:text-white font-medium whitespace-nowrap">
                      {money0(serviceFee)}
                    </span>
                  </div>
                )}
                {serviceFeeWaived && serviceFee > 0 && (
                  <div className="flex items-center justify-between gap-3 text-sm mt-2">
                    <span className="inline-flex items-center gap-1.5 text-purple-600 dark:text-purple-400">
                      {t('booking.serviceFee', { defaultValue: 'Service fee' })}
                    </span>
                    <span className="text-purple-600 dark:text-purple-400 font-medium text-end">
                      {t('booking.feeWaived', { defaultValue: 'Waived with Wanasa' })}
                    </span>
                  </div>
                )}

                {/* Total */}
                <div className="mt-4 pt-4 border-t border-jadwal-border-subtle flex items-baseline justify-between gap-3">
                  <span className="font-semibold text-jadwal-text">
                    {t('booking.total')}
                  </span>
                  <span className="font-display text-2xl font-bold tracking-[-0.5px] rtl:tracking-normal text-jadwal-text tabular-nums text-end">
                    {bookingCost > 0 && !needsDates
                      ? isPointsOnly
                        ? t('booking.paidWithPoints', { defaultValue: 'Paid with points' })
                        : money2(cashDue)
                      : '—'}
                  </span>
                </div>

                {/* Earn-on-complete preview. You earn only on the CASH you pay:
                    the points-redeemed portion earns nothing (no infinite loop).
                    A FULL points booking (isPointsOnly) earns 0 → hidden; a
                    PARTIAL booking still earns on the remaining cash share. */}
                {user &&
                !isPointsOnly &&
                loyaltyData &&
                loyaltyData.pointsPerQar > 0 &&
                bookingCost > 0 &&
                !needsDates ? (
                  <div className="mt-3 flex items-center gap-1.5 text-[11px] text-jadwal-accent-text justify-end">
                    <Gift
                      className="h-3 w-3 shrink-0 text-jadwal-accent"
                      aria-hidden="true"
                    />
                    <span className="min-w-0 text-end">
                      {t('booking.earnOnComplete', {
                        defaultValue:
                          "You'll earn {{n}} points when this completes",
                        // Mirror the backend earn basis EXACTLY (LoyaltyService
                        // .computeEarnedPoints): earn on the CASH paid only —
                        // price minus coupon/voucher AND the points-redeemed
                        // portion. Points are QAR-denominated (1 pt = 1 QAR), so
                        // this is rounded to 2 dp — NOT floored (a 90 QAR booking
                        // earns 0.90, not 0). A full-points booking earns 0
                        // (hidden by isPointsOnly above).
                        // formatAmount: still two decimals, with the thousands
                        // separator the other points figures on this card have.
                        n: formatAmount(
                          Math.round(
                            Math.max(
                              0,
                              bookingCost -
                                (appliedCoupon?.discount ?? 0) -
                                (selectedVoucher?.discount ?? 0) -
                                pointsDiscount,
                            ) * loyaltyData.pointsPerQar * 100,
                          ) / 100,
                          { decimals: 'always' },
                        ),
                      })}
                    </span>
                  </div>
                ) : null}

                {/* Submit — login gate is here, not before */}
                {user?.role === 'ADMIN' || user?.role === 'VENDOR' ? (
                  <div className="mt-5 py-3 px-4 bg-jadwal-surface-muted rounded-xl text-center">
                    <p className="text-sm text-jadwal-text-muted">
                      {user?.role === 'ADMIN'
                        ? t('activity.adminsCannotBook')
                        : t('activity.vendorsCannotBook')}
                    </p>
                  </div>
                ) : (
                  <Button
                    full
                    size="lg"
                    // The longest label ("Confirm booking with Wanasa points") is
                    // wider than a phone's button: it wraps instead of spilling out.
                    className="mt-5 h-auto min-h-[52px] py-2 whitespace-normal text-center"
                    onClick={handleSubmit}
                    disabled={!canSubmit || bookMutation.isPending || !!user?.needsTermsAcceptance}
                    loading={bookMutation.isPending}
                    iconEnd={
                      <ChevronRight className="h-4 w-4 rtl:rotate-180" aria-hidden="true" />
                    }
                  >
                    {!user
                      ? t('booking.loginToBook')
                      : isPointsOnly
                        ? t('booking.confirmWithPoints', { defaultValue: 'Confirm booking with Wanasa points' })
                        : t('booking.confirmAndPay')}
                  </Button>
                )}

                {/* Signed-out helper: tells the customer what "Continue to Book"
                    leads to (a 10-second Google/email sign-in), so the login
                    redirect doesn't read as a dead end. Same muted style as the
                    terms note below. */}
                {!user ? (
                  <p className="text-[11px] text-jadwal-text-muted text-center mt-3">
                    {t('booking.loginToBookHelper')}
                  </p>
                ) : null}

                <p className="text-[11px] text-jadwal-text-muted text-center mt-3">
                  {/* Same sentence as before; the word "Terms" now links to the
                      Terms page (LocaleLink keeps /ar/terms on the Arabic site). */}
                  {t('booking.termsNotePrefix', {
                    defaultValue: 'By confirming you agree to our ',
                  })}
                  {/* Phones: a 44px tap area around the word; the negative margins
                      leave the sentence looking the same. */}
                  <Link
                    href="/terms"
                    className="underline underline-offset-2 hover:text-jadwal-primary transition-colors max-sm:inline-flex max-sm:min-h-11 max-sm:items-center max-sm:px-2 max-sm:-mx-2 max-sm:-my-3"
                  >
                    {t('booking.termsNoteLink', { defaultValue: 'Terms' })}
                  </Link>
                </p>
              </motion.div>
            </div>
          </div>
        </div>
      </div>

      <Footer />

      <BookingPhoneModal
        isOpen={showPhoneModal}
        onClose={() => {
          setPhoneSubmitError(null);
          setPhoneSubmitAction(null);
          setShowPhoneModal(false);
        }}
        onSubmit={(phone) => {
          // Persist the phone for any subsequent retry/edit AND submit the
          // booking immediately with the freshly-entered value. We can't
          // rely on bookingPhone state here — React batches setState, so
          // a follow-up handleSubmit() in the same tick would still see ''.
          //
          // The pop-up now STAYS OPEN until the booking POST settles: success
          // navigates to /bookings/<id> (onSuccess closes it first), failure
          // shows the server's message under the field with the number kept,
          // instead of closing and leaving the customer on the booking page
          // with only a toast. The POST itself is unchanged.
          setBookingPhone(phone);
          setPhoneSubmitError(null);
          setPhoneSubmitAction(null);
          submitWithPhone(phone);
        }}
        submitting={bookMutation.isPending}
        submitError={phoneSubmitError}
        submitErrorAction={phoneSubmitAction}
        initialPhone={user?.phone || ''}
        detectedCountryIso={geoCountry?.isoCode}
      />
    </div>
  );
}
