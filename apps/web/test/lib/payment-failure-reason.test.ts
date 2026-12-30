/**
 * The "Payment Failed" page on Arabic pages: every sentence the API can put in
 * ?error= has a locale key, and any other text gets none (the page then shows
 * its general Arabic text). Wording only; nothing here touches a payment.
 */
import fs from 'fs';
import path from 'path';
import { PAYMENT_FAILURE_KEYS, paymentFailureKey } from '@/lib/payment-failure-reason';

type Bundle = Record<string, unknown>;
const en = jest.requireActual('@/locales/en.json') as Bundle;
const ar = jest.requireActual('@/locales/ar.json') as Bundle;
const lookup = (bundle: Bundle, key: string): unknown =>
  key.split('.').reduce<unknown>(
    (node, part) => (node && typeof node === 'object' ? (node as Bundle)[part] : undefined),
    bundle,
  );

describe('paymentFailureKey', () => {
  it('finds the key for the sentences of the callback', () => {
    expect(paymentFailureKey('Payment could not be verified')).toBe('payment.reasons.notVerified');
    expect(paymentFailureKey('Payment failed')).toBe('payment.failedDesc');
    expect(paymentFailureKey('Payment was previously processed')).toBe('errors.PAYMENT.ALREADY_PROCESSED');
    expect(
      paymentFailureKey('This booking was cancelled before payment completed. Your payment will be refunded.'),
    ).toBe('payment.reasons.cancelledRefund');
  });

  it('finds the key for gateway reasons, spaces around the text ignored', () => {
    expect(paymentFailureKey('Insufficient funds. Please try a different card.')).toBe('payment.reasons.insufficientFunds');
    expect(paymentFailureKey('  Your card has expired. Please use a different card. ')).toBe('payment.reasons.cardExpired');
    expect(paymentFailureKey('Payment could not be processed. Please try again.')).toBe('payment.failedDesc');
  });

  it('returns null for text that is not one of the API sentences', () => {
    expect(paymentFailureKey('')).toBeNull();
    expect(paymentFailureKey('Something a visitor typed into the address')).toBeNull();
    expect(paymentFailureKey('payment failed')).toBeNull();
    // Names every object has must not be read as sentences.
    expect(paymentFailureKey('toString')).toBeNull();
    expect(paymentFailureKey('constructor')).toBeNull();
    expect(paymentFailureKey('__proto__')).toBeNull();
  });

  it('keys outside payment.reasons exist in both locale files, Arabic in Arabic', () => {
    const existing = PAYMENT_FAILURE_KEYS.filter((key) => !key.startsWith('payment.reasons.'));
    expect(existing).toEqual(expect.arrayContaining(['payment.failedDesc', 'errors.PAYMENT.ALREADY_PROCESSED']));
    for (const key of existing) {
      expect(typeof lookup(en, key)).toBe('string');
      expect(String(lookup(ar, key))).toMatch(/[\u0600-\u06FF]/);
    }
  });

  // The payment.reasons keys are added to the locale files after this change.
  // From the moment the group exists, every key must be there in both files.
  it('payment.reasons: once the group is in the locale files it is complete', () => {
    const reasons = PAYMENT_FAILURE_KEYS.filter((key) => key.startsWith('payment.reasons.'));
    expect(reasons.length).toBeGreaterThan(20);
    for (const [bundle, arabic] of [[en, false], [ar, true]] as const) {
      if (lookup(bundle, 'payment.reasons') === undefined) continue;
      for (const key of reasons) {
        expect({ key, type: typeof lookup(bundle, key) }).toEqual({ key, type: 'string' });
        if (arabic) expect(String(lookup(bundle, key))).toMatch(/[\u0600-\u06FF]/);
      }
    }
  });

  // The sentences are written in the API. When that file is next to this app
  // (the normal checkout), a new gateway sentence without a key fails here.
  it('covers every sentence in the API code table', () => {
    const service = path.resolve(__dirname, '../../../api/src/payment/payment.service.ts');
    if (!fs.existsSync(service)) return;
    const source = fs.readFileSync(service, 'utf8');
    const start = source.indexOf('private mapErrorMessage(');
    expect(start).toBeGreaterThan(-1);
    const body = source.slice(start, source.indexOf('\n  }\n', start));
    const sentences = Array.from(body.matchAll(/'([A-Z][^'\n]*\.)'/g), (m) => m[1]);
    expect(sentences.length).toBeGreaterThan(20);
    for (const sentence of sentences) {
      expect({ sentence, key: paymentFailureKey(sentence) }).toEqual({ sentence, key: expect.any(String) });
    }
  });
});
