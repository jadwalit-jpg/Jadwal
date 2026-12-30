import type { Metadata } from 'next';
import { getServerT } from '@/lib/i18n.server';
import { readLangServer } from '@/lib/lang-cookie.server';

/**
 * `/maintenance` — holding page for the `LAUNCH_DISABLED` kill-switch.
 *
 * When `LAUNCH_DISABLED=true` is set on the web task, middleware.ts redirects
 * every public route here (staff `/admin`, `/vendor` and auth routes stay
 * reachable so support + engineering can still log in). This is the page the
 * public sees while the site is intentionally down for maintenance.
 *
 * It is `noindex` so search engines never index the holding page — the real
 * homepage lives at `/`. Before launch this exact markup served at `/` as the
 * "Coming Soon" page; on launch the real home was swapped onto `/` and this
 * was preserved here so the kill-switch still has somewhere to point.
 *
 * Server-rendered; no client interactivity, no fetch, no navbar/footer. The
 * phrase follows the visitor's saved language (this page has no /ar address):
 * Arabic shows "قريباً" as one word, because Arabic letters join and cannot
 * be split into bouncing letters.
 *
 * Animation strategy: each letter uses Tailwind's built-in `animate-bounce`
 * utility (definitely emits `@keyframes bounce` because it's also used in
 * the hero CTA), with a per-letter `[animation-delay:NNNms]` arbitrary
 * value to stagger the bounces and produce a wave across the wordmark.
 * No custom @keyframes or globals.css additions — everything ships through
 * Tailwind's normal JIT pipeline so there's no risk of a missing keyframe
 * silently no-op'ing the animation.
 */

export const metadata: Metadata = {
  title: 'AL Jadwal — Coming Soon',
  description:
    'AL Jadwal is launching soon — the GCC marketplace for booking activities and experiences. Stay tuned.',
  // Holding page — never index it; the real homepage is at `/`.
  robots: { index: false, follow: false },
  openGraph: {
    title: 'AL Jadwal — Coming Soon',
    description:
      'AL Jadwal is launching soon — the GCC marketplace for booking activities and experiences.',
    type: 'website',
    siteName: 'AL Jadwal',
    url: '/maintenance',
    locale: 'en_US',
    alternateLocale: ['ar_QA'],
    images: [
      {
        url: '/android-chrome-512x512.png',
        width: 512,
        height: 512,
        alt: 'AL Jadwal',
      },
    ],
  },
  twitter: {
    card: 'summary_large_image',
    title: 'AL Jadwal — Coming Soon',
    description:
      'AL Jadwal is launching soon — the GCC marketplace for booking activities and experiences.',
    images: ['/android-chrome-512x512.png'],
  },
};

export default async function MaintenancePage() {
  const lang = await readLangServer();
  const comingSoon = getServerT(lang)('common.comingSoon', { defaultValue: 'Coming Soon' });
  return (
    <main className="fixed inset-0 flex items-center justify-center bg-black overflow-hidden">
      {/* Subtle radial vignette for depth. */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_center,rgba(40,40,40,0.4)_0%,#000_70%)]"
      />

      <div className="relative flex flex-col items-center justify-center px-6 select-none">
        {/* aria-label exposes the phrase "Coming Soon" to assistive tech;
            individual letter spans are aria-hidden so screen readers
            don't announce them one at a time. Each letter ships with a
            distinct literal Tailwind class string so the JIT emits both
            animate-bounce and the per-letter [animation-delay:Nms] rules. */}
        {lang === 'ar' ? (
          // No letter-spacing either: it pulls joined Arabic letters apart.
          <h1 className="text-4xl sm:text-6xl md:text-7xl font-bold text-white text-center leading-[1.1]">
            {comingSoon}
          </h1>
        ) : (
          <h1
            aria-label={comingSoon}
            className="text-4xl sm:text-6xl md:text-7xl font-bold tracking-[0.12em] text-white text-center leading-[1.1]"
          >
            {/* Each word is one unbreakable group: on a 320px phone the phrase
                wraps between the words, never in the middle of one. */}
            <span className="whitespace-nowrap">
              <span aria-hidden="true" className="inline-block animate-bounce [animation-delay:0ms]">C</span>
              <span aria-hidden="true" className="inline-block animate-bounce [animation-delay:80ms]">O</span>
              <span aria-hidden="true" className="inline-block animate-bounce [animation-delay:160ms]">M</span>
              <span aria-hidden="true" className="inline-block animate-bounce [animation-delay:240ms]">I</span>
              <span aria-hidden="true" className="inline-block animate-bounce [animation-delay:320ms]">N</span>
              <span aria-hidden="true" className="inline-block animate-bounce [animation-delay:400ms]">G</span>
            </span>
            <span aria-hidden="true" className="inline-block w-[0.4em]">&nbsp;</span>
            <span className="whitespace-nowrap">
              <span aria-hidden="true" className="inline-block animate-bounce [animation-delay:480ms]">S</span>
              <span aria-hidden="true" className="inline-block animate-bounce [animation-delay:560ms]">O</span>
              <span aria-hidden="true" className="inline-block animate-bounce [animation-delay:640ms]">O</span>
              <span aria-hidden="true" className="inline-block animate-bounce [animation-delay:720ms]">N</span>
            </span>
          </h1>
        )}
        <div className="flex items-center gap-1.5 mt-6" aria-hidden="true">
          {Array.from({ length: 5 }).map((_, i) => (
            <span key={i} className="block h-1 w-1 rounded-full bg-white/55" />
          ))}
        </div>
      </div>
    </main>
  );
}
