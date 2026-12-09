/**
 * Admin → Reviews. Customer comments are shown here as plain text: a phone
 * number inside one must never become a tap-to-call link, which iPhone Safari
 * otherwise adds on its own.
 */
import type { Metadata } from 'next';

export const metadata: Metadata = {
  formatDetection: { telephone: false },
};

export default function AdminReviewsLayout({ children }: { children: React.ReactNode }) {
  return children;
}
