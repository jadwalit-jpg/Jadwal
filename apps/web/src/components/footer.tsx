'use client';

import { LocaleLink as Link } from '@/components/locale-link';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Mail, Phone, MapPin } from 'lucide-react';
import { Instagram } from '@/components/icons/instagram';
import { useCookieConsent } from '@/context/cookie-consent';
import { useLandingNav } from '@/context/landing-nav-context';
import api from '@/lib/api';

interface PlatformInfo {
  platformName: string;
  supportEmail: string | null;
  supportPhone: string | null;
  aboutText: string | null;
}

export default function Footer() {
  const { t, i18n } = useTranslation();
  const { reopen } = useCookieConsent();
  const isAr = (i18n.language || '').toLowerCase().startsWith('ar');
  const landingNav = useLandingNav();
  const { data: platform } = useQuery<PlatformInfo>({
    queryKey: ['platform-info'],
    queryFn: () => api.get('/catalog/platform-info').then(r => r.data),
    staleTime: 5 * 60 * 1000,
  });

  // Brand wordmark + copyright use the fixed brand name (not the editable
  // platform setting), so the logo is consistent with the navbar everywhere.
  const name = t('footer.legalEntity');

  return (
    <footer className="border-t border-gray-100 dark:border-slate-800/60 bg-white dark:bg-slate-950">
      {/* Phones: the WhatsApp button floats over the bottom corner (48px tall,
          1rem or the home-indicator inset from the bottom edge). The copyright
          line is centred and as wide as the screen, so the bottom padding is
          the button's top edge plus 12px: the line ends above the button in
          both directions instead of under it. */}
      <div className="max-w-7xl mx-auto px-6 py-16 max-sm:pb-[calc(max(1rem,env(safe-area-inset-bottom,0px))+3.75rem)]">
        {/* Phones: link rows are 44px tall (no extra gap between them), the two
            link columns get a narrower gutter, and Contact takes the full
            width so the email address fits on one line. */}
        <div className="grid grid-cols-2 md:grid-cols-4 gap-10 max-sm:gap-x-6">
          {/* Brand */}
          <div className="col-span-2 md:col-span-1">
            <Link href="/" className="flex items-center gap-1 max-sm:min-h-11">
              <span className="text-xl font-bold text-gray-900 dark:text-white">{name}</span>
              {/* Arabic accent only in non-Arabic locales — avoids "الجدول جدول". */}
              {!isAr && <span className="text-xl font-bold text-blue-600">{t('brandAr')}</span>}
            </Link>
            <p className="mt-3 text-sm text-gray-500 dark:text-slate-400 leading-relaxed">
              {t('footer.tagline')}
            </p>
          </div>

          {/* Explore */}
          <div>
            <h2 className="text-sm font-semibold text-gray-900 dark:text-white mb-4">{t('footer.explore')}</h2>
            <ul className="space-y-2.5 max-sm:space-y-0">
              <li><Link href="/explore" className="text-sm text-gray-500 dark:text-slate-400 hover:text-blue-600 dark:hover:text-blue-400 transition-colors max-sm:flex max-sm:min-h-11 max-sm:items-center">{t('footer.allActivities')}</Link></li>
              {/* Every launched landing page (Desert Safari, Water Sports, Resorts,
                  Yacht, Caravan, Boat Tours…), labelled with its H1. LocaleLink →
                  /ar/... on the Arabic site. */}
              {landingNav.map((item) => (
                <li key={item.slug}>
                  <Link href={`/${item.slug}`} className="text-sm text-gray-500 dark:text-slate-400 hover:text-blue-600 dark:hover:text-blue-400 transition-colors max-sm:flex max-sm:min-h-11 max-sm:items-center">{isAr ? item.h1.ar : item.h1.en}</Link>
                </li>
              ))}
              {/* Real anchors to the home page sections (/#featured, /ar#featured):
                  crawlable, and they work without JavaScript. */}
              <li><Link href="/#featured" className="text-sm text-gray-500 dark:text-slate-400 hover:text-blue-600 dark:hover:text-blue-400 transition-colors max-sm:flex max-sm:min-h-11 max-sm:items-center">{t('footer.featured')}</Link></li>
              <li><Link href="/#trending" className="text-sm text-gray-500 dark:text-slate-400 hover:text-blue-600 dark:hover:text-blue-400 transition-colors max-sm:flex max-sm:min-h-11 max-sm:items-center">{t('footer.trending')}</Link></li>
            </ul>
          </div>

          {/* Company */}
          <div>
            <h2 className="text-sm font-semibold text-gray-900 dark:text-white mb-4">{t('footer.company')}</h2>
            <ul className="space-y-2.5 max-sm:space-y-0">
              <li><Link href="/about" className="text-sm text-gray-500 dark:text-slate-400 hover:text-blue-600 dark:hover:text-blue-400 transition-colors max-sm:flex max-sm:min-h-11 max-sm:items-center">{t('footer.about')}</Link></li>
              <li><Link href="/contact" className="text-sm text-gray-500 dark:text-slate-400 hover:text-blue-600 dark:hover:text-blue-400 transition-colors max-sm:flex max-sm:min-h-11 max-sm:items-center">{t('footer.contactUs')}</Link></li>
              <li><Link href="/register/vendor" className="text-sm text-gray-500 dark:text-slate-400 hover:text-blue-600 dark:hover:text-blue-400 transition-colors max-sm:flex max-sm:min-h-11 max-sm:items-center">{t('footer.becomeVendor')}</Link></li>
              <li><Link href="/terms" className="text-sm text-gray-500 dark:text-slate-400 hover:text-blue-600 dark:hover:text-blue-400 transition-colors max-sm:flex max-sm:min-h-11 max-sm:items-center">{t('footer.terms')}</Link></li>
              <li><Link href="/privacy" className="text-sm text-gray-500 dark:text-slate-400 hover:text-blue-600 dark:hover:text-blue-400 transition-colors max-sm:flex max-sm:min-h-11 max-sm:items-center">{t('footer.privacy')}</Link></li>
              {/* Re-opens the consent banner. This is the ONLY way to change an
                  analytics/marketing choice once it has been made — the banner
                  itself never reappears on its own — so without it the PDPPL
                  right to withdraw consent, which our own Privacy Policy
                  promises, had no mechanism behind it. */}
              <li>
                <button
                  type="button"
                  onClick={reopen}
                  className="text-sm text-gray-500 dark:text-slate-400 hover:text-blue-600 dark:hover:text-blue-400 transition-colors text-start max-sm:flex max-sm:min-h-11 max-sm:w-full max-sm:items-center"
                >
                  {t('footer.cookiePreferences')}
                </button>
              </li>
            </ul>
          </div>

          {/* Contact */}
          <div className="max-sm:col-span-2">
            <h2 className="text-sm font-semibold text-gray-900 dark:text-white mb-4">{t('footer.contact')}</h2>
            <ul className="space-y-2.5 max-sm:space-y-0">
              {platform?.supportEmail && (
                <li>
                  <a href={`mailto:${platform.supportEmail}`} className="flex items-center gap-2 text-sm text-gray-500 dark:text-slate-400 hover:text-blue-600 dark:hover:text-blue-400 transition-colors max-sm:min-h-11">
                    <Mail className="h-3.5 w-3.5 shrink-0" />
                    <span dir="ltr" className="user-text">{platform.supportEmail}</span>
                  </a>
                </li>
              )}
              <li>
                {/* target=_blank with rel=noopener noreferrer to prevent
                    reverse-tabnabbing (the Instagram tab can't access
                    window.opener and re-navigate this site). */}
                <a
                  href="https://www.instagram.com/jadwal.qtr/"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex items-center gap-2 text-sm text-gray-500 dark:text-slate-400 hover:text-pink-600 dark:hover:text-pink-400 transition-colors max-sm:min-h-11"
                >
                  <Instagram className="h-3.5 w-3.5 shrink-0" />
                  {/* dir=ltr: in Arabic the "@" would otherwise jump to the end
                      of the handle, and the phone number's groups would swap. */}
                  <span dir="ltr">@jadwal.qtr</span>
                </a>
              </li>
              {platform?.supportPhone && (
                <li>
                  <a href={`tel:${platform.supportPhone.replace(/\s/g, '')}`} className="flex items-center gap-2 text-sm text-gray-500 dark:text-slate-400 hover:text-blue-600 dark:hover:text-blue-400 transition-colors max-sm:min-h-11">
                    <Phone className="h-3.5 w-3.5 shrink-0" />
                    <span dir="ltr">{platform.supportPhone}</span>
                  </a>
                </li>
              )}
              <li className="flex items-start gap-2 text-sm text-gray-500 dark:text-slate-400 leading-relaxed">
                <MapPin className="h-3.5 w-3.5 shrink-0 mt-0.5" />
                <span>{t('footer.address')}</span>
              </li>
            </ul>
          </div>
        </div>

        <div className="mt-12 pt-8 border-t border-gray-100 dark:border-slate-800/60 flex flex-col sm:flex-row items-center justify-between gap-4">
          <p className="text-sm text-gray-500 dark:text-slate-400">&copy; {new Date().getFullYear()} {name}. {t('footer.rights')}</p>
        </div>
      </div>
    </footer>
  );
}
