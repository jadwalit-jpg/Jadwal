'use client';

import { useTranslation } from 'react-i18next';

/** Per-section error boundary for /account/* — see admin/error.tsx for rationale. */
export default function AccountError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  const { t } = useTranslation();
  return (
    <div className="flex min-h-[60vh] flex-col items-center justify-center px-4 text-center">
      <h2 className="mb-2 text-xl font-semibold text-gray-900 dark:text-white">
        {t('error.accountTitle', { defaultValue: 'Account section error' })}
      </h2>
      <p className="mb-4 max-w-md text-sm text-gray-500 dark:text-slate-400">
        {t('error.accountMessage', {
          defaultValue:
            'We hit an unexpected error loading this account page. Try again, or refresh the browser if the problem persists.',
        })}
      </p>
      <button
        type="button"
        onClick={reset}
        className="rounded-xl bg-blue-600 px-4 py-2 max-sm:min-h-11 max-sm:px-5 text-sm font-medium text-white transition-colors hover:bg-blue-700"
      >
        {t('error.tryAgain', { defaultValue: 'Try again' })}
      </button>
    </div>
  );
}
