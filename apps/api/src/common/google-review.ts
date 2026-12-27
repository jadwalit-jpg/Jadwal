/**
 * AL Jadwal's Google Business Profile "write a review" link — the one place it
 * is defined. Used by the review-reminder email and sent to the /review/<ref>
 * page with the booking it shows (GET /customer/review-prompts/by-ref/:ref).
 *
 * Google's rules: ask EVERY customer, never only the happy ones. Nothing that
 * shows this link may depend on the star rating.
 */
export const GOOGLE_REVIEW_URL = 'https://search.google.com/local/writereview?placeid=ChIJy7RDC27bRT4R2fRwrnbtxYo';
