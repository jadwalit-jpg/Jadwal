'use client';

import React, { useState, useEffect, Suspense } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { useRouter } from 'next/navigation';
import { useAuth } from '@/context/auth-context';
import { useToast } from '@/components/toast';
import api from '@/lib/api';
import { localized } from '@/lib/localize';
import Link from 'next/link';
import { Building2, CheckCircle, LogIn, UserPlus } from 'lucide-react';
import { sanitize, sanitizeObject, validateEmail, validatePassword, validateFullName, validatePhone, validateSlug, validateBusinessNameEn, validateBusinessNameAr, validationMessage } from '@/lib/validation';
import { getApiError } from '@/lib/api-error';
import { localePath } from '@/lib/locale-path';
import CustomSelect from '@/components/custom-select';
import PasswordStrengthMeter from '@/components/password-strength-meter';
import { evaluatePassword } from '@/lib/password-strength';

interface Country {
  id: string;
  nameEn: string;
  isoCode: string;
}

// Terms / Privacy links inside a sentence. On phones the two links and the
// "and" between them are one wrapping row and each link is a 44px-tall box in
// it. No negative margins: a link that wraps gets its own 44px row, so the two
// tap areas can never lie over each other.
const legalLinks = 'max-sm:inline-flex max-sm:flex-wrap max-sm:items-center max-sm:gap-x-1';
const legalLinkTap = 'max-sm:inline-flex max-sm:min-h-11 max-sm:items-center';

const inputCls =
  'w-full px-4 py-3 bg-gray-50 dark:bg-slate-900/50 border border-gray-200 dark:border-slate-800 focus:border-blue-500 focus:ring-1 focus:ring-blue-500 rounded-xl text-sm text-gray-900 dark:text-white outline-none transition-all placeholder:text-gray-400 dark:placeholder:text-slate-600';

export default function VendorAuthPage() {
  return (
    <Suspense>
      <VendorAuthContent />
    </Suspense>
  );
}

function VendorAuthContent() {
  const { t, i18n } = useTranslation();
  const isAr = i18n.language === 'ar';
  // Home, Terms and Privacy have an /ar address: an Arabic visitor stays on it.
  const lang = isAr ? 'ar' : 'en';
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const { user, loading, login, checkAuth } = useAuth();
  const router = useRouter();
  const { toast } = useToast();

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loginError, setLoginError] = useState('');
  const [isLoggingIn, setIsLoggingIn] = useState(false);

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [registerError, setRegisterError] = useState('');
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [success, setSuccess] = useState(false);
  const [countryId, setCountryId] = useState('');
  // Explicit T&P consent — gated submit on the register tab. Per the launch-prep
  // §5.A plan the vendor agreement carries different commercial weight than
  // the customer agreement (commission, payouts, suspension are vendor-only),
  // so we require a checkbox tick instead of the implied-consent text the
  // customer form uses. T&P content reuses the existing customer
  // `/privacy` + `/terms` pages until the lawyer-reviewed vendor pages ship.
  const [agreedTerms, setAgreedTerms] = useState(false);
  const [businessNameEn, setBusinessNameEn] = useState('');
  const [slug, setSlug] = useState('');
  const [pwValue, setPwValue] = useState(''); // controlled — drives the live strength meter

  const toSlug = (name: string) =>
    name.toLowerCase().trim().replace(/[^a-z0-9\s-]/g, '').replace(/\s+/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '');

  const handleBusinessNameChange = (value: string) => {
    setBusinessNameEn(value);
    // Slug is ALWAYS auto-derived from the business name — the field is read-only
    // (not user-editable), so it can't drift into an invalid value.
    setSlug(toSlug(value));
  };

  const { data: countries } = useQuery<Country[]>({
    queryKey: ['public', 'countries'],
    queryFn: async () => {
      const { data } = await api.get('/catalog/countries');
      return data;
    },
  });

  useEffect(() => {
    if (!loading && user) {
      if (user.role === 'VENDOR') router.push(`/vendor/${user.vendor?.slug ?? 'portal'}/dashboard`);
    }
  }, [user, loading, router]);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsLoggingIn(true);
    setLoginError('');

    try {
      const loggedInUser = await login(email, password);
      if (loggedInUser.role !== 'VENDOR') {
        await api.post('/auth/logout');
        await checkAuth();
        setLoginError(t('vendorSignup.accessDenied'));
        setIsLoggingIn(false);
        return;
      }
      router.push(`/vendor/${loggedInUser.vendor?.slug ?? 'portal'}/dashboard`);
    } catch (err) {
      setLoginError(getApiError(err, t('errors.AUTH.INVALID_CREDENTIALS')));
    } finally {
      setIsLoggingIn(false);
    }
  };

  const handleRegister = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setIsSubmitting(true);
    setRegisterError('');
    const errs: Record<string, string> = {};

    const fd = new FormData(e.currentTarget);
    const fullName = sanitize((fd.get('fullName') as string) || '');
    const emailVal = sanitize((fd.get('email') as string) || '');
    const rawPhone = ((fd.get('phone') as string) || '').replace(/[\s\-()]/g, '');
    const phone = sanitize(rawPhone);
    const pw = (fd.get('password') as string) || '';
    const confirmPw = (fd.get('confirmPassword') as string) || '';
    const businessNameEn = sanitize((fd.get('businessNameEn') as string) || '');
    const businessNameAr = sanitize((fd.get('businessNameAr') as string) || '');
    const businessId = sanitize((fd.get('businessId') as string) || '');
    const slug = sanitize((fd.get('slug') as string) || '');
    const countryId = (fd.get('countryId') as string) || '';
    const website = (fd.get('website') as string) || ''; // honeypot — humans never fill

    // Per-field validation
    const nameCheck = validateFullName(fullName);
    if (!nameCheck.valid) errs.fullName = validationMessage(nameCheck, t);

    const emailCheck = validateEmail(emailVal);
    if (!emailCheck.valid) errs.email = validationMessage(emailCheck, t);

    const pwCheck = validatePassword(pw);
    if (!pwCheck.valid) errs.password = validationMessage(pwCheck, t);
    else {
      // Authoritative strength gate — same zxcvbn rules + userInputs as the server
      // (lib/password-strength). Catches a weak password HERE with a clear reason
      // instead of letting it round-trip to an opaque prod 400 ("Bad Request").
      const strength = await evaluatePassword(pw, [emailVal, fullName, phone]);
      if (!strength.ok) {
        const tooWeak = t('auth.passwordStrength.tooWeak', { defaultValue: 'Password is too weak. Use a longer, less common password.' });
        // The checker's own hints exist in English only: an Arabic page shows
        // the translated sentence instead.
        errs.password = isAr ? tooWeak : strength.warning || strength.suggestions[0] || tooWeak;
      }
    }

    if (pw && confirmPw && pw !== confirmPw) errs.confirmPassword = t('auth.toast.passwordsNoMatch'); // nosemgrep: ajinabraham.njsscan.generic.hardcoded_secrets.node_password
    else if (!confirmPw) errs.confirmPassword = t('auth.confirmPasswordRequired'); // nosemgrep: ajinabraham.njsscan.generic.hardcoded_secrets.node_password

    if (phone) {
      const phoneCheck = validatePhone(rawPhone);
      if (!phoneCheck.valid) errs.phone = validationMessage(phoneCheck, t);
    }

    const bizEnCheck = validateBusinessNameEn(businessNameEn);
    if (!bizEnCheck.valid) errs.businessNameEn = validationMessage(bizEnCheck, t);
    const bizArCheck = validateBusinessNameAr(businessNameAr);
    if (!bizArCheck.valid) errs.businessNameAr = validationMessage(bizArCheck, t);
    if (!businessId.trim()) errs.businessId = t('vendorSignup.businessIdRequired');

    const slugCheck = validateSlug(slug);
    if (!slugCheck.valid) errs.slug = validationMessage(slugCheck, t);

    if (!countryId) errs.countryId = t('vendorSignup.countryRequired');

    // Defence in depth — the submit button is also disabled until the checkbox
    // is ticked, but a hand-crafted POST could bypass the disabled attribute.
    if (!agreedTerms) errs.agreedTerms = t('vendor.mustAgreeTerms');

    if (Object.keys(errs).length > 0) {
      setFieldErrors(errs);
      setIsSubmitting(false);
      return;
    }

    setFieldErrors({});

    try {
      await api.post('/auth/register/vendor', {
        ...sanitizeObject({
          fullName,
          email: emailVal,
          businessNameEn,
          businessNameAr,
          businessId,
          slug,
          phone: phone || undefined,
          countryId,
          website: website || undefined, // honeypot
        }),
        password: pw, // Never sanitize passwords — sanitize() strips valid chars like <, >
        // Explicit Terms + Privacy consent — reflects the actual checkbox state
        // (the line-155 guard already blocks submit unless it's true; sending the
        // real value means the server @Equals(true) rejects even if that guard is
        // ever removed). Also confirms 18+.
        termsAccepted: agreedTerms,
      });

      setSuccess(true);
      toast(t('vendor.toast.registrationSubmitted'));
    } catch (err) {
      const msg = getApiError(err, t('vendorSignup.registrationFailed'));
      setRegisterError(msg);
      toast(msg, 'error');
    } finally {
      setIsSubmitting(false);
    }
  };

  if (loading) return null;

  // Success screen
  if (success) {
    return (
      <div className="grid min-h-svh lg:grid-cols-2 font-outfit">
        <div className="flex min-w-0 flex-col gap-4 p-6 md:p-10 bg-white dark:bg-slate-950">
          <div className="flex justify-center gap-2 md:justify-start">
            <Link href={localePath('/', lang)} className="flex items-center gap-1 font-bold max-sm:min-h-11">
              <span className="text-xl text-gray-900 dark:text-white">AL Jadwal</span>
              <span className="text-xl text-blue-600">الجدول</span>
            </Link>
          </div>
          <div className="flex flex-1 items-center justify-center">
            <div className="w-full max-w-sm text-center">
              <div className="mx-auto w-16 h-16 rounded-full bg-emerald-500/10 flex items-center justify-center mb-6">
                <CheckCircle className="h-8 w-8 text-emerald-500" />
              </div>
              <h2 className="text-2xl font-bold text-gray-900 dark:text-white mb-3">{t('vendor.registrationSubmitted')}</h2>
              <p className="text-sm text-gray-500 dark:text-slate-400 mb-8">
                {t('vendor.pendingApproval')}
              </p>
              <button
                type="button"
                onClick={() => { setSuccess(false); setMode('login'); }}
                className="w-full py-3 bg-blue-600 hover:bg-blue-700 text-white font-semibold rounded-xl transition-all"
              >
                {t('vendor.goToLogin')}
              </button>
            </div>
          </div>
        </div>
        <RightPanel />
      </div>
    );
  }

  return (
    <div className="grid min-h-svh lg:grid-cols-2 font-outfit">
      {/* Left — Form */}
      <div className="flex min-w-0 flex-col gap-4 p-6 md:p-10 bg-white dark:bg-slate-950">
        <div className="flex justify-center gap-2 md:justify-start">
          <Link href={localePath('/', lang)} className="flex items-center gap-1 font-bold max-sm:min-h-11">
            <span className="text-xl text-gray-900 dark:text-white">AL Jadwal</span>
            <span className="text-xl text-blue-600">الجدول</span>
          </Link>
        </div>

        <div className="flex flex-1 items-center justify-center">
          <div className="w-full max-w-md">
            {/* Header */}
            <div className="mb-6">
              <h1 className="text-2xl font-bold text-gray-900 dark:text-white mb-1">{t('vendor.portalTitle')}</h1>
              <p className="text-sm text-gray-500 dark:text-slate-400">
                {mode === 'login' ? t('vendor.signInDesc') : t('vendor.joinDesc')}
              </p>
            </div>

            {/* Toggle Switch */}
            <div className="mb-6">
              <div className="relative bg-gray-100 dark:bg-slate-900/60 border border-gray-200 dark:border-slate-800 rounded-xl p-1 flex items-center">
                <div
                  className={`absolute top-1 bottom-1 w-[calc(50%-4px)] bg-blue-600 rounded-lg shadow-lg shadow-blue-600/20 transition-all duration-300 ease-out ${
                    mode === 'login' ? 'inset-s-1' : 'inset-s-[calc(50%+2px)]'
                  }`}
                />

                <button
                  type="button"
                  onClick={() => setMode('login')}
                  className={`relative z-10 flex-1 flex items-center justify-center gap-2 py-2.5 max-sm:min-h-11 rounded-lg text-sm font-semibold transition-colors duration-300 ${
                    mode === 'login' ? 'text-white' : 'text-gray-500 dark:text-slate-400 hover:text-gray-700 dark:hover:text-slate-300'
                  }`}
                >
                  <LogIn className="h-4 w-4" />
                  {t('vendor.signIn')}
                </button>

                <button
                  type="button"
                  onClick={() => setMode('register')}
                  className={`relative z-10 flex-1 flex items-center justify-center gap-2 py-2.5 max-sm:min-h-11 rounded-lg text-sm font-semibold transition-colors duration-300 ${
                    mode === 'register' ? 'text-white' : 'text-gray-500 dark:text-slate-400 hover:text-gray-700 dark:hover:text-slate-300'
                  }`}
                >
                  <UserPlus className="h-4 w-4" />
                  {t('vendor.register')}
                </button>
              </div>
            </div>

            {/* Login Form */}
            {mode === 'login' && (
              <form onSubmit={handleLogin} className="space-y-4">
                {loginError && (
                  <div className="p-3 bg-red-500/10 border border-red-500/20 rounded-xl">
                    <p className="text-red-600 dark:text-red-400 text-sm font-medium">{loginError}</p>
                  </div>
                )}

                <div className="space-y-1.5">
                  <label htmlFor="vendor-login-email" className="text-sm font-medium text-gray-700 dark:text-slate-300 ms-0.5">{t('auth.emailAddress')}</label>
                  <input
                    id="vendor-login-email"
                    name="email"
                    type="email"
                    dir="ltr"
                    autoComplete="email"
                    required
                    className={`${inputCls} rtl:text-right`}
                    placeholder="name@example.com"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                  />
                </div>

                <div className="space-y-1.5">
                  <div className="flex justify-between items-center ms-0.5">
                    <label htmlFor="vendor-login-password" className="text-sm font-medium text-gray-700 dark:text-slate-300">{t('auth.password')}</label>
                  </div>
                  <input
                    id="vendor-login-password"
                    name="password"
                    type="password"
                    autoComplete="current-password"
                    required
                    className={inputCls}
                    placeholder="••••••••"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                  />
                </div>

                <button
                  type="submit"
                  disabled={isLoggingIn}
                  className="w-full py-3 bg-blue-600 hover:bg-blue-700 text-white font-semibold rounded-xl transition-all active:scale-[0.98] disabled:opacity-50 shadow-sm"
                >
                  {isLoggingIn ? t('auth.signingIn') : t('vendor.signIn')}
                </button>

                {/* Informational T&P note on the login tab — no checkbox here
                    (consent was given at registration). The visible reminder
                    keeps the legal links one click away on every sign-in. */}
                <p className="mt-4 text-center text-xs text-gray-500 dark:text-slate-500">
                  {t('vendor.loginAgreeNote')}{' '}
                  <span className={`${legalLinks} max-sm:justify-center`}>
                    <Link href={localePath('/terms', lang)} className={`underline hover:text-gray-700 dark:hover:text-slate-300 ${legalLinkTap}`}>{t('terms.title')}</Link>
                    {' '}{t('auth.and')}{' '}
                    <Link href={localePath('/privacy', lang)} className={`underline hover:text-gray-700 dark:hover:text-slate-300 ${legalLinkTap}`}>{t('privacy.title')}</Link>
                  </span>
                </p>
              </form>
            )}

            {/* Register Form */}
            {mode === 'register' && (
              <form onSubmit={handleRegister} className="space-y-4">
                {registerError && (
                  <div className="p-3 bg-red-500/10 border border-red-500/20 rounded-xl">
                    <p className="text-red-600 dark:text-red-400 text-sm font-medium">{registerError}</p>
                  </div>
                )}

                {/* Account Details */}
                <div>
                  <p className="text-xs font-semibold text-gray-400 dark:text-slate-500 uppercase tracking-wider rtl:tracking-normal mb-2 ms-0.5">{t('vendor.accountDetails')}</p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <div>
                      <input name="fullName" type="text" maxLength={100} placeholder={t('auth.fullName')} className={`${inputCls} ${fieldErrors.fullName ? '!border-red-500' : ''}`} />
                      {fieldErrors.fullName && <p className="text-xs text-red-500 mt-1 ms-0.5">{fieldErrors.fullName}</p>}
                    </div>
                    <div>
                      <input name="email" type="email" dir="ltr" maxLength={254} placeholder={t('auth.emailAddress')} className={`${inputCls} rtl:text-right ${fieldErrors.email ? '!border-red-500' : ''}`} />
                      {fieldErrors.email && <p className="text-xs text-red-500 mt-1 ms-0.5">{fieldErrors.email}</p>}
                    </div>
                    <div>
                      {/* dir="ltr": a number keeps its "+" in front on the Arabic page. */}
                      <input name="phone" type="tel" dir="ltr" placeholder={t('auth.phone')} maxLength={20} className={`${inputCls} rtl:text-right ${fieldErrors.phone ? '!border-red-500' : ''}`} />
                      {fieldErrors.phone && <p className="text-xs text-red-500 mt-1 ms-0.5">{fieldErrors.phone}</p>}
                    </div>
                    <div>
                      <input name="password" type="password" minLength={8} maxLength={128} placeholder={t('auth.passwordHint')} value={pwValue} onChange={(e) => setPwValue(e.target.value)} className={`${inputCls} ${fieldErrors.password ? '!border-red-500' : ''}`} />
                      {fieldErrors.password && <p className="text-xs text-red-500 mt-1 ms-0.5">{fieldErrors.password}</p>}
                    </div>
                    <div className="sm:col-span-2">
                      <input name="confirmPassword" type="password" minLength={8} maxLength={128} placeholder={t('auth.confirmPassword')} className={`${inputCls} ${fieldErrors.confirmPassword ? '!border-red-500' : ''}`} />
                      {fieldErrors.confirmPassword && <p className="text-xs text-red-500 mt-1 ms-0.5">{fieldErrors.confirmPassword}</p>}
                    </div>
                    {pwValue && (
                      <div className="sm:col-span-2">
                        <PasswordStrengthMeter password={pwValue} identityParts={[businessNameEn]} />
                      </div>
                    )}
                  </div>
                </div>

                {/* Business Details */}
                <div>
                  <p className="text-xs font-semibold text-gray-400 dark:text-slate-500 uppercase tracking-wider rtl:tracking-normal mb-2 ms-0.5">{t('vendor.businessDetails')}</p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <div>
                      <input name="businessNameEn" type="text" maxLength={200} placeholder={t('vendor.businessNameEn')} value={businessNameEn} onChange={(e) => handleBusinessNameChange(e.target.value)} className={`${inputCls} ${fieldErrors.businessNameEn ? '!border-red-500' : ''}`} />
                      {fieldErrors.businessNameEn && <p className="text-xs text-red-500 mt-1 ms-0.5">{fieldErrors.businessNameEn}</p>}
                    </div>
                    <div>
                      <input name="businessNameAr" type="text" maxLength={200} placeholder={t('vendor.businessNameAr')} className={`${inputCls} ${fieldErrors.businessNameAr ? '!border-red-500' : ''}`} />
                      {fieldErrors.businessNameAr && <p className="text-xs text-red-500 mt-1 ms-0.5">{fieldErrors.businessNameAr}</p>}
                    </div>
                    <div>
                      <input name="businessId" type="text" maxLength={50} placeholder={t('vendor.businessId')} className={`${inputCls} ${fieldErrors.businessId ? '!border-red-500' : ''}`} />
                      {fieldErrors.businessId && <p className="text-xs text-red-500 mt-1 ms-0.5">{fieldErrors.businessId}</p>}
                    </div>
                    <div>
                      <input name="slug" type="text" maxLength={60} placeholder={t('vendor.slugHint')} value={slug} readOnly aria-readonly="true" tabIndex={-1} title={t('vendorSignup.slugAutoHint')} className={`${inputCls} cursor-not-allowed bg-gray-100 dark:bg-slate-800/60 text-gray-500 dark:text-slate-400 ${fieldErrors.slug ? '!border-red-500' : ''}`} />
                      {fieldErrors.slug && <p className="text-xs text-red-500 mt-1 ms-0.5">{fieldErrors.slug}</p>}
                    </div>
                    <div className="sm:col-span-2">
                      <input type="hidden" name="countryId" value={countryId} readOnly />
                      <CustomSelect
                        options={countries?.map((c) => ({ value: c.id, label: `${localized(c, 'name')} (${c.isoCode})` })) ?? []}
                        value={countryId}
                        onChange={(val) => setCountryId(val)}
                        placeholder={t('vendor.selectCountry')}
                        className="w-full"
                      />
                      {fieldErrors.countryId && <p className="text-xs text-red-500 mt-1 ms-0.5">{fieldErrors.countryId}</p>}
                    </div>
                  </div>
                </div>

                {/* Honeypot — visually hidden + aria-hidden + tabIndex=-1 +
                    autocomplete=off so password managers + screen readers + humans
                    skip it. Naive bots that auto-fill every input WILL fill it;
                    backend treats any non-empty value as a silent bot signup
                    (see register-vendor honeypot in auth.service.ts).
                    Hidden in place (1x1px, clipped) and not parked at
                    left:-9999px: an Arabic page scrolls towards the left, so
                    that offset made the page 10,000px wide. */}
                <div
                  aria-hidden="true"
                  style={{
                    position: 'absolute',
                    width: '1px',
                    height: '1px',
                    margin: '-1px',
                    padding: 0,
                    overflow: 'hidden',
                    clip: 'rect(0, 0, 0, 0)',
                    clipPath: 'inset(50%)',
                    whiteSpace: 'nowrap',
                    border: 0,
                    pointerEvents: 'none',
                  }}
                >
                  <label htmlFor="register-vendor-website">Leave this field blank</label>
                  <input
                    id="register-vendor-website"
                    name="website"
                    type="text"
                    tabIndex={-1}
                    autoComplete="off"
                  />
                </div>

                {/* T&P consent — mandatory. Submit button stays disabled
                    until the checkbox is ticked AND handleRegister also
                    re-asserts the value as defence in depth. */}
                <div>
                  <label className="flex items-start max-sm:items-center gap-3 max-sm:min-h-11 text-sm text-gray-700 dark:text-slate-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={agreedTerms}
                      onChange={(e) => {
                        setAgreedTerms(e.target.checked);
                        if (e.target.checked && fieldErrors.agreedTerms) {
                          setFieldErrors((prev) => {
                            const { agreedTerms: _, ...rest } = prev;
                            return rest;
                          });
                        }
                      }}
                      className="mt-0.5 max-sm:mt-0 h-4 w-4 max-sm:h-6 max-sm:w-6 shrink-0 rounded border-gray-300 dark:border-slate-700 text-blue-600 focus:ring-blue-500 cursor-pointer"
                    />
                    <span>
                      {t('vendor.agreeTerms')}{' '}
                      <span className={legalLinks}>
                        <Link href={localePath('/terms', lang)} target="_blank" rel="noopener noreferrer" className={`text-blue-600 dark:text-blue-400 underline hover:text-blue-700 dark:hover:text-blue-300 ${legalLinkTap}`}>{t('terms.title')}</Link>
                        {' '}{t('auth.and')}{' '}
                        <Link href={localePath('/privacy', lang)} target="_blank" rel="noopener noreferrer" className={`text-blue-600 dark:text-blue-400 underline hover:text-blue-700 dark:hover:text-blue-300 ${legalLinkTap}`}>{t('privacy.title')}</Link>
                      </span>
                    </span>
                  </label>
                  {fieldErrors.agreedTerms && (
                    <p className="mt-1.5 text-xs text-red-500">{fieldErrors.agreedTerms}</p>
                  )}
                </div>

                <button
                  type="submit"
                  disabled={isSubmitting || !agreedTerms}
                  className="w-full py-3 bg-blue-600 hover:bg-blue-700 text-white font-semibold rounded-xl transition-all active:scale-[0.98] disabled:opacity-50 disabled:cursor-not-allowed shadow-sm"
                >
                  {isSubmitting ? t('vendor.submitting') : t('vendor.submitRegistration')}
                </button>
              </form>
            )}
          </div>
        </div>
      </div>

      {/* Right — Visual */}
      <RightPanel />
    </div>
  );
}

function RightPanel() {
  const { t } = useTranslation();
  return (
    <div className="relative hidden lg:block overflow-hidden">
      <div className="absolute inset-0 bg-linear-to-br from-blue-600 via-indigo-600 to-violet-700" />
      <div className="absolute top-20 -inset-s-20 w-96 h-96 bg-white/10 rounded-full blur-[100px]" />
      <div className="absolute bottom-20 -inset-e-20 w-80 h-80 bg-blue-400/20 rounded-full blur-[80px]" />

      <div className="relative flex flex-col items-center justify-center h-full p-12 text-center">
        <div className="w-16 h-16 rounded-2xl bg-white/10 backdrop-blur-sm flex items-center justify-center mb-6">
          <Building2 className="h-8 w-8 text-white" />
        </div>
        <h2 className="text-3xl font-bold text-white mb-3">{t('vendor.growBusiness')}</h2>
        <p className="text-blue-100 max-w-sm leading-relaxed">
          {t('vendor.growBusinessDesc')}
        </p>
      </div>
    </div>
  );
}
