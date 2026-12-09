/**
 * The signed token in a review-ask link (`/review/<ref>?t=<token>`) lets its
 * holder rate that one booking without signing in. It must not stay in the
 * address bar, the browser history or a page-view report, so the web app
 * keeps it in the tab's storage; the review page reads it from there.
 */

/** The query parameter that carries the signed token in a review link. */
export const REVIEW_TOKEN_PARAM = 't';

/** Where the token of the booking `ref` is kept for this tab. */
export const reviewTokenKey = (ref: string): string => `review-link:${ref}`;

/** The review page, in either language. */
const REVIEW_PATH = /^\/(?:ar\/)?review\/([^/]+)\/?$/;

/** True while the address is a review link that still carries its token. */
export function addressHasReviewToken(pathname: string | null | undefined, search: string | null | undefined): boolean {
  if (!pathname || !REVIEW_PATH.test(pathname)) return false;
  return !!new URLSearchParams(search ?? '').get(REVIEW_TOKEN_PARAM);
}

/**
 * For a link followed inside the app (the notification bell and the
 * notifications page). A review link's token is put in the tab's storage and
 * the address without it is returned, so the token never reaches the address
 * bar or a page view. Any other link comes back unchanged, and so does a
 * review link when the browser blocks storage (the review page then removes
 * the token itself as soon as it opens).
 */
export function inAppReviewLink(link: string): string {
  if (typeof window === 'undefined') return link;
  let url: URL;
  try {
    url = new URL(link, window.location.origin);
  } catch {
    return link;
  }
  const ref = REVIEW_PATH.exec(url.pathname)?.[1];
  const token = url.searchParams.get(REVIEW_TOKEN_PARAM);
  if (!ref || !token || url.origin !== window.location.origin) return link;
  try {
    window.sessionStorage.setItem(reviewTokenKey(decodeURIComponent(ref)), token);
  } catch {
    return link; // storage blocked, or a reference that cannot be decoded
  }
  url.searchParams.delete(REVIEW_TOKEN_PARAM);
  return `${url.pathname}${url.search}${url.hash}`;
}
