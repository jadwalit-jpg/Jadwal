'use client';

import { useEffect, useState, Suspense } from 'react';
import { useSearchParams, useRouter } from 'next/navigation';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { motion } from 'framer-motion';
import { CheckCircle, XCircle, Loader2, Clock, MessageCircle } from 'lucide-react';
import Link from 'next/link';
import api from '@/lib/api';
import { whatsappHref } from '@/lib/whatsapp';
import { paymentFailureKey } from '@/lib/payment-failure-reason';

// 44px to tap in both languages (Arabic text has a shorter line, 43.6px without it).
const BUTTON = 'inline-flex min-h-11 items-center justify-center px-6 py-3 text-white font-semibold rounded-xl transition-colors text-sm';
// The plain "Back to My Bookings" link: a 44px row on a phone, the text link it was from sm up.
const TEXT_LINK =
  'flex min-h-11 items-center justify-center sm:block sm:min-h-0 text-sm text-gray-500 dark:text-slate-400 hover:text-gray-700 dark:hover:text-slate-300 transition-colors';

function CallbackContent() {
  const { t, i18n } = useTranslation();
  const isArabic = !!i18n.language?.toLowerCase().startsWith('ar');
  const searchParams = useSearchParams();
  const router = useRouter();
  const queryClient = useQueryClient();

  const status = searchParams.get('status');
  const bookingId = searchParams.get('bookingId');
  const error = searchParams.get('error');

  const initialSuccess = status === 'success';
  // 'pending' = the gateway verified the payment message but the capture is
  // still being confirmed (NAPS rail) — not a success yet, NOT a failure.
  const initialPending = status === 'pending';
  // 'checking' = the gateway sent the customer back without a usable
  // callback (a field missing or malformed), so the API could not even look
  // the payment up. Nothing is known yet: point them to My Bookings and
  // WhatsApp instead of a failure they may not have had.
  const isChecking = status === 'checking';

  // A NAPS browser redirect can land on "pending" a beat before the trusted
  // server-to-server IPN confirms the booking. Per the standard return-page
  // pattern, the page only DISPLAYS status — it never confirms anything. So we
  // poll OUR OWN booking status (the IPN is the source of truth and sets it) and
  // let the screen resolve to success on its own, instead of stranding the
  // customer on a "confirming…" message. Bounded to ~30s, then a calm fallback.
  const [polledConfirmed, setPolledConfirmed] = useState(false);
  const [pollExhausted, setPollExhausted] = useState(false);
  const shouldPoll = initialPending && !!bookingId && !polledConfirmed && !pollExhausted;

  const { data: polledBooking } = useQuery({
    queryKey: ['payment-callback-poll', bookingId],
    queryFn: () => api.get(`/bookings/my/${bookingId}`).then((r) => r.data),
    enabled: shouldPoll,
    refetchInterval: shouldPoll ? 2500 : false,
    retry: false,
    gcTime: 0,
  });

  useEffect(() => {
    if (polledBooking?.status === 'CONFIRMED') setPolledConfirmed(true);
  }, [polledBooking]);

  useEffect(() => {
    if (!initialPending) return;
    const t = setTimeout(() => setPollExhausted(true), 30_000);
    return () => clearTimeout(t);
  }, [initialPending]);

  // Once the trusted IPN has confirmed the booking, the page shows success —
  // exactly as if the redirect had returned success in the first place.
  const isSuccess = initialSuccess || polledConfirmed;
  // Still actively confirming (poll in flight).
  const isPending = initialPending && !polledConfirmed && !pollExhausted;
  // Poll timed out without a confirmation → give the customer a clear ending
  // ("not confirmed, no booking created") instead of an endless "confirming".
  // We never assert "failed" here because PAY2M only gives us a trustworthy
  // SUCCESS signal; a non-confirmation is genuinely "we couldn't confirm".
  const isUnconfirmed = initialPending && !polledConfirmed && pollExhausted;

  // Invalidate booking caches so detail page shows updated status
  useEffect(() => {
    if (bookingId) {
      queryClient.invalidateQueries({ queryKey: ['booking', bookingId] });
      queryClient.invalidateQueries({ queryKey: ['my-bookings'] });
    }
  }, [bookingId, queryClient]);

  // Auto-redirect to booking detail after success
  useEffect(() => {
    if (isSuccess && bookingId) {
      const timer = setTimeout(() => router.push(`/bookings/${bookingId}`), 4000);
      return () => clearTimeout(timer);
    }
  }, [isSuccess, bookingId, router]);

  return (
    <div className="min-h-svh bg-gray-50 dark:bg-slate-950 flex items-center justify-center p-4 sm:p-6 font-outfit">
      <motion.div
        initial={{ opacity: 0, scale: 0.9 }}
        animate={{ opacity: 1, scale: 1 }}
        transition={{ duration: 0.3 }}
        className="bg-white dark:bg-slate-900 rounded-2xl border border-gray-200 dark:border-slate-800 shadow-xl p-6 sm:p-10 max-w-md w-full text-center"
      >
        {isSuccess ? (
          <>
            <motion.div
              initial={{ scale: 0 }}
              animate={{ scale: 1 }}
              transition={{ delay: 0.1, type: 'spring', stiffness: 200 }}
              className="w-20 h-20 mx-auto mb-6 rounded-full bg-emerald-100 dark:bg-emerald-900/30 flex items-center justify-center"
            >
              <CheckCircle className="h-10 w-10 text-emerald-600 dark:text-emerald-400" />
            </motion.div>
            <h1 className="text-2xl font-bold text-gray-900 dark:text-white mb-2">{t('payment.success')}</h1>
            <p className="text-sm text-gray-500 dark:text-slate-400 mb-6">
              {t('payment.successDesc')}
            </p>
            <div className="flex items-center justify-center gap-2 text-xs text-gray-400 dark:text-slate-500 mb-6">
              <Loader2 className="h-3 w-3 animate-spin" />
              {t('payment.redirecting')}
            </div>
            {bookingId && (
              <Link
                href={`/bookings/${bookingId}`}
                className={`${BUTTON} bg-emerald-600 hover:bg-emerald-700`}
              >
                {t('payment.viewBooking')}
              </Link>
            )}
          </>
        ) : isChecking ? (
          <div data-testid="payment-checking">
            <div className="w-20 h-20 mx-auto mb-6 rounded-full bg-amber-100 dark:bg-amber-900/30 flex items-center justify-center">
              <Clock className="h-10 w-10 text-amber-600 dark:text-amber-400" />
            </div>
            <h1 className="text-2xl font-bold text-gray-900 dark:text-white mb-2">{t('payment.checkingTitle')}</h1>
            <p className="text-sm text-gray-500 dark:text-slate-400 mb-6">
              {t('payment.checkingDesc')}
            </p>
            <div className="flex flex-col gap-3">
              <Link
                href="/bookings"
                className={`${BUTTON} bg-amber-600 hover:bg-amber-700`}
              >
                {t('payment.backToBookings')}
              </Link>
              <a
                href={whatsappHref(t('payment.checkingWhatsapp'))}
                target="_blank"
                rel="noopener noreferrer"
                data-testid="payment-checking-whatsapp"
                className="inline-flex items-center justify-center gap-2 px-6 py-3 rounded-xl border border-gray-200 dark:border-slate-700 text-sm font-semibold text-gray-700 dark:text-slate-200 hover:bg-gray-50 dark:hover:bg-slate-800 transition-colors"
              >
                <MessageCircle className="h-4 w-4" aria-hidden="true" />
                {t('payment.whatsappCta')}
              </a>
            </div>
          </div>
        ) : isPending ? (
          <>
            <motion.div
              initial={{ scale: 0 }}
              animate={{ scale: 1 }}
              transition={{ delay: 0.1, type: 'spring', stiffness: 200 }}
              className="w-20 h-20 mx-auto mb-6 rounded-full bg-amber-100 dark:bg-amber-900/30 flex items-center justify-center"
            >
              <Clock className="h-10 w-10 text-amber-600 dark:text-amber-400" />
            </motion.div>
            <h1 className="text-2xl font-bold text-gray-900 dark:text-white mb-2">{t('payment.pendingTitle')}</h1>
            <p className="text-sm text-gray-500 dark:text-slate-400 mb-6">
              {t('payment.pendingDesc')}
            </p>
            <div className="flex flex-col gap-3">
              {bookingId && (
                <Link
                  href={`/bookings/${bookingId}`}
                  className={`${BUTTON} bg-amber-600 hover:bg-amber-700`}
                >
                  {t('payment.viewBooking')}
                </Link>
              )}
              <Link
                href="/bookings"
                className={TEXT_LINK}
              >
                {t('payment.backToBookings')}
              </Link>
            </div>
          </>
        ) : isUnconfirmed ? (
          <>
            <div className="w-20 h-20 mx-auto mb-6 rounded-full bg-amber-100 dark:bg-amber-900/30 flex items-center justify-center">
              <Clock className="h-10 w-10 text-amber-600 dark:text-amber-400" />
            </div>
            <h1 className="text-2xl font-bold text-gray-900 dark:text-white mb-2">{t('payment.unconfirmedTitle')}</h1>
            <p className="text-sm text-gray-500 dark:text-slate-400 mb-6">
              {t('payment.unconfirmedDesc')}
            </p>
            <Link
              href="/bookings"
              className={`${BUTTON} bg-amber-600 hover:bg-amber-700`}
            >
              {t('payment.backToBookings')}
            </Link>
          </>
        ) : (
          <>
            <div className="w-20 h-20 mx-auto mb-6 rounded-full bg-red-100 dark:bg-red-900/30 flex items-center justify-center">
              <XCircle className="h-10 w-10 text-red-600 dark:text-red-400" />
            </div>
            <h1 className="text-2xl font-bold text-gray-900 dark:text-white mb-2">{t('payment.failed')}</h1>
            <p className="user-text text-sm text-gray-500 dark:text-slate-400 mb-6">
              {/* React auto-escapes this as text so no XSS is possible, but
                  cap length + strip control chars defensively so a crafted
                  URL can't jam a wall of text into the UI or include bidi
                  overrides that spoof the message direction. */}
              {(() => {
                if (!error) return t('payment.failedDesc');
                try {
                  const decoded = decodeURIComponent(error);
                  const clean = decoded.replace(/[\u0000-\u001F\u2066-\u2069\u202A-\u202E]/g, '');
                  // The reason is an English sentence from the API. An Arabic
                  // page shows its Arabic, or the general Arabic text for a
                  // sentence that is not in the table. Wording only.
                  if (isArabic) {
                    const key = paymentFailureKey(clean);
                    const general = t('payment.failedDesc');
                    return key ? t(key, { defaultValue: general }) : general;
                  }
                  return clean.length > 200 ? `${clean.slice(0, 200)}…` : clean;
                } catch {
                  return t('payment.failedDesc');
                }
              })()}
            </p>
            <div className="flex flex-col gap-3">
              {bookingId && (
                <Link
                  href={`/bookings/${bookingId}`}
                  className={`${BUTTON} bg-sky-600 hover:bg-sky-700`}
                >
                  {t('payment.tryAgain')}
                </Link>
              )}
              <Link
                href="/bookings"
                className={TEXT_LINK}
              >
                {t('payment.backToBookings')}
              </Link>
            </div>
          </>
        )}
      </motion.div>
    </div>
  );
}

export default function PaymentCallbackPage() {
  return (
    <Suspense fallback={
      <div className="min-h-svh bg-gray-50 dark:bg-slate-950 flex items-center justify-center">
        <Loader2 className="h-8 w-8 animate-spin text-gray-400" />
      </div>
    }>
      <CallbackContent />
    </Suspense>
  );
}
