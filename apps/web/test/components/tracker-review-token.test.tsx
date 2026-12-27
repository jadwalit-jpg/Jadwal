/**
 * A review link carries a signed token (`/review/<ref>?t=<token>`) that rates
 * one booking without sign-in. It must never go out in a page view: Google
 * and Meta read the address when the page view fires. The review page removes
 * the token from the address at once; until then both trackers hold back, and
 * the page is counted once, without the token.
 */
import { render, act } from '@testing-library/react';

const mockPathname = jest.fn(() => '/');
// The router's own copy of the query. It follows the address, unless a test
// holds it back to model the moment before the router has caught up.
const mockRouterSearch = jest.fn<string | null, []>(() => null);
jest.mock('next/navigation', () => ({
  usePathname: () => mockPathname(),
  // A new object per render, like the router gives after the address changes.
  useSearchParams: () => new URLSearchParams(mockRouterSearch() ?? window.location.search),
}));

jest.mock('@/context/cookie-consent', () => ({
  useCookieConsent: () => ({ consent: 'accepted', hydrated: true, accept: jest.fn(), decline: jest.fn() }),
}));
jest.mock('@/lib/fb-pixel', () => ({ FB_PIXEL_ID: '1554481776310825' }));
jest.mock('@/lib/gtag', () => ({ GA4_MEASUREMENT_ID: 'G-TEST', GOOGLE_ADS_ID: 'AW-TEST' }));

import MetaPixel from '@/components/meta-pixel';
import GoogleTag from '@/components/google-tag';

type W = Window & Record<string, unknown>;
const w = window as unknown as W;
// Built from parts: the secret scanners read any key-like text written out in full as a real key.
const TOKEN = ['v1', 'abcDEF_-123', 'k9x2', 'sigSIG_-456'].join('.');

function goTo(address: string): void {
  window.history.replaceState(null, '', address);
  mockPathname.mockReturnValue(window.location.pathname);
}

const googlePageViews = () =>
  ((w.dataLayer as IArguments[] | undefined) ?? []).map((a) => Array.from(a).join(':')).filter((c) => c === 'event:page_view').length;
const metaPageViews = () =>
  ((w.fbq as unknown as { queue?: unknown[][] } | undefined)?.queue ?? []).filter((c) => c[0] === 'track' && c[1] === 'PageView').length;

beforeEach(() => {
  jest.useFakeTimers();
  document.head.innerHTML = '';
  delete w.fbq;
  delete w._fbq;
  delete w.gtag;
  delete w.dataLayer;
  mockRouterSearch.mockReturnValue(null);
  goTo('/');
});

afterEach(() => {
  jest.useRealTimers();
  goTo('/');
});

describe.each([
  ['English', '/review/JDWL-ABC123'],
  ['Arabic', '/ar/review/JDWL-ABC123'],
])('a review link with its token in the address (%s)', (_label, path) => {
  test('Google: no page view while the token is there, one once it is gone', () => {
    goTo(`${path}?t=${TOKEN}`);
    let view!: ReturnType<typeof render>;
    act(() => {
      view = render(<GoogleTag />);
    });
    expect(googlePageViews()).toBe(0);
    // Nothing queued for Google mentions the token either.
    expect(JSON.stringify((w.dataLayer as IArguments[]).map((a) => Array.from(a)))).not.toContain(TOKEN);

    goTo(path);
    act(() => {
      view.rerender(<GoogleTag />);
    });
    expect(googlePageViews()).toBe(1);
  });

  test('Meta: no PageView while the token is there, one once it is gone', () => {
    goTo(`${path}?t=${TOKEN}`);
    let view!: ReturnType<typeof render>;
    act(() => {
      view = render(<MetaPixel />);
    });
    expect(metaPageViews()).toBe(0);

    goTo(path);
    act(() => {
      view.rerender(<MetaPixel />);
    });
    expect(metaPageViews()).toBe(1);
  });

  // A visitor who accepted cookies on an earlier visit: the trackers start
  // after the page has already cleaned the address, while the router still
  // holds the old query. One page view each, not one now and one more when
  // the router catches up.
  test('the address is clean but the router has not caught up: still counted once', () => {
    goTo(path);
    mockRouterSearch.mockReturnValue(`?t=${TOKEN}`);
    let google!: ReturnType<typeof render>;
    let meta!: ReturnType<typeof render>;
    act(() => {
      google = render(<GoogleTag />);
    });
    act(() => {
      meta = render(<MetaPixel />);
    });
    expect(googlePageViews()).toBe(0);
    expect(metaPageViews()).toBe(0);

    mockRouterSearch.mockReturnValue(null);
    act(() => {
      google.rerender(<GoogleTag />);
    });
    act(() => {
      meta.rerender(<MetaPixel />);
    });
    expect(googlePageViews()).toBe(1);
    expect(metaPageViews()).toBe(1);
  });
});

describe('everything else is counted as before', () => {
  test('the review page without a token is counted at once', () => {
    goTo('/review/JDWL-ABC123');
    act(() => {
      render(<GoogleTag />);
    });
    act(() => {
      render(<MetaPixel />);
    });
    expect(googlePageViews()).toBe(1);
    expect(metaPageViews()).toBe(1);
  });

  test('another page with a "t" parameter is counted at once', () => {
    goTo('/explore?t=boats');
    act(() => {
      render(<GoogleTag />);
    });
    act(() => {
      render(<MetaPixel />);
    });
    expect(googlePageViews()).toBe(1);
    expect(metaPageViews()).toBe(1);
  });
});
