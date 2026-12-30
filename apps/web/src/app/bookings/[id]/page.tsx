'use client';

import { useEffect, useState, useCallback, useRef } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import Link from 'next/link';
import {
  AlertCircle,
  ArrowLeft,
  Calendar,
  CheckCircle,
  Clock,
  Coins,
  MapPin,
  Sparkles,
  Tag,
  Users,
  XCircle,
} from 'lucide-react';
import { motion } from 'framer-motion';
import api from '@/lib/api';
import { fbTrack } from '@/lib/fb-pixel';
import { GA4_MEASUREMENT_ID } from '@/lib/gtag';
import { localized } from '@/lib/localize';
import { getApiError } from '@/lib/api-error';
import { isAllowedPay2mFormAction } from '@/lib/pay2m';
import Navbar from '@/components/navbar';
import Footer from '@/components/footer';
import { BookingEmailOtpModal } from '@/components/booking-email-otp-modal';
import { BankConfirmingBanner } from '@/components/bank-confirming-banner';
import { isAwaitingBankConfirmation } from '@/lib/booking-gateway';
import { useToast } from '@/components/toast';
import { Badge, Button } from '@/components/ui';
import { formatGuestLines } from '@/lib/guest-types';
import { dateLocale } from '@/lib/date-locale';
import { currencyLabel, formatAmount, formatMoney } from '@/lib/money';
import { addressParts, displayableAddress } from '@/lib/location';
import { localePath } from '@/lib/locale-path';

// ─── Countdown hook ───────────────────────────────────────────────────────────

/** English fallback for a refund method made outside the website (the locale files carry EN/AR). */
const REFUND_METHOD_FALLBACK: Record<string, string> = {
  BANK_TRANSFER: 'bank transfer',
  CASH: 'cash',
  CARD_PAY2M: 'card refund',
  OTHER: 'another method',
};

function useCountdown(reservedUntil: string | null) {
  const [secondsLeft, setSecondsLeft] = useState<number | null>(null);

  useEffect(() => {
    if (!reservedUntil) return;
    const tick = () => {
      const diff = Math.max(
        0,
        Math.floor(
          (new Date(reservedUntil).getTime() - Date.now()) / 1000,
        ),
      );
      setSecondsLeft(diff);
    };
    tick();
    const interval = setInterval(tick, 1000);
    return () => clearInterval(interval);
  }, [reservedUntil]);

  return secondsLeft;
}

function formatCountdown(seconds: number) {
  const m = Math.floor(seconds / 60)
    .toString()
    .padStart(2, '0');
  const s = (seconds % 60).toString().padStart(2, '0');
  return `${m}:${s}`;
}

// ─── Status → Badge variant ───────────────────────────────────────────────────

const STATUS_VARIANT: Record<
  string,
  'warning' | 'success' | 'neutral' | 'danger'
> = {
  PENDING: 'warning',
  CONFIRMED: 'success',
  COMPLETED: 'neutral',
  CANCELLED: 'danger',
};

// ─── Row helper ───────────────────────────────────────────────────────────────

function DetailRow({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <div className="px-5 py-4 border-b border-jadwal-border-subtle last:border-0">
      <p className="text-[11px] text-jadwal-text-muted uppercase tracking-[0.4px] mb-1">
        {label}
      </p>
      {children}
    </div>
  );
}

// ─── Skeleton ─────────────────────────────────────────────────────────────────

function BookingDetailSkeleton() {
  return (
    <div className="space-y-4 animate-pulse">
      <div className="h-8 w-48 bg-jadwal-surface-muted rounded-xl" />
      <div className="h-24 rounded-2xl bg-jadwal-surface-muted" />
      <div className="h-64 rounded-2xl bg-jadwal-surface-muted" />
      <div className="h-32 rounded-2xl bg-jadwal-surface-muted" />
    </div>
  );
}

// ─── Page ─────────────────────────────────────────────────────────────────────

export default function BookingDetailPage() {
  const { t, i18n } = useTranslation();
  const isRtl = i18n.language === 'ar';
  const lang = isRtl ? 'ar' : 'en';
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const { toast } = useToast();
  const queryClient = useQueryClient();

  const { data: booking, isLoading, isError } = useQuery({
    queryKey: ['booking', id],
    queryFn: () => api.get(`/bookings/my/${id}`).then((r) => r.data),
    enabled: !!id,
    staleTime: 20_000,
    refetchInterval: (query) => {
      const status = query.state.data?.status;
      return status === 'PENDING' ? 10_000 : false;
    },
  });

  const secondsLeft = useCountdown(booking?.reservedUntil ?? null);
  const isExpired = secondsLeft === 0 && booking?.status === 'PENDING';
  // The gateway reported the payment but the site has not confirmed it yet:
  // show "being confirmed with your bank", hide Pay / Cancel / the countdown.
  const awaitingBank = isAwaitingBankConfirmation(booking);

  const [showCancelConfirm, setShowCancelConfirm] = useState(false);
  const [cancelling, setCancelling] = useState(false);

  // Email-OTP gate. Booking-create auto-sends a 6-digit code to the
  // customer's email; they must verify before /payment/initiate will
  // hand them a PAY2M token. We auto-open the modal as soon as we know
  // the booking is PENDING + not yet verified, so the customer never
  // sees a "Pay" button that mysteriously fails.
  const needsEmailOtp =
    booking?.status === 'PENDING' && !booking?.emailOtpVerifiedAt && !awaitingBank;
  const [showEmailOtpModal, setShowEmailOtpModal] = useState(false);
  useEffect(() => {
    if (needsEmailOtp) setShowEmailOtpModal(true);
  }, [needsEmailOtp]);

  // Meta Pixel: Purchase fires once when the booking is CONFIRMED — covers both
  // card-paid and points-only bookings (both land here confirmed) and never
  // fires on PENDING/failed ones. sessionStorage guard prevents a re-fire on
  // revisit. No-ops unless the pixel loaded after cookie consent.
  useEffect(() => {
    if (booking?.status !== 'CONFIRMED' || !id) return;
    const key = `fb_purchase_${id}`;
    try {
      if (sessionStorage.getItem(key)) return;
      sessionStorage.setItem(key, '1');
    } catch {
      // sessionStorage unavailable — fall through (at worst a rare double-count).
    }
    const cur = booking.currencyCode ?? booking.activity?.country?.currencyCode ?? 'QAR';
    const value = Number(booking.totalPrice ?? 0) + Number(booking.serviceFee ?? 0);
    fbTrack('Purchase', { currency: cur, value });
  }, [booking, id]);

  // Item 10 — purchase measurement for Clarity + GA4, same trigger as the Meta
  // Purchase above (status CONFIRMED: card-paid or points-only). Each sink has
  // its own once-per-tab guard, set only when that sink actually fired, so a
  // tag that loads late (consent accepted on this page) still gets the event.
  useEffect(() => {
    if (booking?.status !== 'CONFIRMED' || !id) return;
    const once = (key: string, fire: () => void) => {
      try {
        if (sessionStorage.getItem(key)) return;
        fire();
        sessionStorage.setItem(key, '1');
      } catch {
        fire(); // sessionStorage unavailable — at worst a rare double-count
      }
    };

    // Clarity custom event. NOTE: Clarity is intentionally NOT loaded on
    // /bookings/* (privacy block-list, lib/clarity.ts), so this only records
    // when Clarity happens to be present; GA4 below is the reliable signal.
    if (typeof window.clarity === 'function') {
      once(`clarity_purchase_${id}`, () => window.clarity!('event', 'purchase_success'));
    }

    // GA4 `purchase`. transaction_id = booking id, which also lets GA4 itself
    // de-dupe across devices/reloads. send_to keeps it off the Ads tag (Ads
    // conversions need their own label). No personal data in params.
    if (typeof window.gtag === 'function' && GA4_MEASUREMENT_ID) {
      const currency = booking.currencyCode ?? booking.activity?.country?.currencyCode ?? 'QAR';
      const value = Number(booking.totalPrice ?? 0) + Number(booking.serviceFee ?? 0);
      once(`ga_purchase_${id}`, () =>
        window.gtag!('event', 'purchase', {
          send_to: GA4_MEASUREMENT_ID,
          transaction_id: String(id),
          value,
          currency,
          items: [
            {
              item_id: booking.activity?.slug ?? booking.activityId ?? 'activity',
              item_name: booking.activity?.titleEn ?? booking.activity?.slug ?? 'Activity',
              price: value,
              quantity: 1,
            },
          ],
        }),
      );
    }
  }, [booking, id]);

  const handleOtpVerified = useCallback(() => {
    setShowEmailOtpModal(false);
    // Refetch so emailOtpVerifiedAt flips to a value and the page state
    // (PaymentButton enabled, verify-email banner removed) updates.
    queryClient.invalidateQueries({ queryKey: ['booking', id], refetchType: 'all' });
  }, [id, queryClient]);

  const handleCancelReservation = useCallback(async () => {
    setCancelling(true);
    try {
      const { data } = await api.delete(`/bookings/${id}/cancel`);
      // refetchType: 'all' so the inactive /bookings list query (we're
      // about to navigate there) refetches immediately instead of
      // waiting for mount. Default 'active' left the list showing the
      // stale pre-cancel row.
      await queryClient.invalidateQueries({ queryKey: ['my-bookings'], refetchType: 'all' });
      queryClient.invalidateQueries({ queryKey: ['booking', id], refetchType: 'all' });
      // Points refund (booking cancel returns redeemed points).
      queryClient.invalidateQueries({ queryKey: ['user-points-checkout'], refetchType: 'all' });
      queryClient.invalidateQueries({ queryKey: ['loyalty'], refetchType: 'all' });
      // Seat freed — availability caches must refresh.
      queryClient.invalidateQueries({ queryKey: ['hourly-slots'], refetchType: 'all' });
      queryClient.invalidateQueries({ queryKey: ['hourly-cal'], refetchType: 'all' });
      queryClient.invalidateQueries({ queryKey: ['calendar'], refetchType: 'all' });
      if (data?.status === 'REFUND_PENDING') {
        toast(t('booking.toast.cancelSubmitted'), 'success');
      } else {
        toast(t('booking.toast.cancelled'), 'success');
      }
      setShowCancelConfirm(false);
      router.push('/bookings');
    } catch {
      toast(t('booking.toast.cancelFailed'), 'error');
      setCancelling(false);
    }
  }, [id, router, toast, queryClient]);

  // Arabic month names with the same Western digits as the prices. Worked out
  // here, below the callbacks: above them the React Compiler lint reports that
  // it can no longer keep their memoization.
  const locale = dateLocale(lang, 'en-GB');
  const currency =
    booking?.currencyCode ?? booking?.activity?.country?.currencyCode ?? 'QAR';
  // Pricing breakdown fields. Under the current accounting, totalPrice
  // carries the full vendor-earned amount for every booking (including
  // Wanasa-paid ones — the platform backs points with cash so vendors get
  // their share regardless). nominal = totalPrice + couponDiscount;
  // pointsDiscount must NOT be added — it's the customer-side saving, not
  // an addition to the activity value.
  const pointsUsed = Number(booking?.pointsRedeemed || 0);
  const pointsValue = Number(booking?.pointsDiscount || 0);
  const couponValue = Number(booking?.couponDiscount || 0);
  const nominalSubtotal = booking
    ? Number(booking.totalPrice) + couponValue
    : 0;
  const cashPaid = Number(booking?.payment?.amount || 0);
  const paidWithWanasa = booking?.payment?.method === 'WANASA_POINTS';
  // What the customer actually pays: activity price (already post-coupon) +
  // service fee − the Wanasa points discount. Points are NOT baked into
  // totalPrice, so they must be subtracted here — otherwise the "You paid"
  // total ignores the redemption the breakdown shows just above it (e.g. a
  // 1-point redeem on a 300 + 5 booking would wrongly read 305 instead of 304).
  const total = booking
    ? Math.round((Number(booking.totalPrice) + Number(booking.serviceFee) - pointsValue) * 100) / 100
    : 0;
  const statusVariant =
    booking && STATUS_VARIANT[booking.status]
      ? STATUS_VARIANT[booking.status]
      : 'warning';
  const statusLabel = booking
    ? t(`booking.status.${booking.status.toLowerCase()}`, {
        defaultValue:
          booking.status.charAt(0) + booking.status.slice(1).toLowerCase(),
      })
    : '';
  // Display only: the currency name follows the page language, two decimals as before.
  const money = (amount: number) =>
    formatMoney(amount, currency, lang, { decimals: 'always' });
  // A map link pasted as the address shows as a short link, never as raw text.
  const rawAddress: string | null = booking?.activity?.locationAddress || null;
  const address = addressParts(rawAddress);
  // A bare "lat, lng" pair has no readable part; this page has no map to fall
  // back on, so it stays as the vendor typed it.
  const addressText =
    address.text ??
    (rawAddress && !address.url && !displayableAddress(rawAddress) ? rawAddress : null);

  return (
    <div className="min-h-screen bg-jadwal-bg flex flex-col font-outfit">
      <Navbar variant="solid" />

      <main className="flex-1 pt-24 pb-16">
        <div className="max-w-2xl mx-auto px-4 sm:px-6">
          {/* Back */}
          <button
            type="button"
            onClick={() => router.back()}
            className="inline-flex items-center gap-2 text-sm font-semibold text-jadwal-text-muted hover:text-jadwal-primary transition-colors mb-6 max-sm:min-h-11 max-sm:mb-3"
          >
            <ArrowLeft className="w-4 h-4 rtl:-scale-x-100" aria-hidden="true" />
            {t('booking.myBookings')}
          </button>

          {/* Loading */}
          {isLoading ? <BookingDetailSkeleton /> : null}

          {/* Error */}
          {isError && !isLoading ? (
            <div className="rounded-2xl bg-jadwal-surface border border-jadwal-border-subtle py-16 text-center">
              <p className="text-sm text-jadwal-text-muted">
                {t('booking.bookingNotFound')}
              </p>
              <Link
                href="/bookings"
                className="text-xs text-jadwal-primary hover:underline mt-2 inline-block max-sm:inline-flex max-sm:min-h-11 max-sm:items-center max-sm:px-3"
              >
                {t('booking.backToBookings')}
              </Link>
            </div>
          ) : null}

          {/* Content */}
          {!isLoading && booking ? (
            <motion.div
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              className="space-y-4"
            >
              {/* Header */}
              <div className="flex items-start justify-between gap-3 flex-wrap">
                <div className="min-w-0">
                  <h1 className="font-display text-[22px] md:text-[28px] font-semibold tracking-[-0.6px] md:tracking-[-0.8px] text-jadwal-text leading-[1.2] m-0">
                    {/* The reference is Latin: isolated so "#" stays in front of it in Arabic. */}
                    {t('booking.booked')} <bdi dir="ltr">#{booking.ref}</bdi>
                  </h1>
                  <p
                    className="text-sm text-jadwal-text-muted mt-1"
                    suppressHydrationWarning
                  >
                    {t('booking.booked')}{' '}
                    {new Date(booking.createdAt).toLocaleDateString(locale, {
                      day: 'numeric',
                      month: 'short',
                      year: 'numeric',
                    })}
                  </p>
                </div>
                <Badge variant={statusVariant} className="shrink-0 whitespace-nowrap">
                  {statusLabel}
                </Badge>
              </div>

              {/* Countdown for PENDING bookings */}
              {booking.status === 'PENDING' &&
              !awaitingBank &&
              booking.reservedUntil &&
              secondsLeft != null &&
              !isExpired ? (
                <div className="rounded-2xl p-4 bg-jadwal-accent-soft border border-[rgba(181,136,32,0.25)] flex items-center gap-3">
                  <Clock
                    className="w-5 h-5 text-jadwal-accent-text shrink-0"
                    aria-hidden="true"
                  />
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-semibold text-jadwal-accent-text">
                      {t('booking.reservationHoldTitle', {
                        defaultValue: 'Reservation held',
                      })}
                    </p>
                    <p className="text-xs text-jadwal-accent-text/80 mt-0.5">
                      {t('booking.reservationHoldDesc', {
                        defaultValue:
                          'Complete payment within {{time}} to secure your spot.',
                        time: formatCountdown(secondsLeft),
                      })}
                    </p>
                  </div>
                  <div className="font-mono text-base font-bold text-jadwal-accent-text tabular-nums shrink-0">
                    {formatCountdown(secondsLeft)}
                  </div>
                </div>
              ) : null}

              {/* ── Status banners ───────────────────────────────── */}

              {awaitingBank ? <BankConfirmingBanner bookingRef={booking.ref} /> : null}

              {booking.status === 'PENDING' &&
              !awaitingBank &&
              booking.payment?.status !== 'FAILED' ? (
                <div className="rounded-2xl p-4 bg-sky-500/10 border border-sky-500/25 flex items-center gap-3">
                  <AlertCircle
                    className="w-5 h-5 text-jadwal-primary shrink-0"
                    aria-hidden="true"
                  />
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-jadwal-primary">
                      {t('booking.awaitingPayment')}
                    </p>
                    <p className="text-xs text-jadwal-primary/80 mt-0.5">
                      {t('booking.completePayment')}
                    </p>
                  </div>
                </div>
              ) : null}

              {/* An admin moved this booking: say so, with the dates it had before. */}
              {booking.reschedules?.[0] ? (
                <div className="rounded-2xl bg-amber-500/10 border border-amber-500/25 p-4 flex items-start gap-3" data-testid="booking-date-changed">
                  <Calendar className="w-5 h-5 text-jadwal-warning shrink-0 mt-0.5" aria-hidden="true" />
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-jadwal-warning">
                      {t('booking.dateChangedTitle', { defaultValue: 'Your booking date was changed' })}
                    </p>
                    <p className="text-xs text-jadwal-text-muted mt-0.5" suppressHydrationWarning>
                      {t('booking.dateChangedDesc', {
                        defaultValue: 'AL Jadwal support moved this booking on {{date}}. It was {{from}}. Everything else stays the same.',
                        date: new Date(booking.reschedules[0].createdAt).toLocaleDateString(locale, { day: 'numeric', month: 'short', year: 'numeric' }),
                        from: (() => {
                          const from = new Date(booking.reschedules[0].fromStartDatetime);
                          const dateText = from.toLocaleDateString(locale, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
                          if (booking.activity?.bookingType !== 'HOURLY') return dateText;
                          const opts = { hour: '2-digit' as const, minute: '2-digit' as const, hour12: false, timeZone: 'UTC' };
                          return `${dateText}${isRtl ? '، ' : ', '}${from.toLocaleTimeString(locale, opts)}–${new Date(booking.reschedules[0].fromEndDatetime).toLocaleTimeString(locale, opts)}`;
                        })(),
                      })}
                    </p>
                  </div>
                </div>
              ) : null}

              {booking.status === 'CONFIRMED' ? (
                <div className="rounded-2xl p-5 md:p-6 text-white relative overflow-hidden shadow-jadwal-lg bg-[linear-gradient(135deg,var(--color-emerald-500,#10b981)_0%,var(--jadwal-primary)_100%)] dark:bg-[linear-gradient(135deg,#059669_0%,#0284c7_100%)]">
                  <div
                    aria-hidden="true"
                    className="absolute -top-10 -end-10 w-48 h-48 rounded-full border-2 border-dashed border-white/20 pointer-events-none"
                  />
                  <div className="flex items-center gap-2 mb-3">
                    <CheckCircle className="w-4 h-4" aria-hidden="true" />
                    <span className="text-[11px] font-semibold uppercase tracking-[0.4px]">
                      {t('booking.bookingConfirmed')}
                    </span>
                  </div>
                  <p className="user-text font-display text-[20px] md:text-[24px] font-semibold tracking-[-0.5px] mb-1">
                    {booking.activity ? localized(booking.activity, 'title') : ''}
                  </p>
                  <p className="text-sm opacity-90">
                    {t('booking.spotSecured')}
                    {booking.payment?.paidAt ? (
                      <>
                        {' · '}
                        {t('booking.paidOn')}{' '}
                        <span suppressHydrationWarning>
                          {new Date(booking.payment.paidAt).toLocaleDateString(
                            locale,
                            {
                              month: 'short',
                              day: 'numeric',
                              year: 'numeric',
                            },
                          )}
                        </span>
                      </>
                    ) : null}
                  </p>
                </div>
              ) : null}

              {booking.status === 'PENDING' &&
              !awaitingBank &&
              booking.payment?.status === 'FAILED' ? (
                <div className="rounded-2xl bg-red-500/10 border border-red-500/25 p-4 flex items-start gap-3">
                  <XCircle
                    className="w-5 h-5 text-jadwal-danger shrink-0 mt-0.5"
                    aria-hidden="true"
                  />
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-jadwal-danger">
                      {t('booking.paymentFailed')}
                    </p>
                    <p className="text-xs text-jadwal-danger/80 mt-0.5">
                      {t('booking.paymentFailedDesc')}
                    </p>
                  </div>
                </div>
              ) : null}

              {booking.status === 'CANCELLED' &&
              booking.payment?.status === 'REFUND_PENDING' ? (
                <div className="rounded-2xl bg-amber-500/10 border border-amber-500/25 p-4 flex items-start gap-3">
                  <Clock
                    className="w-5 h-5 text-jadwal-warning shrink-0 mt-0.5"
                    aria-hidden="true"
                  />
                  {booking.cancelledBy === 'SYSTEM' ? (
                    // System auto-cancel (e.g. the spot became unavailable before
                    // the payment could be confirmed): the customer did NOT ask
                    // to cancel, so reassure them their money is coming back
                    // rather than framing it as a "refund request under review".
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-jadwal-warning">
                        {t('booking.refundQueuedTitle', {
                          defaultValue: "We couldn't confirm your booking",
                        })}
                      </p>
                      <p className="text-xs text-jadwal-warning/90 mt-0.5">
                        {t('booking.refundQueuedDesc', {
                          defaultValue:
                            'The spot became unavailable before your payment could be confirmed. Your payment of {{amount}} {{cur}} is safe — a refund has been queued and will be added to your balance as Wanasa points once processed. No action needed.',
                          amount: formatAmount(
                            booking.payment.refundAmount ??
                              booking.payment.amount ??
                              0,
                          ),
                          cur: currencyLabel(currency, lang),
                        })}
                      </p>
                    </div>
                  ) : (
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-jadwal-warning">
                        {t('booking.refundPendingTitle', {
                          defaultValue:
                            'Cancellation recorded · Awaiting vendor review',
                        })}
                      </p>
                      <p className="text-xs text-jadwal-warning/90 mt-0.5">
                        {t('booking.refundPendingDesc', {
                          defaultValue:
                            'The vendor will review your refund request. Any approved amount will be added as Wanasa points to your balance.',
                        })}
                      </p>
                    </div>
                  )}
                </div>
              ) : null}

              {booking.status === 'CANCELLED' &&
              booking.payment?.status === 'REFUNDED' &&
              booking.payment?.refundMethod ? (
                // Refund made outside the website (bank transfer, cash, card
                // refund in PAY2M, other): say how and when. No Wanasa points
                // were added for it, so never use the points wording below.
                <div className="rounded-2xl bg-emerald-500/10 border border-emerald-500/25 p-4 flex items-start gap-3">
                  <CheckCircle
                    className="w-5 h-5 text-jadwal-success shrink-0 mt-0.5"
                    aria-hidden="true"
                  />
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-jadwal-success">
                      {t('booking.refundOutsideTitle', {
                        defaultValue: 'Refunded outside the website: {{amount}} {{cur}} by {{method}} on {{date}}',
                        amount: formatAmount(booking.payment.refundAmount ?? 0),
                        cur: currencyLabel(currency, lang),
                        method: t(`booking.refundMethod.${booking.payment.refundMethod}`, {
                          defaultValue: REFUND_METHOD_FALLBACK[booking.payment.refundMethod] ?? String(booking.payment.refundMethod),
                        }),
                        date: booking.payment.refundedAt
                          ? new Date(booking.payment.refundedAt).toLocaleDateString(
                              locale,
                              { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC', numberingSystem: 'latn' } as Intl.DateTimeFormatOptions,
                            )
                          : '—',
                      })}
                    </p>
                    <p className="text-xs text-jadwal-success/90 mt-0.5">
                      {t('booking.refundOutsideDesc', {
                        defaultValue: 'This refund was made outside the website. No Wanasa points were added for it.',
                      })}
                    </p>
                  </div>
                </div>
              ) : null}

              {booking.status === 'CANCELLED' &&
              booking.payment?.status === 'REFUNDED' &&
              !booking.payment?.refundMethod ? (
                <div className="rounded-2xl bg-emerald-500/10 border border-emerald-500/25 p-4 flex items-start gap-3">
                  <Coins
                    className="w-5 h-5 text-jadwal-success shrink-0 mt-0.5"
                    aria-hidden="true"
                  />
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-jadwal-success">
                      {t('booking.refundApprovedTitle', {
                        defaultValue:
                          'Refund of {{amount}} {{cur}} added as Wanasa points',
                        amount: formatAmount(booking.payment.refundAmount ?? 0),
                        cur: currencyLabel(currency, lang),
                      })}
                    </p>
                    <p className="text-xs text-jadwal-success/90 mt-0.5">
                      {t('booking.refundApprovedDesc', {
                        defaultValue:
                          'The refund has been converted to Wanasa loyalty points and added to your balance.',
                      })}
                    </p>
                    {booking.refundDecisionNote ? (
                      <p className="user-text text-xs text-jadwal-success/90 mt-2 italic">
                        &ldquo;{booking.refundDecisionNote}&rdquo;
                      </p>
                    ) : null}
                  </div>
                </div>
              ) : null}

              {booking.status === 'CANCELLED' &&
              booking.payment?.status === 'REJECTED' ? (
                <div className="rounded-2xl bg-red-500/10 border border-red-500/25 p-4 flex items-start gap-3">
                  <XCircle
                    className="w-5 h-5 text-jadwal-danger shrink-0 mt-0.5"
                    aria-hidden="true"
                  />
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-jadwal-danger">
                      {t('booking.refundRejectedTitle', {
                        defaultValue: 'Refund request declined',
                      })}
                    </p>
                    <p className="text-xs text-jadwal-danger/80 mt-0.5">
                      {t('booking.refundRejectedDesc', {
                        defaultValue:
                          'The vendor did not approve a refund for this cancellation.',
                      })}
                    </p>
                    {booking.refundDecisionNote ? (
                      <p className="user-text text-xs text-jadwal-danger/90 mt-2 italic">
                        &ldquo;{booking.refundDecisionNote}&rdquo;
                      </p>
                    ) : null}
                  </div>
                </div>
              ) : null}

              {/* ── Details card ────────────────────────────────── */}
              <div className="rounded-2xl bg-jadwal-surface border border-jadwal-border-subtle shadow-jadwal overflow-hidden">
                <DetailRow
                  label={t('booking.activity', { defaultValue: 'Activity' })}
                >
                  <p className="user-text text-sm font-semibold text-jadwal-text">
                    {booking.activity ? localized(booking.activity, 'title') : ''}
                  </p>
                </DetailRow>

                <div className="grid grid-cols-2 border-b border-jadwal-border-subtle">
                  <div className="min-w-0 px-5 py-4 border-e border-jadwal-border-subtle">
                    <p className="text-[11px] text-jadwal-text-muted uppercase tracking-[0.4px] mb-1">
                      {booking.activity?.bookingType === 'DAILY'
                        ? t('booking.checkIn')
                        : t('booking.date')}
                    </p>
                    <p
                      className="text-sm font-medium text-jadwal-text flex items-center gap-1.5"
                      suppressHydrationWarning
                    >
                      <Calendar
                        className="w-3.5 h-3.5 shrink-0 text-jadwal-text-muted"
                        aria-hidden="true"
                      />
                      {new Date(booking.startDatetime).toLocaleDateString(
                        locale,
                        { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' },
                      )}
                    </p>
                    {/* Show activity's fixed check-in time only for DAILY
                        bookings. For HOURLY the customer's own booked time
                        range is shown in the dedicated Time block below, so
                        echoing the activity's operating window here would be
                        redundant and misleading. */}
                    {booking.activity?.bookingType === 'DAILY' && booking.activity?.checkInTime ? (
                      <p className="text-xs text-jadwal-text-muted mt-0.5 flex items-center gap-1">
                        <Clock className="w-3 h-3" aria-hidden="true" />
                        {booking.activity.checkInTime}
                      </p>
                    ) : null}
                  </div>
                  {booking.activity?.bookingType === 'DAILY' ? (
                    <div className="min-w-0 px-5 py-4">
                      <p className="text-[11px] text-jadwal-text-muted uppercase tracking-[0.4px] mb-1">
                        {t('booking.checkOut')}
                      </p>
                      <p
                        className="text-sm font-medium text-jadwal-text flex items-center gap-1.5"
                        suppressHydrationWarning
                      >
                        <Calendar
                          className="w-3.5 h-3.5 shrink-0 text-jadwal-text-muted"
                          aria-hidden="true"
                        />
                        {new Date(booking.endDatetime).toLocaleDateString(
                          locale,
                          { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' },
                        )}
                      </p>
                      {booking.activity?.checkOutTime ? (
                        <p className="text-xs text-jadwal-text-muted mt-0.5 flex items-center gap-1">
                          <Clock className="w-3 h-3" aria-hidden="true" />
                          {booking.activity.checkOutTime}
                        </p>
                      ) : null}
                    </div>
                  ) : (
                    <div className="min-w-0 px-5 py-4">
                      <p className="text-[11px] text-jadwal-text-muted uppercase tracking-[0.4px] mb-1">
                        {t('booking.time')}
                      </p>
                      <p
                        className="text-sm font-medium text-jadwal-text flex items-center gap-1.5"
                        suppressHydrationWarning
                      >
                        <Clock
                          className="w-3.5 h-3.5 shrink-0 text-jadwal-text-muted"
                          aria-hidden="true"
                        />
                        {(() => {
                          const opts = {
                            hour: '2-digit' as const,
                            minute: '2-digit' as const,
                            hour12: false,
                            timeZone: 'UTC',
                          };
                          const startStr = new Date(booking.startDatetime).toLocaleTimeString(locale, opts);
                          const endStr = new Date(booking.endDatetime).toLocaleTimeString(locale, opts);
                          return `${startStr} — ${endStr}`;
                        })()}
                      </p>
                      {(() => {
                        const hours = Math.round(
                          (new Date(booking.endDatetime).getTime() -
                            new Date(booking.startDatetime).getTime()) /
                            (60 * 60 * 1000),
                        );
                        return hours > 0 ? (
                          <p className="text-xs text-jadwal-text-muted mt-0.5 ms-5">
                            {t('booking.hoursCount', { count: hours })}
                          </p>
                        ) : null;
                      })()}
                    </div>
                  )}
                </div>

                <div className="px-5 py-4 border-b border-jadwal-border-subtle flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-[11px] text-jadwal-text-muted uppercase tracking-[0.4px] mb-1">
                      {t('booking.guests')}
                    </p>
                    {/* A guest breakdown can run to two lines on a phone: the icon stays on the first. */}
                    <p className="text-sm font-medium text-jadwal-text flex items-start gap-1.5">
                      <Users
                        className="w-3.5 h-3.5 shrink-0 mt-[3px] text-jadwal-text-muted"
                        aria-hidden="true"
                      />
                      <span className="user-text">
                        {formatGuestLines(booking.guestBreakdown, i18n.language) ??
                          t('booking.guestsCount', { count: booking.guests })}
                      </span>
                    </p>
                  </div>
                  <div className="text-end shrink-0">
                    <p className="text-[11px] text-jadwal-text-muted uppercase tracking-[0.4px] mb-1">
                      {t('booking.statusLabel')}
                    </p>
                    <Badge variant={statusVariant} size="sm" className="whitespace-nowrap">
                      {statusLabel}
                    </Badge>
                  </div>
                </div>

                {/* Per-booking phone — what the customer entered when
                    creating this booking. Shown read-only so they can
                    verify the vendor will call the right number. */}
                {booking.bookingPhone && (
                  <div className="px-5 py-4 border-b border-jadwal-border-subtle">
                    <p className="text-[11px] text-jadwal-text-muted uppercase tracking-[0.4px] mb-1">
                      {t('booking.bookingPhoneLabel', { defaultValue: 'Contact phone' })}
                    </p>
                    <p className="text-sm font-medium text-jadwal-text tabular-nums">
                      {/* "+974…" keeps its plus sign in front in Arabic. */}
                      <bdi dir="ltr">{booking.bookingPhone}</bdi>
                    </p>
                  </div>
                )}

                {addressText || address.url ? (
                  <DetailRow label={t('activity.location')}>
                    {addressText ? (
                      <p className="text-sm text-jadwal-text flex items-start gap-1.5">
                        <MapPin
                          className="w-3.5 h-3.5 text-jadwal-text-muted shrink-0 mt-0.5"
                          aria-hidden="true"
                        />
                        {/* One field for both languages: an English address keeps its own order on the Arabic page. */}
                        <span className="user-text" dir="auto">{addressText}</span>
                      </p>
                    ) : null}
                    {address.url ? (
                      <a
                        href={address.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        data-testid="booking-address-link"
                        className={`inline-flex min-h-11 items-center gap-1.5 text-sm font-semibold text-jadwal-primary hover:underline ${addressText ? 'ms-5' : ''}`}
                      >
                        {addressText ? null : (
                          <MapPin className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                        )}
                        {address.isGoogleMaps
                          ? t('activity.openInMaps', { defaultValue: 'Open in Google Maps' })
                          : t('activity.openMapLink', { defaultValue: 'Open the map link' })}
                      </a>
                    ) : null}
                  </DetailRow>
                ) : null}

                <div className="px-5 py-4 space-y-2.5">
                  <div className="flex justify-between gap-3 text-sm">
                    <span className="text-jadwal-text-muted min-w-0">
                      {t('booking.subtotal')}
                    </span>
                    <span className="text-jadwal-text font-medium tabular-nums shrink-0 whitespace-nowrap">
                      {money(nominalSubtotal)}
                    </span>
                  </div>
                  {/* Paid add-ons as frozen on the booking: name, quantity and cost. */}
                  {Array.isArray(booking.selectedExtras) && booking.selectedExtras.length > 0 ? (
                    <div data-testid="booking-addons-summary" className="space-y-1">
                      <p className="text-xs font-semibold text-jadwal-text-muted uppercase tracking-wider">{t('booking.addons', { defaultValue: 'Add-ons' })}</p>
                      {(booking.selectedExtras as { name: string; nameAr?: string; price: number | string; qty?: number; perPerson?: boolean }[]).map((e) => {
                        const qty = Math.max(1, Number(e.qty) || 1);
                        return (
                          <div key={e.name} className="flex justify-between text-sm gap-2">
                            {/* Wraps on phones: a cut-off line lost the "× guests" part that explains the amount. */}
                            <span className="user-text text-jadwal-text-muted sm:truncate">
                              {localized(e, 'name')}{qty > 1 || e.perPerson ? ` · ${Number(e.price).toFixed(0)} × ${t('booking.guestsCount', { count: qty, defaultValue: '{{count}} guests' })}` : ''}
                            </span>
                            <span className="text-jadwal-text font-medium tabular-nums shrink-0 whitespace-nowrap">{money(Number(e.price) * qty)}</span>
                          </div>
                        );
                      })}
                    </div>
                  ) : null}
                  {couponValue > 0 ? (
                    <div className="flex justify-between gap-3 text-sm">
                      <span className="text-jadwal-text-muted inline-flex items-center gap-1.5 min-w-0">
                        <Tag className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                        <span className="user-text">
                          {t('booking.couponDiscount', { defaultValue: 'Coupon' })}
                          {booking.couponCode ? (
                            <>
                              {' · '}
                              <bdi dir="ltr">{booking.couponCode}</bdi>
                            </>
                          ) : null}
                        </span>
                      </span>
                      <span className="text-emerald-600 font-medium tabular-nums shrink-0 whitespace-nowrap">
                        − {money(couponValue)}
                      </span>
                    </div>
                  ) : null}
                  {pointsUsed > 0 ? (
                    <div className="flex justify-between gap-3 text-sm">
                      <span className="text-jadwal-text-muted inline-flex items-center gap-1.5 min-w-0">
                        <Sparkles className="w-3.5 h-3.5 shrink-0 text-purple-600" aria-hidden="true" />
                        {t('booking.pointsRedeemed', {
                          defaultValue: 'Wanasa points ({{n}})',
                          n: formatAmount(pointsUsed, { decimals: 'always' }),
                        })}
                      </span>
                      <span className="text-purple-600 font-medium tabular-nums shrink-0 whitespace-nowrap">
                        − {money(pointsValue)}
                      </span>
                    </div>
                  ) : null}
                  {/* Service fee — hidden when 0 (Wanasa-funded bookings
                      waive it; some countries don't charge a fee at all).
                      Showing "QAR 0.00" as a line item just clutters the
                      breakdown. When points waived the fee, render a
                      badge so the customer knows it was a promotional
                      benefit rather than a config quirk. */}
                  {Number(booking.serviceFee) > 0 ? (
                    <div className="flex justify-between gap-3 text-sm">
                      <span className="text-jadwal-text-muted min-w-0">
                        {t('booking.serviceFee')}
                      </span>
                      <span className="text-jadwal-text font-medium tabular-nums shrink-0 whitespace-nowrap">
                        {money(Number(booking.serviceFee))}
                      </span>
                    </div>
                  ) : paidWithWanasa ? (
                    <div className="flex justify-between gap-3 text-sm">
                      <span className="inline-flex items-center gap-1.5 text-purple-600 min-w-0">
                        <Sparkles className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                        {t('booking.serviceFee')}
                      </span>
                      <span className="text-purple-600 font-medium text-end">
                        {t('booking.feeWaived', { defaultValue: 'Waived with Wanasa' })}
                      </span>
                    </div>
                  ) : null}
                  <div className="flex justify-between items-baseline gap-3 pt-2.5 border-t border-jadwal-border-subtle">
                    <div className="flex items-center gap-2 flex-wrap min-w-0">
                      <span className="text-jadwal-text font-semibold">
                        {t('booking.youPaid', { defaultValue: 'You paid' })}
                      </span>
                      {paidWithWanasa ? (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg text-[11px] font-medium bg-purple-100 text-purple-700">
                          <Sparkles className="w-3 h-3" aria-hidden="true" />
                          {/* Its own one-word key: booking.paidWithWanasa is the longer tag on the list card. */}
                          {t('booking.wanasaTag', { defaultValue: 'Wanasa' })}
                        </span>
                      ) : null}
                    </div>
                    <span className="font-display text-xl font-bold text-jadwal-text tabular-nums shrink-0 whitespace-nowrap">
                      {money(paidWithWanasa ? cashPaid : total)}
                    </span>
                  </div>
                </div>
              </div>

              {/* ── Actions ─────────────────────────────────────── */}
              {booking.status === 'PENDING' && needsEmailOtp ? (
                <div className="space-y-2">
                  <div className="px-4 py-3 rounded-xl bg-blue-50 dark:bg-blue-900/20 border border-blue-200 dark:border-blue-800/50 text-sm text-blue-700 dark:text-blue-400">
                    {t('booking.emailOtp.verifyToPay')}
                  </div>
                  <Button
                    full
                    size="lg"
                    onClick={() => setShowEmailOtpModal(true)}
                  >
                    {t('booking.emailOtp.reopenCta')}
                  </Button>
                </div>
              ) : null}
              {booking.status === 'PENDING' && !needsEmailOtp && !awaitingBank ? (
                <PaymentButton bookingId={booking.id} />
              ) : null}

              {booking.status === 'PENDING' && !awaitingBank ? (
                <Button
                  full
                  variant="ghost"
                  onClick={handleCancelReservation}
                  disabled={cancelling}
                  loading={cancelling}
                  className="text-jadwal-danger hover:text-jadwal-danger"
                >
                  {cancelling
                    ? t('common.cancelling', { defaultValue: 'Cancelling…' })
                    : t('booking.cancel')}
                </Button>
              ) : null}

              {booking.status === 'CONFIRMED' ? (
                <div className="flex flex-col gap-2">
                  <Button
                    full
                    size="lg"
                    onClick={() => router.push('/bookings')}
                  >
                    {t('booking.backToBookings')}
                  </Button>
                  <Button
                    full
                    variant="ghost"
                    onClick={() => setShowCancelConfirm(true)}
                    className="text-jadwal-danger hover:text-jadwal-danger"
                  >
                    {t('booking.cancelThisBooking', {
                      defaultValue: 'Cancel this booking',
                    })}
                  </Button>
                </div>
              ) : null}

              {booking.status === 'CANCELLED' && booking.activity?.slug ? (
                <Button
                  full
                  size="lg"
                  onClick={() =>
                    // The listing has an Arabic address: stay in the page's language.
                    router.push(localePath(`/activity/${booking.activity.slug}`, lang))
                  }
                >
                  {t('booking.bookAgain')}
                </Button>
              ) : null}
            </motion.div>
          ) : null}
        </div>
      </main>

      <Footer />

      {/* ── Email-OTP verification modal — auto-opens for PENDING bookings ── */}
      {booking ? (
        <BookingEmailOtpModal
          isOpen={showEmailOtpModal}
          onClose={() => setShowEmailOtpModal(false)}
          onVerified={handleOtpVerified}
          bookingId={booking.id}
        />
      ) : null}

      {/* ── Wanasa points cancel confirmation popup ── */}
      {/* z-100, not higher: level with the navbar (earlier in the page, so
          this covers it) and with the toasts (later, so they show on top).
          When cancelling fails the dialog stays open and the error toast must
          be readable, not dimmed behind the backdrop. */}
      {showCancelConfirm ? (
        <div
          className="fixed inset-0 z-100 flex items-center justify-center bg-black/50 backdrop-blur-sm p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="cancel-dialog-title"
        >
          <motion.div
            initial={{ opacity: 0, scale: 0.95 }}
            animate={{ opacity: 1, scale: 1 }}
            className="bg-jadwal-surface rounded-2xl shadow-jadwal-lg border border-jadwal-border-subtle max-w-md w-full p-6 max-h-[calc(100dvh-2rem)] overflow-y-auto"
          >
            <div className="flex items-center gap-3 mb-4">
              <div className="p-2 rounded-full bg-jadwal-accent-soft">
                <AlertCircle
                  className="h-5 w-5 text-jadwal-accent-text"
                  aria-hidden="true"
                />
              </div>
              <h3
                id="cancel-dialog-title"
                className="text-lg font-semibold text-jadwal-text"
              >
                {t('booking.cancelConfirmTitle', {
                  defaultValue: 'Cancel this booking?',
                })}
              </h3>
            </div>

            <div className="space-y-3 mb-6">
              <p className="text-sm text-jadwal-text-muted">
                {t('booking.cancelConfirmIntro', {
                  defaultValue:
                    'If you cancel this booking, the refund will be reviewed by the vendor.',
                })}
              </p>
              <div className="rounded-xl bg-jadwal-accent-soft border border-[rgba(181,136,32,0.25)] p-4">
                <p className="text-sm font-semibold text-jadwal-accent-text mb-1">
                  {t('booking.refundToWanasaTitle', {
                    defaultValue: 'Refund goes to your Wanasa balance',
                  })}
                </p>
                <p className="text-xs text-jadwal-accent-text/90">
                  {t('booking.refundToWanasaDesc', {
                    defaultValue:
                      'Any approved refund amount will be converted to Wanasa loyalty points and added to your balance — not returned to your payment method.',
                  })}
                </p>
              </div>
              <p className="text-xs text-jadwal-text-muted">
                {t('booking.cancelReviewNote', {
                  defaultValue:
                    "The vendor will review your request and decide the refund amount based on the activity's cancellation policy.",
                })}
              </p>
            </div>

            {/* Stacked and full width on phones: side by side the two labels are wider than the dialog. */}
            <div className="flex flex-col-reverse gap-3 sm:flex-row sm:items-center sm:justify-end">
              <Button
                variant="secondary"
                onClick={() => setShowCancelConfirm(false)}
                disabled={cancelling}
                className="max-sm:w-full"
              >
                {t('booking.keepBooking', { defaultValue: 'Keep booking' })}
              </Button>
              <Button
                variant="danger"
                onClick={handleCancelReservation}
                disabled={cancelling}
                loading={cancelling}
                className="max-sm:w-full"
              >
                {cancelling
                  ? t('common.cancelling', { defaultValue: 'Cancelling…' })
                  : t('booking.confirmCancel', {
                      defaultValue: 'Yes, cancel booking',
                    })}
              </Button>
            </div>
          </motion.div>
        </div>
      ) : null}
    </div>
  );
}

// ─── Payment Button Component ────────────────────────────────────────────────

function PaymentButton({ bookingId }: { bookingId: string }) {
  const { t } = useTranslation();
  const [initiating, setInitiating] = useState(false);
  const [pay2mData, setPay2mData] = useState<{
    formAction: string;
    formFields: Record<string, string>;
  } | null>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const { toast } = useToast();

  // Auto-submit the hidden form when PAY2M data is ready.
  // Re-validate the formAction immediately before submit as belt-and-suspenders:
  // even if pay2mData was set, refuse to navigate to an unexpected origin.
  useEffect(() => {
    if (pay2mData && formRef.current) {
      if (!isAllowedPay2mFormAction(pay2mData.formAction)) {
        setPay2mData(null);
        setInitiating(false);
        toast(
          t('booking.paymentBlocked', {
            defaultValue: 'Payment blocked: unrecognised gateway. Please try again.',
          }),
          'error',
        );
        return;
      }
      formRef.current.submit();
    }
  }, [pay2mData, t, toast]);

  const handlePay = async () => {
    setInitiating(true);
    try {
      const { data } = await api.post('/payment/initiate', { bookingId });
      // Refuse to render the auto-submitting form if the API returned a
      // formAction outside the PAY2M allowlist. Defends against compromised
      // backend / rogue proxy / response tampering even with CSP form-action.
      if (!data?.formAction || !isAllowedPay2mFormAction(data.formAction)) {
        toast(
          t('booking.paymentBlocked', {
            defaultValue: 'Payment blocked: unrecognised gateway. Please try again.',
          }),
          'error',
        );
        setInitiating(false);
        return;
      }
      setPay2mData(data);
    } catch (err) {
      toast(
        getApiError(
          err,
          t('booking.toast.paymentStartFailed', {
            defaultValue: 'Could not start payment. Please try again.',
          }),
        ),
        'error',
      );
      setInitiating(false);
    }
  };

  return (
    <>
      <Button
        full
        size="lg"
        onClick={handlePay}
        disabled={initiating}
        loading={initiating}
      >
        {initiating
          ? t('booking.connectingPayment')
          : t('booking.proceedToPayment')}
      </Button>

      {/* Hidden form — auto-submits to PAY2M hosted checkout */}
      {pay2mData ? (
        <form
          ref={formRef}
          action={pay2mData.formAction}
          method="POST"
          className="hidden"
        >
          {Object.entries(pay2mData.formFields).map(([key, value]) => (
            <input key={key} type="hidden" name={key} value={value} />
          ))}
        </form>
      ) : null}
    </>
  );
}
