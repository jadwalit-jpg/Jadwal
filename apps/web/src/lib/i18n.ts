import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import en from '@/locales/en.json';
import ar from '@/locales/ar.json';
import {
  LANG_COOKIE,
  LANG_STORAGE_KEY as STORAGE_KEY,
  isLang,
  type Lang,
} from './lang-cookie';
import { isLocalizablePath } from './locale-path';

export { LANG_COOKIE, STORAGE_KEY, isLang };
export type { Lang };

/**
 * Read the language cookie on the client. Used for non-localized routes
 * (admin/vendor/…) where the UI language is the user's stored preference.
 */
export function readLangCookieClient(): Lang {
  if (typeof document === 'undefined') return 'en';
  const match = document.cookie.match(/(?:^|;\s*)jadwal_lang=(en|ar)/);
  return (match?.[1] as Lang) ?? 'en';
}

/**
 * Resolve the client language the SAME way the server does (see readLangServer):
 * the URL is the source of truth on public routes.
 *   - `/ar/...`            → 'ar'
 *   - public unprefixed    → 'en' (English lives at the root; the cookie only
 *                            drives the middleware redirect, never the rendered
 *                            language once you're on an unprefixed page)
 *   - non-localized routes → the cookie (admin/vendor/auth UI preference)
 * Keeping this identical to the server's resolution is what prevents hydration
 * mismatches now that language comes from the URL, not the cookie.
 */
export function readLangClient(): Lang {
  if (typeof window === 'undefined') return 'en';
  const path = window.location.pathname;
  if (path === '/ar' || path.startsWith('/ar/')) return 'ar';
  if (isLocalizablePath(path)) return 'en';
  return readLangCookieClient();
}

/**
 * Initialise i18next. On the server this runs once with whatever `lng` is
 * passed to changeLanguage() from the layout's cookies() read. On the client
 * it reads the cookie synchronously (same source of truth as server).
 */
i18n.use(initReactI18next).init({
  resources: { en: { translation: en }, ar: { translation: ar } },
  lng: typeof document === 'undefined' ? 'en' : readLangClient(),
  fallbackLng: 'en',
  interpolation: { escapeValue: false },
  react: { useSuspense: false },
});

/**
 * Save the language so the server can read it on the next request: a cookie
 * (1 year, root path, SameSite=Lax; survives top-level navigation and blocks
 * third-party contexts) plus localStorage (legacy, kept so in-flight tabs keep
 * working). The cookie is not HttpOnly because the client-side i18n init reads
 * it synchronously to avoid a paint flash on hard refresh. The Secure flag is
 * set only over HTTPS so local development over plain http still works. The
 * value is enum-bounded ('en' | 'ar'), so it is not an injection surface.
 *
 * Called on every language change, and by I18nProvider for a visitor who
 * ARRIVES on an /ar link. That second case never fires `languageChanged` (the
 * page already starts in Arabic), so before it existed such a visitor had no
 * cookie at all, and every page without an /ar address (login, My Bookings,
 * the return from the payment provider) loaded in English for them.
 */
export function persistLang(lng: Lang): void {
  if (typeof window === 'undefined') return;
  try { localStorage.setItem(STORAGE_KEY, lng); } catch { /* private mode */ }
  const isSecure = window.location.protocol === 'https:';
  const flags = `path=/; max-age=31536000; samesite=lax${isSecure ? '; secure' : ''}`;
  document.cookie = `${LANG_COOKIE}=${lng}; ${flags}`;
}

/** On change: save the choice and apply dir + lang to the live document. */
i18n.on('languageChanged', (lng) => {
  if (typeof window === 'undefined') return;
  if (isLang(lng)) persistLang(lng);
  document.documentElement.lang = lng;
  document.documentElement.dir = lng === 'ar' ? 'rtl' : 'ltr';
});

export default i18n;
