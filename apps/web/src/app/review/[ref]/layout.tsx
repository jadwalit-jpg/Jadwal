/**
 * /review/<ref> — the review-ask landing page. Personal (one booking of one
 * customer), so `noindex, nofollow` like /bookings. The link can carry a
 * signed token (?t=), so no request from this page carries the address in a
 * Referer header: only the site's origin is sent.
 *
 * `strict-origin`, not `no-referrer`: a referrer policy set by a page stays
 * with the tab for the pages opened after it (until a full reload), and under
 * `no-referrer` a form posted to another site, such as the payment page,
 * would go out with no origin at all. `strict-origin` sends other sites
 * exactly what the site-wide policy already sends them.
 */
import type { Metadata } from 'next';

export const metadata: Metadata = {
  title: 'Rate your experience — AL Jadwal',
  robots: { index: false, follow: false },
  referrer: 'strict-origin',
};

export default function ReviewLayout({ children }: { children: React.ReactNode }) {
  return children;
}
