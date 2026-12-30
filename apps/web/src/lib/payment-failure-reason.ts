/**
 * Arabic for the reason shown on the "Payment Failed" page.
 *
 * After a failed payment the API sends the customer to
 * /payment/callback?status=failed&error=<English sentence>. The sentences come
 * from apps/api/src/payment/payment.controller.ts and from the gateway code
 * table in payment.service.ts (mapErrorMessage). The page printed the sentence
 * as it is, so an Arabic page showed an English reason under the Arabic title.
 * This table gives each known sentence a locale key.
 *
 * Display only: it turns text into text and decides nothing about a payment.
 * It is used on Arabic pages; English pages keep printing the API's sentence.
 */

/** Exact API sentence -> locale key. */
const REASONS: Record<string, string> = {
  // payment.controller.ts
  'Payment could not be verified': 'payment.reasons.notVerified',
  'Payment failed': 'payment.failedDesc',
  // payment.service.ts
  'Payment was previously declined': 'payment.reasons.previouslyDeclined',
  'Payment was previously processed': 'errors.PAYMENT.ALREADY_PROCESSED',
  'This booking was cancelled before payment completed. Your payment will be refunded.':
    'payment.reasons.cancelledRefund',
  // Gateway codes (mapErrorMessage)
  'Payment could not be processed. Please try again.': 'payment.failedDesc',
  'Transaction timed out. Please try again.': 'payment.reasons.timedOut',
  'Unable to process your request at the moment. Please try again later.': 'payment.reasons.tryLater',
  'The account is inactive. Please contact your bank.': 'payment.reasons.accountInactive',
  'The account is closed. Please use a different card.': 'payment.reasons.accountClosed',
  'Invalid amount. Please try again.': 'payment.reasons.invalidAmount',
  'Your card is inactive. Please contact your bank.': 'payment.reasons.cardInactive',
  'Verification failed. Please check your details and try again.': 'payment.reasons.verificationFailed',
  'Details do not match. Please check and try again.': 'payment.reasons.detailsMismatch',
  'Your card has expired. Please use a different card.': 'payment.reasons.cardExpired',
  'Maximum PIN attempts exceeded. Please try again later.': 'payment.reasons.pinAttempts',
  'Insufficient balance. Please use a different payment method.': 'payment.reasons.insufficientBalance',
  'The details entered are incorrect. Please try again.': 'payment.reasons.detailsIncorrect',
  'Transaction limit exceeded. Please contact your bank.': 'payment.reasons.limitExceeded',
  'Invalid account details. Please check and try again.': 'payment.reasons.invalidAccount',
  'Invalid verification code length. Please try again.': 'payment.reasons.codeLength',
  'Your account is blocked. Please contact your bank.': 'payment.reasons.accountBlocked',
  'Your account is dormant. Please contact your bank.': 'payment.reasons.accountDormant',
  'Verification code has expired. Please try again.': 'payment.reasons.codeExpired',
  'Invalid OTP entered. Please try again.': 'payment.reasons.invalidOtp',
  'Please activate your e-commerce service with your bank.': 'payment.reasons.activateEcommerce',
  'Insufficient funds. Please try a different card.': 'payment.reasons.insufficientFunds',
  'Daily transaction limit reached. Please try again tomorrow.': 'payment.reasons.dailyLimit',
  'Please activate your local payment service with your bank.': 'payment.reasons.activateLocalPayments',
  'Transaction was declined for security reasons.': 'payment.reasons.security',
};

/** The locale key for one of the API's failure sentences, or null for any other text. */
export function paymentFailureKey(message: string): string | null {
  const text = message.trim();
  return Object.prototype.hasOwnProperty.call(REASONS, text) ? REASONS[text] : null;
}

/** Every key the table can return (for a locale-file check). */
export const PAYMENT_FAILURE_KEYS: string[] = Array.from(new Set(Object.values(REASONS)));
