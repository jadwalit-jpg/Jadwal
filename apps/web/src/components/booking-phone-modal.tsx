'use client';

import { useState, useRef, useEffect, useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import { motion, AnimatePresence } from 'framer-motion';
import Link from 'next/link';
import { Phone, X, ChevronDown, Loader2, ArrowRight } from 'lucide-react';
import { validatePhone } from '@/lib/validation';
import { toLatinDigits } from '@/lib/latin-digits';
import { trackEvent } from '@/lib/track';

/* ─── Country codes ────────────────────────────────────────────
 *
 * Same list used by the old (OTP-based) phone-verification modal.
 * The country code prefix gets concatenated to the local number to
 * produce an E.164 string (`+97455123456`) which is what the booking
 * payload + backend DTO expect.
 */
const COUNTRY_CODES = [
  { code: '+974', iso: 'QA', name: 'Qatar', flag: '🇶🇦' },
  { code: '+966', iso: 'SA', name: 'Saudi Arabia', flag: '🇸🇦' },
  { code: '+971', iso: 'AE', name: 'UAE', flag: '🇦🇪' },
  { code: '+973', iso: 'BH', name: 'Bahrain', flag: '🇧🇭' },
  { code: '+968', iso: 'OM', name: 'Oman', flag: '🇴🇲' },
  { code: '+965', iso: 'KW', name: 'Kuwait', flag: '🇰🇼' },
  { code: '+962', iso: 'JO', name: 'Jordan', flag: '🇯🇴' },
  { code: '+20', iso: 'EG', name: 'Egypt', flag: '🇪🇬' },
  { code: '+44', iso: 'GB', name: 'UK', flag: '🇬🇧' },
  { code: '+1', iso: 'US', name: 'USA', flag: '🇺🇸' },
  { code: '+91', iso: 'IN', name: 'India', flag: '🇮🇳' },
  { code: '+92', iso: 'PK', name: 'Pakistan', flag: '🇵🇰' },
  { code: '+63', iso: 'PH', name: 'Philippines', flag: '🇵🇭' },
  { code: '+880', iso: 'BD', name: 'Bangladesh', flag: '🇧🇩' },
  { code: '+94', iso: 'LK', name: 'Sri Lanka', flag: '🇱🇰' },
  { code: '+977', iso: 'NP', name: 'Nepal', flag: '🇳🇵' },
];

function getDefaultCountry(isoCode?: string) {
  if (isoCode) {
    const match = COUNTRY_CODES.find(c => c.iso === isoCode.toUpperCase());
    if (match) return match;
  }
  return COUNTRY_CODES[0];
}

/* ─── Props ────────────────────────────────────────────────────
 *
 * `onSubmit` receives the normalized E.164 phone string. No SMS
 * gets sent — this modal is now a pure data-collection step that
 * stores the phone in the booking payload. The backend's create-
 * booking DTO does the canonical regex validation; this modal
 * does the same check client-side as a UX hint.
 */
interface BookingPhoneModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSubmit: (normalizedPhone: string) => void;
  initialPhone?: string;
  detectedCountryIso?: string;
  /** When true, the customer can dismiss without submitting (e.g. profile-edit context). */
  allowSkip?: boolean;
  /**
   * The parent's request (the booking POST that `onSubmit` triggers) is in
   * flight: Save & Continue shows a spinner and the field/close are locked so
   * the number can't be changed mid-request. Optional — defaults to false.
   */
  submitting?: boolean;
  /**
   * Server-side failure message for the last `onSubmit`, rendered in red under
   * the field. The typed number is kept so the customer can retry. Optional.
   */
  submitError?: string | null;
  /**
   * Optional way out shown under `submitError`: a button-styled link. Used when
   * the booking request was refused because the customer already holds a
   * booking for this slot, so they can open that booking and pay for it
   * instead of tapping "Confirm & Pay" again.
   */
  submitErrorAction?: { label: string; href: string } | null;
}

export function BookingPhoneModal({
  isOpen,
  onClose,
  onSubmit,
  initialPhone,
  detectedCountryIso,
  allowSkip,
  submitting = false,
  submitError = null,
  submitErrorAction = null,
}: BookingPhoneModalProps) {
  const { t, i18n } = useTranslation();
  const isArabic = !!i18n.language?.toLowerCase().startsWith('ar');
  const [selectedCountry, setSelectedCountry] = useState(() => getDefaultCountry(detectedCountryIso));
  const [localNumber, setLocalNumber] = useState('');
  const [error, setError] = useState('');
  const [showDropdown, setShowDropdown] = useState(false);
  const dropdownRef = useRef<HTMLDivElement>(null);

  // Funnel measurement: the pop-up is where recordings show customers
  // dropping. Fires once per open. No personal data — never the number.
  useEffect(() => {
    if (isOpen) trackEvent('phone_modal_opened');
  }, [isOpen]);

  // Reset state when modal opens. Pre-fill from `initialPhone` (typically
  // User.phone) so repeat customers don't re-type. The `+CC` prefix is
  // matched against the COUNTRY_CODES list and the rest goes into
  // localNumber — so the UI shows the right flag automatically.
  useEffect(() => {
    if (isOpen) {
      setSelectedCountry(getDefaultCountry(detectedCountryIso));
      setError('');
      setShowDropdown(false);
      if (initialPhone && initialPhone.startsWith('+')) {
        const match = COUNTRY_CODES.find(c => initialPhone.startsWith(c.code));
        if (match) {
          setSelectedCountry(match);
          setLocalNumber(initialPhone.slice(match.code.length));
          return;
        }
      }
      setLocalNumber('');
    }
  }, [isOpen, initialPhone, detectedCountryIso]);

  // Close dropdown on outside click.
  useEffect(() => {
    if (!showDropdown) return;
    const handleClick = (e: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) setShowDropdown(false);
    };
    document.addEventListener('mousedown', handleClick);
    return () => document.removeEventListener('mousedown', handleClick);
  }, [showDropdown]);

  const handleSubmit = useCallback(() => {
    if (submitting) return;
    setError('');
    trackEvent('phone_save_attempted', { country: selectedCountry.iso });
    const cleaned = localNumber.replace(/[\s\-()]/g, '');
    if (!/^[0-9]+$/.test(cleaned)) {
      setError(t('phone.validNumber'));
      trackEvent('phone_save_failed', { stage: 'client', code: 'NOT_DIGITS' });
      return;
    }
    const normalized = `${selectedCountry.code}${cleaned}`;
    // Authoritative shape + length check via the shared validator. For GCC
    // countries it enforces the EXACT national digit count (e.g. Qatar = 8),
    // so a too-short local number like "1234" is rejected even though the
    // country-code prefix would push the total past the generic 7-digit floor.
    // Falls back to the generic E.164 rule (^\+?[0-9]{7,15}$) for non-GCC
    // countries, matching the backend DTO. UX hint only; the DTO is the authority.
    const result = validatePhone(normalized, selectedCountry.iso);
    if (!result.valid) {
      setError(t('phone.tooShortOrLong'));
      trackEvent('phone_save_failed', { stage: 'client', code: 'LENGTH', country: selectedCountry.iso });
      return;
    }
    onSubmit(normalized);
  }, [localNumber, selectedCountry, onSubmit, t, submitting]);

  // Either the local validation message or the parent's server-side error —
  // whichever is current. Both render under the field.
  const fieldError = error || submitError || '';

  if (!isOpen) return null;

  return (
    <AnimatePresence>
      {/* The layer scrolls (the window can be taller than what is left of the
          screen above the keyboard, and the country list hangs below it). On a
          phone the window sits at the top, where the keyboard does not cover
          it; from sm up `sm:my-auto` centres it as before.
          z-100 on a phone, not higher: level with the navbar (earlier in the
          page, so this covers it instead of sitting under it) and with the
          toasts (later, so they show on top). */}
      <div className="fixed inset-0 z-100 sm:z-50 flex max-h-dvh items-start justify-center overflow-y-auto overscroll-contain p-4 bg-black/50 backdrop-blur-sm">
        {/* No overflow-hidden here: it cut the country list off below the
            Save button, so the last countries could not be chosen. */}
        <motion.div
          initial={{ opacity: 0, scale: 0.95 }}
          animate={{ opacity: 1, scale: 1 }}
          exit={{ opacity: 0, scale: 0.95 }}
          transition={{ duration: 0.2 }}
          className="bg-white dark:bg-slate-900 rounded-2xl shadow-2xl border border-gray-200 dark:border-slate-800 w-full max-w-md sm:my-auto"
        >
          {/* Header. px-4 on a phone (here and below): at 320px that leaves
              the number field room for a 10-digit number at 16px. */}
          <div className="flex items-center justify-between gap-2 px-4 sm:px-6 pt-6 pb-2">
            <div className="flex min-w-0 items-center gap-3">
              <div className="shrink-0 p-2 rounded-xl bg-blue-100 dark:bg-blue-900/30">
                <Phone className="h-5 w-5 text-blue-600 dark:text-blue-400" />
              </div>
              <div className="min-w-0">
                <h3 className="text-lg font-semibold text-gray-900 dark:text-white">
                  {t('phone.addPhone')}
                </h3>
                <p className="text-xs text-gray-500 dark:text-slate-400">
                  {t('phone.verifyToBook')}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={onClose}
              disabled={submitting}
              className="shrink-0 p-1.5 max-sm:grid max-sm:size-11 max-sm:place-items-center max-sm:-me-1.5 rounded-lg hover:bg-gray-100 dark:hover:bg-slate-800 transition cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
              aria-label={t('common.close', { defaultValue: 'Close' })}
            >
              <X className="h-5 w-5 text-gray-400" />
            </button>
          </div>

          <div className="px-4 sm:px-6 pb-6 pt-4">
            <div>
              <label className="block text-sm font-medium text-gray-700 dark:text-slate-300 mb-2">
                {t('phone.phoneNumber')}
              </label>
              {/* dir="ltr": the row reads [+974][number] in Arabic too, the way
                  a phone number is written; mirrored, the code sat after the
                  number and "+974" was drawn as "974+". */}
              <div className="flex gap-2" dir="ltr">
                <div className="relative shrink-0" ref={dropdownRef}>
                  <button
                    type="button"
                    onClick={() => setShowDropdown(v => !v)}
                    className="flex items-center gap-1.5 px-3 py-3 bg-white dark:bg-slate-800 border border-gray-200 dark:border-slate-700 rounded-xl text-sm text-gray-900 dark:text-white hover:border-blue-400 transition-all cursor-pointer min-w-[110px]"
                  >
                    <span className="text-base">{selectedCountry.flag}</span>
                    <span className="font-medium">{selectedCountry.code}</span>
                    <ChevronDown className={`h-3.5 w-3.5 text-gray-400 transition-transform ms-auto ${showDropdown ? 'rotate-180' : ''}`} />
                  </button>
                  {showDropdown && (
                    <div
                      dir={isArabic ? 'rtl' : 'ltr'}
                      className="absolute top-full mt-1 left-0 w-64 bg-white dark:bg-slate-900 border border-gray-200 dark:border-slate-800 rounded-xl shadow-xl z-10 max-h-60 overflow-y-auto"
                    >
                      {COUNTRY_CODES.map(c => (
                        <button
                          key={c.iso}
                          type="button"
                          onClick={() => { setSelectedCountry(c); setShowDropdown(false); }}
                          className={`w-full flex items-center gap-3 px-3 py-2.5 max-sm:min-h-11 text-sm text-start hover:bg-gray-50 dark:hover:bg-slate-800 transition cursor-pointer ${
                            c.iso === selectedCountry.iso ? 'bg-blue-50 dark:bg-blue-900/20 text-blue-700 dark:text-blue-400' : 'text-gray-700 dark:text-slate-300'
                          }`}
                        >
                          <span className="text-base">{c.flag}</span>
                          <span className="font-medium">{t(`phone.countries.${c.iso}`, { defaultValue: c.name })}</span>
                          <span dir="ltr" className="text-gray-400 dark:text-slate-500 ms-auto">{c.code}</span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
                <input
                  type="tel"
                  value={localNumber}
                  onChange={e => setLocalNumber(toLatinDigits(e.target.value).replace(/[^0-9]/g, ''))}
                  onKeyDown={e => { if (e.key === 'Enter') handleSubmit(); }}
                  placeholder="55123456"
                  maxLength={14}
                  disabled={submitting}
                  aria-invalid={!!fieldError}
                  aria-describedby="booking-phone-hint"
                  className={`flex-1 min-w-0 px-4 max-sm:px-3 py-3 bg-white dark:bg-slate-800 border rounded-xl text-sm text-gray-900 dark:text-white placeholder:text-gray-400 dark:placeholder:text-slate-500 outline-none focus:ring-2 transition-all disabled:opacity-60 ${
                    fieldError
                      ? 'border-red-400 dark:border-red-700 focus:border-red-500 focus:ring-red-500/20'
                      : 'border-gray-200 dark:border-slate-700 focus:border-blue-500 focus:ring-blue-500/20'
                  }`}
                  autoFocus
                />
              </div>
              {/* Error under the field (local validation OR the server's answer
                  to the booking request) — the number stays in the field. */}
              {fieldError ? (
                <p role="alert" className="text-xs text-red-600 dark:text-red-400 mt-1.5">
                  {fieldError}
                </p>
              ) : null}
              {submitError && submitErrorAction ? (
                <Link
                  href={submitErrorAction.href}
                  data-testid="phone-submit-error-action"
                  className="mt-2 inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-xl border border-sky-300 dark:border-sky-700 bg-sky-50 dark:bg-sky-900/20 px-4 text-sm font-semibold text-sky-800 dark:text-sky-200 hover:bg-sky-100 dark:hover:bg-sky-900/40 transition-colors"
                >
                  {submitErrorAction.label}
                  <ArrowRight className="h-4 w-4 rtl:rotate-180" aria-hidden="true" />
                </Link>
              ) : null}
              <p id="booking-phone-hint" className="text-xs text-gray-400 dark:text-slate-500 mt-1.5">{t('phone.withoutCountryCode')}</p>
              <button
                type="button"
                onClick={handleSubmit}
                disabled={!localNumber.trim() || submitting}
                aria-busy={submitting}
                className="w-full mt-4 py-3 bg-blue-600 hover:bg-blue-700 text-white font-semibold rounded-xl transition-all disabled:opacity-50 flex items-center justify-center gap-2 cursor-pointer"
              >
                {submitting ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                    {t('phone.saving')}
                  </>
                ) : (
                  t('phone.saveAndContinue')
                )}
              </button>
              {allowSkip && (
                <button
                  type="button"
                  onClick={onClose}
                  className="w-full mt-2 py-2.5 max-sm:min-h-11 text-sm text-gray-500 dark:text-slate-400 hover:text-gray-700 dark:hover:text-slate-300 transition-colors cursor-pointer"
                >
                  {t('phone.skipForNow')}
                </button>
              )}
            </div>
          </div>
        </motion.div>
      </div>
    </AnimatePresence>
  );
}
