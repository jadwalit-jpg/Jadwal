'use client';

import { useTranslation } from 'react-i18next';

/** Per-section error boundary for /bookings/* — see admin/error.tsx for rationale. */
export default function BookingsError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  // In the page's language, with English fallbacks in case the failure is i18n-adjacent.
  const { t } = useTranslation();
  return (
    <div className="flex min-h-[60vh] flex-col items-center justify-center px-4 text-center">
      <h2 className="mb-2 text-xl font-semibold text-gray-900 dark:text-white">
        {t('error.bookingsTitle', { defaultValue: 'Bookings section error' })}
      </h2>
      <p className="mb-4 max-w-md text-sm text-gray-500 dark:text-slate-400">
        {t(
          'booking.sectionErrorMessage',
          'We hit an unexpected error loading this booking page. Try again, or refresh the browser if the problem persists.',
        )}
      </p>
      <button
        type="button"
        onClick={reset}
        className="rounded-xl bg-blue-600 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-blue-700 max-sm:inline-flex max-sm:min-h-11 max-sm:items-center max-sm:justify-center"
      >
        {t('error.tryAgain', 'Try again')}
      </button>
    </div>
  );
}
