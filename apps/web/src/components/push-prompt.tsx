'use client';

import { useState, useEffect } from 'react';
import { Bell, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useAuth } from '@/context/auth-context';
import { getPushState, subscribeToPush } from '@/lib/push-notifications';
import { useToast } from '@/components/toast';
import { useMountTransition } from '@/lib/use-mount-transition';
import { cn } from '@/lib/utils';

const DISMISSED_KEY = 'jadwal_push_dismissed';

/** Must match the `duration-300` below, or the prompt is cut off mid-exit. */
const TRANSITION_MS = 300;

/**
 * Push notification opt-in prompt — shows a subtle banner for logged-in users
 * who haven't enabled push notifications yet.
 *
 * Rules:
 * - Only shows for authenticated users
 * - Only shows if browser supports push + VAPID key is configured
 * - Only shows if permission is 'default' (not yet asked)
 * - Dismissible for the session (sessionStorage)
 * - Never auto-requests permission — only on button click
 */
export function PushPrompt() {
  const { user } = useAuth();
  const { t } = useTranslation();
  const { toast } = useToast();
  const [show, setShow] = useState(false);
  // CSS transition instead of <AnimatePresence>. This component is dynamically
  // imported by CustomerShell on EVERY customer route, so importing
  // framer-motion here pulled 119 KB of it (39 KB transfer, ~90% unused per
  // Lighthouse) onto every page a customer visits — for one fade-and-slide.
  // #594 removed the library from the root layout; this was the remaining path.
  const { mounted, visible } = useMountTransition(show, TRANSITION_MS);
  const [subscribing, setSubscribing] = useState(false);

  useEffect(() => {
    if (!user) return;

    // Don't show if already dismissed this session
    if (sessionStorage.getItem(DISMISSED_KEY)) return;

    // Only show if permission hasn't been asked yet
    const state = getPushState();
    if (state === 'default') {
      // Delay showing the prompt so it doesn't appear immediately on page load
      const timer = setTimeout(() => setShow(true), 5000);
      return () => clearTimeout(timer);
    }
  }, [user]);

  const handleEnable = async () => {
    setSubscribing(true);
    const success = await subscribeToPush();
    setSubscribing(false);

    if (success) {
      toast(t('notifications.pushEnabled'), 'success');
      setShow(false);
    } else {
      toast(t('notifications.pushDenied'), 'error');
      sessionStorage.setItem(DISMISSED_KEY, '1');
      setShow(false);
    }
  };

  const handleDismiss = () => {
    sessionStorage.setItem(DISMISSED_KEY, '1');
    setShow(false);
  };

  if (!mounted) return null;

  return (
    <div
      className={cn(
        // Above the WhatsApp button and any page bottom bar on phones
        // (`.jadwal-stack-bottom`); the end-corner card from sm up.
        'jadwal-stack-bottom fixed inset-x-4 sm:inset-x-auto sm:inset-e-6 sm:max-w-sm z-50',
        'transition-[transform,opacity] duration-300 ease-out motion-reduce:transition-none',
        visible ? 'translate-y-0 opacity-100' : 'translate-y-12 opacity-0 pointer-events-none',
      )}
    >
      <div className="bg-white dark:bg-slate-900 border border-gray-200 dark:border-slate-700 rounded-2xl shadow-2xl dark:shadow-black/40 p-4 flex items-start gap-3">
        <div className="w-10 h-10 rounded-xl bg-sky-100 dark:bg-sky-500/10 flex items-center justify-center shrink-0">
          <Bell className="h-5 w-5 text-sky-600 dark:text-sky-400" />
        </div>
        <div className="flex-1 min-w-0">
          <p className="text-sm font-semibold text-gray-900 dark:text-white">
            {t('notifications.pushTitle')}
          </p>
          <p className="text-xs text-gray-500 dark:text-slate-400 mt-0.5">
            {t('notifications.pushDesc')}
          </p>
          <div className="flex items-center gap-2 mt-3">
            <button
              type="button"
              onClick={handleEnable}
              disabled={subscribing}
              className="min-h-11 px-4 py-1.5 bg-sky-600 hover:bg-sky-700 text-white text-xs font-semibold rounded-lg transition-colors disabled:opacity-50 cursor-pointer"
            >
              {subscribing ? t('common.loading') : t('notifications.enablePush')}
            </button>
            <button
              type="button"
              onClick={handleDismiss}
              className="min-h-11 px-3 py-1.5 text-xs text-gray-500 dark:text-slate-400 hover:text-gray-700 dark:hover:text-slate-200 transition-colors cursor-pointer"
            >
              {t('notifications.notNow')}
            </button>
          </div>
        </div>
        <button
          type="button"
          onClick={handleDismiss}
          aria-label={t('common.close')}
          className="grid h-11 w-11 shrink-0 -me-2 -mt-2 place-items-center rounded-lg text-gray-400 dark:text-slate-500 hover:text-gray-600 dark:hover:text-slate-300 cursor-pointer"
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}
