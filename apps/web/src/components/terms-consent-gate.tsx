'use client';

import { useState, useEffect } from 'react';
import { LocaleLink } from '@/components/locale-link';
import { useTranslation } from 'react-i18next';
import { ShieldCheck, X, Loader2 } from 'lucide-react';
import { useAuth } from '@/context/auth-context';
import api from '@/lib/api';
import { getApiError } from '@/lib/api-error';
import { useToast } from '@/components/toast';
import { useMountTransition } from '@/lib/use-mount-transition';
import { cn } from '@/lib/utils';

const DISMISS_KEY = 'jadwal_terms_banner_dismissed';

/** Must match the `duration-300` below, or the banner is cut off mid-exit. */
const TRANSITION_MS = 300;

/**
 * Soft, NON-blocking Terms-consent prompt — a dismissible bottom corner banner
 * shown to a logged-in customer/vendor who hasn't accepted the current Terms
 * (Google-OAuth signups, pre-feature accounts, version bumps). It does NOT lock
 * the app: the user can browse, like, and read the linked Terms/Privacy pages.
 *
 * The HARD gate lives elsewhere — the booking/checkout step requires consent
 * inline, and the server (TermsAcceptedGuard) rejects booking/payment/listing
 * with 403 until it's recorded. So this banner is a gentle nudge, not the
 * security boundary. Dismiss hides it for the browser session; admins excluded.
 */
export default function TermsConsentGate() {
  const { user, checkAuth } = useAuth();
  const { t } = useTranslation();
  const { toast } = useToast();
  const [submitting, setSubmitting] = useState(false);
  // Start hidden until we've read sessionStorage (prevents a flash before the
  // dismissed state is known) — flipped in the effect below.
  const [dismissed, setDismissed] = useState(true);

  useEffect(() => {
    try {
      setDismissed(sessionStorage.getItem(DISMISS_KEY) === '1');
    } catch {
      setDismissed(false);
    }
  }, []);

  const show = !!user && user.role !== 'ADMIN' && !!user.needsTermsAcceptance && !dismissed;
  // CSS transition instead of <AnimatePresence> — this component is rendered by
  // the root layout, so importing framer-motion here cost every route 120 KB.
  const { mounted, visible } = useMountTransition(show, TRANSITION_MS);

  const accept = async () => {
    if (submitting) return;
    setSubmitting(true);
    try {
      await api.post('/auth/accept-terms');
      await checkAuth(); // needsTermsAcceptance flips false → banner unmounts
      toast(t('auth.termsGate.accepted', 'Thanks — you can now book.'), 'success');
    } catch (e) {
      toast(getApiError(e, t('auth.termsGate.failed', 'Could not record your acceptance. Please try again.')), 'error');
      setSubmitting(false);
    }
  };

  const dismiss = () => {
    try { sessionStorage.setItem(DISMISS_KEY, '1'); } catch { /* private mode — fall back to in-memory */ }
    setDismissed(true);
  };

  if (!mounted) return null;

  return (
    <div
      className={cn(
        // Phones: full width with a margin, above the WhatsApp button and any
        // page bottom bar (`.jadwal-stack-bottom`), so it never covers the
        // listing's Book button. From sm up: the end-corner card it always was.
        'jadwal-stack-bottom fixed inset-x-3 z-50 font-outfit sm:inset-x-auto sm:end-4 sm:w-[22rem]',
        'transition-[transform,opacity] duration-300 ease-out motion-reduce:transition-none',
        visible ? 'translate-y-0 opacity-100' : 'translate-y-6 opacity-0 pointer-events-none',
      )}
      role="status"
    >
      <div className="rounded-2xl bg-white dark:bg-slate-900 border border-gray-200 dark:border-slate-800 shadow-xl shadow-black/10 p-4">
        <div className="flex items-start gap-3">
          <ShieldCheck className="h-5 w-5 shrink-0 text-[#1d4f35] dark:text-emerald-400 mt-0.5" />
          <div className="min-w-0 flex-1">
            <p className="text-sm font-semibold text-gray-900 dark:text-white text-start">
              {t('auth.termsGate.bannerTitle', 'Review our Terms')}
            </p>
            <p className="mt-1 text-xs text-gray-500 dark:text-slate-400 text-start">
              {t('auth.termsGate.bannerBody', 'Browse freely — to book, please accept our')}{' '}
              <LocaleLink href="/terms" target="_blank" className="underline text-[#1d4f35] dark:text-emerald-400">{t('terms.title')}</LocaleLink>
              {' '}{t('auth.and')}{' '}
              <LocaleLink href="/privacy" target="_blank" className="underline text-[#1d4f35] dark:text-emerald-400">{t('privacy.title')}</LocaleLink>.
            </p>
            <button
              type="button"
              onClick={accept}
              disabled={submitting}
              className="mt-3 inline-flex min-h-11 items-center gap-2 px-4 py-2 rounded-xl bg-[#1d4f35] hover:bg-[#163e29] text-white text-sm font-semibold transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {submitting && <Loader2 className="h-4 w-4 animate-spin" />}
              {t('auth.termsGate.accept', 'Accept')}
            </button>
          </div>
          <button
            type="button"
            onClick={dismiss}
            aria-label={t('auth.termsGate.dismiss', 'Dismiss')}
            className="grid h-11 w-11 shrink-0 -me-2 -mt-2 place-items-center rounded-lg text-gray-400 hover:text-gray-600 dark:hover:text-slate-300 hover:bg-gray-100 dark:hover:bg-slate-800 transition-colors"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>
    </div>
  );
}
