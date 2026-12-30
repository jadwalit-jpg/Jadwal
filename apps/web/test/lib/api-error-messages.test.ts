import axios, { AxiosError, type AxiosResponse } from 'axios';
import i18n from '@/lib/i18n';
import { getApiError } from '@/lib/api-error';
import { KNOWN_API_MESSAGE_KEYS, knownApiMessage } from '@/lib/api-error-messages';

type Bundle = Record<string, unknown>;
const en = jest.requireActual('@/locales/en.json') as Bundle;
const ar = jest.requireActual('@/locales/ar.json') as Bundle;
const lookup = (bundle: Bundle, key: string): unknown =>
  key.split('.').reduce<unknown>(
    (node, part) => (node && typeof node === 'object' ? (node as Bundle)[part] : undefined),
    bundle,
  );

/** An axios error shaped like the API's `{ statusCode, message, errorCode? }` body. */
function apiError(status: number, data: Record<string, unknown>): AxiosError {
  const response = { status, data, statusText: '', headers: {}, config: {} } as unknown as AxiosResponse;
  return new AxiosError('Request failed', String(status), undefined, undefined, response);
}

describe('knownApiMessage', () => {
  it('finds the key for an exact sentence', () => {
    expect(knownApiMessage('Invalid credentials')).toEqual({ key: 'errors.AUTH.INVALID_CREDENTIALS' });
    expect(knownApiMessage('  Cannot book a past date ')).toEqual({ key: 'errors.BOOKING.PAST_DATE' });
  });

  it('pulls the number out of sentences that carry one', () => {
    expect(knownApiMessage('A stay cannot exceed 30 nights')).toEqual({
      key: 'errors.BOOKING.MAX_NIGHTS',
      params: { count: '30' },
    });
    expect(knownApiMessage('Minimum order amount for this voucher is 250')).toEqual({
      key: 'errors.COUPON.MIN_ORDER',
      params: { amount: '250' },
    });
    expect(knownApiMessage('Cannot book more than 6 month(s) in advance')).toEqual({
      key: 'errors.BOOKING.TOO_FAR_AHEAD',
    });
  });

  it('leaves markers and unknown sentences alone', () => {
    expect(knownApiMessage('EMAIL_NOT_VERIFIED')).toBeNull();
    expect(knownApiMessage('TERMS_NOT_ACCEPTED')).toBeNull();
    expect(knownApiMessage('Something nobody listed')).toBeNull();
    expect(knownApiMessage('toString')).toBeNull();
    expect(knownApiMessage('constructor')).toBeNull();
  });

  it('every key it can return exists in both locale files', () => {
    expect(KNOWN_API_MESSAGE_KEYS.length).toBeGreaterThan(40);
    for (const key of KNOWN_API_MESSAGE_KEYS) {
      expect(typeof lookup(en, key)).toBe('string');
      expect(typeof lookup(ar, key)).toBe('string');
      expect(String(lookup(ar, key))).toMatch(/[\u0600-\u06FF]/);
    }
  });
});

describe('getApiError and the page language', () => {
  afterEach(async () => {
    await i18n.changeLanguage('en');
  });

  it('English pages show the API sentence word for word', async () => {
    await i18n.changeLanguage('en');
    expect(getApiError(apiError(401, { message: 'Invalid credentials' }))).toBe('Invalid credentials');
    expect(getApiError(apiError(400, { message: 'A stay cannot exceed 30 nights' }))).toBe(
      'A stay cannot exceed 30 nights',
    );
  });

  it('Arabic pages show the Arabic for a known sentence', async () => {
    await i18n.changeLanguage('ar');
    expect(getApiError(apiError(401, { message: 'Invalid credentials' }))).toBe(
      lookup(ar, 'errors.AUTH.INVALID_CREDENTIALS'),
    );
    expect(getApiError(apiError(400, { message: 'A stay cannot exceed 30 nights' }))).toBe(
      'لا يمكن أن تتجاوز الإقامة 30 ليلة',
    );
    // class-validator sends an array: the first sentence is the one shown.
    expect(getApiError(apiError(400, { message: ['Cannot book a past date', 'other'] }))).toBe(
      lookup(ar, 'errors.BOOKING.PAST_DATE'),
    );
  });

  it('Arabic pages still pass markers and unknown sentences through', async () => {
    await i18n.changeLanguage('ar');
    expect(getApiError(apiError(403, { message: 'EMAIL_NOT_VERIFIED' }), '')).toBe('EMAIL_NOT_VERIFIED');
    expect(getApiError(apiError(400, { message: 'Something nobody listed' }))).toBe('Something nobody listed');
  });

  it('an errorCode from the API still wins over the sentence', async () => {
    await i18n.changeLanguage('ar');
    expect(
      getApiError(apiError(409, { message: 'This slot is busy right now.', errorCode: 'BOOKING.SLOT_BUSY' })),
    ).toBe(lookup(ar, 'errors.BOOKING.SLOT_BUSY'));
  });

  it('the rate-limit sentence is translated through its code', async () => {
    const body = {
      message: 'Too many requests. Please wait 30 seconds before trying again.',
      errorCode: 'COMMON.RATE_LIMITED',
      params: { seconds: 30 },
    };
    await i18n.changeLanguage('en');
    expect(getApiError(apiError(429, body))).toBe('Too many requests. Please wait 30 seconds before trying again.');
    await i18n.changeLanguage('ar');
    expect(getApiError(apiError(429, body))).toBe('طلبات كثيرة جداً. يرجى الانتظار 30 ثانية قبل المحاولة مرة أخرى.');
  });

  it('keeps the fallback for errors that are not API responses', () => {
    expect(getApiError(new Error('boom'), 'fallback text')).toBe('fallback text');
    expect(axios.isAxiosError(apiError(500, {}))).toBe(true);
    expect(getApiError(apiError(500, {}), 'fallback text')).toBe('fallback text');
  });
});
