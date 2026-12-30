/**
 * Arabic for the API's plain English error sentences.
 *
 * The API sends an `errorCode` for a few errors, and `getApiError` translates
 * those. Most of what a customer can run into (sign-in, booking, payment start,
 * vouchers, offers) still arrives as an English sentence with no code, so an
 * Arabic page showed English text. This table gives each of those sentences a
 * key under `errors.*` in the locale files.
 *
 * It is used on Arabic pages only: English pages keep showing the API's own
 * sentence, word for word, as before. A sentence that is not listed here is
 * also shown as it is; the lasting fix for those is an `errorCode` from the API.
 */

/** Exact sentence -> key under `errors.`. */
const EXACT: Record<string, string> = {
  // Sign-in and account
  'Invalid credentials': 'AUTH.INVALID_CREDENTIALS',
  'Email already registered': 'AUTH.EMAIL_TAKEN',
  'Session expired — please log in again': 'AUTH.SESSION_EXPIRED',
  'Session no longer valid': 'AUTH.SESSION_EXPIRED',
  'Your account has been deactivated': 'AUTH.ACCOUNT_DEACTIVATED',
  'Account not found': 'AUTH.ACCOUNT_NOT_FOUND',
  'Invalid or expired reset link': 'AUTH.RESET_LINK_INVALID',
  'Invalid or expired verification link. Please request a new one.': 'AUTH.VERIFY_LINK_INVALID',
  'An account with this email exists but is not verified. Please verify your email first.':
    'AUTH.EMAIL_UNVERIFIED_EXISTS',
  'Current password is incorrect': 'AUTH.CURRENT_PASSWORD_WRONG',
  'New password must differ from your current password': 'AUTH.PASSWORD_SAME',
  'Please use a different phone number': 'AUTH.PHONE_TAKEN',
  'Business ID already registered': 'AUTH.BUSINESS_ID_TAKEN',
  'Invalid or inactive country': 'AUTH.COUNTRY_INVALID',
  'Your vendor account is pending admin approval': 'AUTH.VENDOR_PENDING',
  'Your vendor account has been suspended': 'AUTH.VENDOR_SUSPENDED',

  // Listing and booking
  'Activity not found': 'ACTIVITY.NOT_FOUND',
  'Activity is not available for booking': 'ACTIVITY.UNAVAILABLE',
  'This vendor is not active': 'ACTIVITY.UNAVAILABLE',
  'Booking not found': 'BOOKING.NOT_FOUND',
  'Booking is already cancelled': 'BOOKING.ALREADY_CANCELLED',
  'Cannot book a past date': 'BOOKING.PAST_DATE',
  'Check-out date must be after check-in date': 'BOOKING.CHECKOUT_BEFORE_CHECKIN',
  'Invalid date': 'BOOKING.INVALID_DATE',
  'Invalid date format': 'BOOKING.INVALID_DATE',
  'Invalid check-in date': 'BOOKING.INVALID_DATE',
  'Invalid check-out date': 'BOOKING.INVALID_DATE',
  'This slot is busy right now. Please try again in a moment.': 'BOOKING.SLOT_BUSY',
  'This activity has no available capacity': 'BOOKING.CAPACITY_FULL',
  'This date/time is not available for booking': 'BOOKING.NOT_AVAILABLE',
  'This time slot has already started': 'BOOKING.SLOT_STARTED',
  'This time slot exceeds the activity closing time': 'BOOKING.SLOT_AFTER_CLOSE',
  'This time slot is before the activity opens': 'BOOKING.SLOT_BEFORE_OPEN',
  'One or more selected extras are not available for this activity': 'BOOKING.EXTRAS_UNAVAILABLE',
  'Cannot cancel a booking that has already started': 'BOOKING.CANCEL_STARTED',
  'Cannot cancel a completed booking': 'BOOKING.CANCEL_COMPLETED',
  'Booking state changed concurrently. Please refresh.': 'BOOKING.CHANGED_REFRESH',
  'Only customers can create bookings': 'BOOKING.CUSTOMERS_ONLY',

  // E-mail code on the booking page
  'Invalid code.': 'OTP.INVALID',
  'Too many attempts. Please request a new code.': 'OTP.TOO_MANY',
  'Verification code expired. Please request a new one.': 'OTP.EXPIRED',
  'No active verification code. Please request a new one.': 'OTP.NONE',

  // Coupons and vouchers
  'Invalid coupon code': 'COUPON.INVALID',
  'This coupon is not active': 'COUPON.INACTIVE',
  'This coupon is not yet valid': 'COUPON.NOT_YET_VALID',
  'This coupon has expired': 'COUPON.EXPIRED',
  'This coupon has reached its usage limit': 'COUPON.USAGE_LIMIT',
  'This coupon is not valid for this activity': 'COUPON.NOT_FOR_ACTIVITY',
  'Cannot use both a coupon code and a voucher': 'COUPON.NOT_WITH_VOUCHER',
  'This voucher has already been used': 'VOUCHER.USED',
  'This voucher has expired': 'VOUCHER.EXPIRED',
  'This voucher is no longer active': 'VOUCHER.INACTIVE',
  'This voucher is not valid for this activity': 'VOUCHER.NOT_FOR_ACTIVITY',
  'This voucher has reached its usage limit': 'VOUCHER.USAGE_LIMIT',
  'This voucher does not belong to you': 'VOUCHER.NOT_YOURS',

  // Starting a payment
  'Booking is not in a payable state': 'PAYMENT.NOT_PAYABLE',
  'Payment gateway is temporarily unavailable': 'PAYMENT.UNAVAILABLE',
  'Payment service is not available': 'PAYMENT.UNAVAILABLE',
  'Payment verification failed': 'PAYMENT.FAILED',
  'Payment not found': 'PAYMENT.NOT_FOUND',
  'Please verify your email before proceeding to payment.': 'PAYMENT.VERIFY_EMAIL_FIRST',
  'Reservation has expired. Please create a new booking.': 'PAYMENT.RESERVATION_EXPIRED',
  'The booking is busy right now; please try again.': 'PAYMENT.BUSY',

  // Offers, likes and reviews
  'Offer not found': 'OFFER.UNAVAILABLE',
  'This offer is not available': 'OFFER.UNAVAILABLE',
  'This offer has expired': 'OFFER.EXPIRED',
  'This offer is not yet active': 'OFFER.NOT_YET_ACTIVE',
  'This offer has reached its limit': 'OFFER.LIMIT_REACHED',
  'You have already claimed this offer': 'OFFER.ALREADY_CLAIMED',
  'Only customers can claim offers': 'OFFER.CUSTOMERS_ONLY',
  'Only customers can like activities': 'LIKE.CUSTOMERS_ONLY',
  'You have already reviewed this activity': 'REVIEW.ALREADY_REVIEWED',
  'You can only review activities you have booked': 'REVIEW.NOT_BOOKED',
  'Only customers can review': 'REVIEW.CUSTOMERS_ONLY',
  'Only customers can write reviews': 'REVIEW.CUSTOMERS_ONLY',
};

/** Sentences with a number in them: the number becomes a parameter. */
const PATTERNS: ReadonlyArray<{ re: RegExp; key: string; param?: string }> = [
  { re: /^A stay cannot exceed (\d{1,4}) nights$/, key: 'BOOKING.MAX_NIGHTS', param: 'count' },
  { re: /^Cannot book more than \d{1,3} month\(s\) in advance$/, key: 'BOOKING.TOO_FAR_AHEAD' },
  { re: /^Minimum order amount for this (?:coupon|voucher) is (\d{1,9}(?:\.\d{1,2})?)$/, key: 'COUPON.MIN_ORDER', param: 'amount' },
];

export interface KnownApiMessage {
  /** Full locale key, e.g. `errors.AUTH.INVALID_CREDENTIALS`. */
  key: string;
  params?: Record<string, string | number>;
}

/** The locale key for one of the API's English sentences, if it is a known one. */
export function knownApiMessage(message: string): KnownApiMessage | null {
  const text = message.trim();
  if (Object.prototype.hasOwnProperty.call(EXACT, text)) {
    return { key: `errors.${EXACT[text]}` };
  }
  for (const { re, key, param } of PATTERNS) {
    const match = re.exec(text);
    if (!match) continue;
    return param && match[1] !== undefined
      ? { key: `errors.${key}`, params: { [param]: match[1] } }
      : { key: `errors.${key}` };
  }
  return null;
}

/** Every key the table can return (for the locale-file test). */
export const KNOWN_API_MESSAGE_KEYS: string[] = Array.from(
  new Set([...Object.values(EXACT), ...PATTERNS.map((p) => p.key)].map((k) => `errors.${k}`)),
);
