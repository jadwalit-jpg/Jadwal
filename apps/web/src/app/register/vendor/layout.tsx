import VendorTranslationsGate from '@/components/vendor-translations-gate';

/**
 * The vendor sign-up page is open to everyone, but its text is `vendor.*` keys.
 * Those live in a separate bundle that only the vendor and admin layouts load,
 * so a visitor who opened this page directly saw the raw key names
 * ("vendor.portalTitle", "vendor.submitRegistration") in both languages. The
 * gate loads the bundle for the page's language before the form renders.
 */
export default function VendorSignupLayout({ children }: { children: React.ReactNode }) {
  return <VendorTranslationsGate>{children}</VendorTranslationsGate>;
}
