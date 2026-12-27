'use client';

/**
 * Loads the Google tag (gtag.js) and fires a page_view on every client-side
 * navigation. Rendered once in the root layout, right beside <MetaPixel>.
 *
 * ONE script, TWO destinations: Google Ads (AW-…) and Google Analytics 4
 * (G-…). gtag.js is designed for this — load once, then `config` per ID.
 * Loading it twice would double-count every page_view.
 *
 * Consent = OPT-IN (changed 2026-08-26, mirrors MetaPixel): gtag loads ONLY
 * for visitors who actively clicked "Accept". Undecided counts as no.
 * Declining after load still calls gtag('consent','update', ...denied) so
 * Google stops using the data.
 *
 * Previously opt-out. Qatar's PDPPL has no legitimate-interest basis and no
 * provision for implied consent, and Google Ads remarketing is direct
 * marketing — see meta-pixel.tsx for the full reasoning.
 *
 * CSP: the app's script-src uses 'strict-dynamic', so a <script> element
 * inserted by our (nonce-trusted) bundle is itself trusted — gtag.js and every
 * script it loads run without any script-src allowlist entry or nonce. Only
 * Google's beacon endpoints need img-src / connect-src entries (see
 * middleware.ts).
 *
 * Not active on /admin or /vendor routes — we don't track our own staff.
 */

import { useEffect, useRef } from 'react';
import { usePathname, useSearchParams } from 'next/navigation';
import { useCookieConsent } from '@/context/cookie-consent';
import { onIdle, type IdleDisposer } from '@/lib/defer-idle';
import { GA4_MEASUREMENT_ID, GOOGLE_ADS_ID } from '@/lib/gtag';
import { addressHasReviewToken } from '@/lib/review-link';

function loadGtag(ids: string[]): IdleDisposer {
  if (window.gtag || ids.length === 0) return () => false;
  window.dataLayer = window.dataLayer || [];
  // gtag.js reads the raw `arguments` object positionally — keep the vendor
  // bootstrap verbatim (a rest-array would not be read the same way).
  /* eslint-disable prefer-rest-params -- gtag's bootstrap depends on `arguments` */
  function gtag() {
    window.dataLayer!.push(arguments);
  }
  /* eslint-enable prefer-rest-params */
  window.gtag = gtag as (...args: unknown[]) => void;

  // The ?id= on the loader URL only bootstraps the first destination; the
  // `config` calls below are what actually register each one.
  // Only the gtag.js download waits for idle. The `js` / `config` calls below
  // push onto window.dataLayer, which gtag.js replays in order once it loads.
  const dispose = onIdle(() => {
    const script = document.createElement('script');
    script.async = true;
    script.src = `https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(ids[0])}`;
    document.head.appendChild(script);
  });

  window.gtag('js', new Date());
  // send_page_view:false — `config` fires an automatic page_view per
  // destination, and the navigation effect below fires one too, so the default
  // double-counts EVERY first page load. Harmless for Ads (page_view is not the
  // conversion metric) but it would inflate GA4 sessions/pageviews, which is
  // the SEO team's core number. Suppressing it here makes that effect the one
  // and only source of page_view.
  for (const id of ids) window.gtag('config', id, { send_page_view: false });
  return dispose;
}

/** Ads + GA4, minus any that were blanked out via env to disable them. */
function activeIds(): string[] {
  return [GOOGLE_ADS_ID, GA4_MEASUREMENT_ID].filter(Boolean);
}

/** Skip our own dashboards — the tag is for customer-facing pages only. */
function isTrackablePath(pathname: string | null): boolean {
  return !!pathname && !/^\/(admin|vendor)(\/|$)/.test(pathname);
}

export default function GoogleTag() {
  const { consent, hydrated } = useCookieConsent();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const loaded = useRef(false);
  // Cancels the pending gtag.js download if the visitor declines first.
  const dispose = useRef<IdleDisposer | null>(null);

  // OPT-IN: nothing fires until the visitor has actively accepted. Undecided
  // counts as "no". See meta-pixel.tsx for the full reasoning — in short,
  // Qatar's PDPPL has no legitimate-interest basis and no provision for
  // implied consent, and Google Ads remarketing is direct marketing.
  const allowed = hydrated && consent === 'accepted';

  // Load gtag once, on the first trackable customer page.
  useEffect(() => {
    if (!allowed || !isTrackablePath(pathname)) return;
    if (!loaded.current) {
      const ids = activeIds();
      if (ids.length === 0) return;
      dispose.current = loadGtag(ids);
      loaded.current = true;
    }
  }, [allowed, pathname]);

  // Single source of page_view: `config` has send_page_view disabled, so this
  // fires the FIRST one as well as every client-side navigation after it.
  useEffect(() => {
    if (!allowed || !isTrackablePath(pathname) || !loaded.current) return;
    // A review link's signed token must not go out in a page view. The review
    // page removes it from the address at once, which changes searchParams and
    // runs this again, so the page is still counted, once, without the token.
    // Checked on the address AND on the router's copy of it: the page cleans
    // the address first and the router follows a moment later, and a page
    // view between the two would be counted again when the router catches up.
    if (addressHasReviewToken(pathname, window.location.search) || addressHasReviewToken(pathname, searchParams?.toString())) return;
    window.gtag?.('event', 'page_view');
  }, [allowed, pathname, searchParams]);

  // If the visitor declines AFTER gtag already loaded, tell Google to stop
  // using ad data. gtag can't be unloaded, but a consent update halts it.
  // Cancel a not-yet-started download first (see MetaPixel for the reasoning);
  // only fall back to the consent update when the script is already in flight.
  useEffect(() => {
    if (consent !== 'declined') return;
    const prevented = dispose.current?.() ?? false;
    dispose.current = null;
    if (prevented) {
      loaded.current = false;
      return;
    }
    if (loaded.current) {
      window.gtag?.('consent', 'update', {
        ad_storage: 'denied',
        ad_user_data: 'denied',
        ad_personalization: 'denied',
        // GA4 stores its own analytics cookies under a separate signal — the ad
        // signals above do NOT cover it, so a decline must deny this too or
        // Analytics keeps collecting after the visitor opted out.
        analytics_storage: 'denied',
      });
    }
  }, [consent]);

  return null;
}
