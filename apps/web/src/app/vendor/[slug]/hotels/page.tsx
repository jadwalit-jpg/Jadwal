import HotelVendorShell from '@/components/hotels/hotel-vendor-shell';

// Not a client page on purpose: this page and the editor page hand the same
// client component to the browser, so they share one chunk (see the shell).
export default function VendorHotelsPage() {
  return <HotelVendorShell />;
}
