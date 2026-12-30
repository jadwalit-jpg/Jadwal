/**
 * Conditional shell that wraps customer-facing routes with GeoProvider +
 * LazyPrompts, and renders nothing extra for staff (admin / vendor) or
 * auth routes.
 *
 * Why: GeoProvider runs an /api/geo/detect call + an effect to detect the
 * user's country on mount. PushPrompt fetches user state via useGeo. Not
 * needed on admin / vendor / auth pages — those users don't see "enable
 * push" prompts, and admin / vendor flows aren't country-scoped.
 * Skipping the provider on those routes saves ~50-150ms TBT per route.
 *
 * Verified safe: grepped useGeo usage across the entire app and confirmed
 * only customer-facing files (home, explore, activity/[slug]/book, profile)
 * call it. Admin and vendor files have ZERO useGeo references.
 */
'use client';

import { usePathname } from 'next/navigation';
import { GeoProvider } from '@/context/geo-context';
import { LazyPrompts } from '@/components/lazy-prompts';
import { WhatsAppFloat } from '@/components/whatsapp-float';

// Route prefixes that do NOT need GeoProvider:
//   - /admin/*  → staff, no country-scoped data
//   - /vendor/* → staff, no country-scoped data
//   - auth-flow routes → user not logged in, prompts wouldn't fire anyway
const NO_GEO_PREFIXES = [
  '/admin',
  '/vendor',
  '/login',
  '/register',
  '/forgot-password',
  '/reset-password',
  '/verify-email',
] as const;

function needsGeoContext(pathname: string | null): boolean {
  if (!pathname) return true; // safe default — wrap with Geo
  return !NO_GEO_PREFIXES.some((p) => pathname === p || pathname.startsWith(`${p}/`));
}

// Staff screens. Everything else, the sign-in pages included, is a page a
// customer sees.
const STAFF_PREFIXES = ['/admin', '/vendor'] as const;

function isStaffRoute(pathname: string | null): boolean {
  if (!pathname) return false;
  return STAFF_PREFIXES.some((p) => pathname === p || pathname.startsWith(`${p}/`));
}

/**
 * Marks the document as a customer page. The phone rules in globals.css
 * (readable text, 16px form fields, 44px tap areas) are scoped with
 * `body:has([data-customer-ui])`, so they reach every customer page, including
 * dialogs and toasts rendered outside the page tree, and never a staff screen.
 * Rendered on the server too, so the rules apply from the first paint.
 */
function CustomerUiMarker() {
  return <span hidden data-customer-ui="" />;
}

export function CustomerShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  if (!needsGeoContext(pathname)) {
    // Staff / auth route: no Geo, no prompts. Pass children through.
    return (
      <>
        {isStaffRoute(pathname) ? null : <CustomerUiMarker />}
        {children}
      </>
    );
  }
  return (
    <GeoProvider>
      <CustomerUiMarker />
      {children}
      <LazyPrompts />
      <WhatsAppFloat />
    </GeoProvider>
  );
}
