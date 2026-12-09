/**
 * The signed token of a review link lets its holder rate one booking without
 * signing in. These pin the two helpers that keep it out of the address when
 * the link is followed inside the app, and out of page views.
 */
import { REVIEW_TOKEN_PARAM, addressHasReviewToken, inAppReviewLink, reviewTokenKey } from '@/lib/review-link';

// Built from parts: the secret scanners read any key-like text written out in full as a real key.
const TOKEN = ['v1', 'abcDEF_-123', 'k9x2', 'sigSIG_-456'].join('.');

beforeEach(() => {
  window.sessionStorage.clear();
  jest.restoreAllMocks();
});

describe('addressHasReviewToken', () => {
  test.each([
    ['English review link', '/review/JDWL-ABC123', `?t=${TOKEN}`],
    ['Arabic review link', '/ar/review/JDWL-ABC123', `?t=${TOKEN}`],
    ['token among other parameters', '/review/JDWL-ABC123', `?utm_source=email&t=${TOKEN}`],
    ['trailing slash', '/review/JDWL-ABC123/', `?t=${TOKEN}`],
  ])('true for %s', (_label, pathname, search) => {
    expect(addressHasReviewToken(pathname, search)).toBe(true);
  });

  test.each([
    ['review page without a token', '/review/JDWL-ABC123', ''],
    ['review page with an empty token', '/review/JDWL-ABC123', '?t='],
    ['review page with other parameters only', '/review/JDWL-ABC123', '?utm_source=email'],
    ['another page with a "t" parameter', '/explore', '?t=boats'],
    ['a deeper path', '/review/JDWL-ABC123/extra', `?t=${TOKEN}`],
    ['a path that only starts like it', '/reviews/JDWL-ABC123', `?t=${TOKEN}`],
    ['no pathname', null, `?t=${TOKEN}`],
  ])('false for %s', (_label, pathname, search) => {
    expect(addressHasReviewToken(pathname, search)).toBe(false);
  });
});

describe('inAppReviewLink', () => {
  test('keeps the token for the tab and returns the address without it', () => {
    expect(inAppReviewLink(`/review/JDWL-ABC123?${REVIEW_TOKEN_PARAM}=${TOKEN}`)).toBe('/review/JDWL-ABC123');
    expect(window.sessionStorage.getItem(reviewTokenKey('JDWL-ABC123'))).toBe(TOKEN);
  });

  test('works for the Arabic address and keeps other parameters', () => {
    expect(inAppReviewLink(`/ar/review/JDWL-ABC123?t=${TOKEN}&from=bell`)).toBe('/ar/review/JDWL-ABC123?from=bell');
    expect(window.sessionStorage.getItem(reviewTokenKey('JDWL-ABC123'))).toBe(TOKEN);
  });

  test.each([
    ['a review link without a token', '/review/JDWL-ABC123'],
    ['a booking link', '/bookings/7f1c'],
    ['another page with a "t" parameter', '/explore?t=boats'],
    ['an admin link', '/admin/payouts'],
  ])('leaves %s unchanged and stores nothing', (_label, link) => {
    expect(inAppReviewLink(link)).toBe(link);
    expect(window.sessionStorage.length).toBe(0);
  });

  test('a browser that blocks storage gets the link unchanged (the page removes the token itself)', () => {
    jest.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    const link = `/review/JDWL-ABC123?t=${TOKEN}`;
    expect(inAppReviewLink(link)).toBe(link);
  });
});
