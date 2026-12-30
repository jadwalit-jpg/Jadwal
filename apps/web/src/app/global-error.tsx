'use client';

import { useSyncExternalStore } from 'react';
import { LANG_COOKIE } from '@/lib/lang-cookie';
import { hasArPrefix, isLocalizablePath } from '@/lib/locale-path';

/**
 * Last-resort error page. It replaces the whole document, root layout and
 * providers included, so there is no i18n context here and the two sentences
 * are written out in both languages (the same words as `error.title` and
 * `error.tryAgain` in the locale files).
 */
const TEXT = {
  en: { title: 'Something went wrong', retry: 'Try again' },
  ar: { title: 'حدث خطأ ما', retry: 'حاول مرة أخرى' },
} as const;

/** The page's language, resolved the way lib/i18n does: the /ar address on
    public pages, the saved choice on pages that have no /ar address. */
function pageLang(): 'en' | 'ar' {
  const path = window.location.pathname;
  if (hasArPrefix(path)) return 'ar';
  if (isLocalizablePath(path)) return 'en';
  return new RegExp(`(?:^|;\\s*)${LANG_COOKIE}=ar(?:;|$)`).test(document.cookie) ? 'ar' : 'en';
}

const subscribe = () => () => {};
const serverLang = (): 'en' | 'ar' => 'en';

export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  // Read in the browser only; a server render and the hydration that follows
  // both use English, so the two always match.
  const lang = useSyncExternalStore(subscribe, pageLang, serverLang);
  const text = TEXT[lang];
  return (
    <html lang={lang} dir={lang === 'ar' ? 'rtl' : 'ltr'}>
      <body className="flex min-h-screen items-center justify-center bg-gray-50 dark:bg-slate-950">
        <div className="text-center">
          <h2 className="text-2xl font-semibold text-gray-900 dark:text-white mb-4">
            {text.title}
          </h2>
          {/* No customer-page marker survives here, so the 44px phone height is
              set directly (max-sm) instead of through the global rules. */}
          <button
            type="button"
            onClick={() => reset()}
            className="max-sm:min-h-11 px-4 py-2 bg-blue-600 text-white rounded-xl text-sm font-medium hover:bg-blue-700 transition-colors"
          >
            {text.retry}
          </button>
        </div>
      </body>
    </html>
  );
}
