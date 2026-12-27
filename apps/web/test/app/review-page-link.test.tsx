/**
 * /review/<ref>: the optional comment under the stars, and rating a booking
 * straight from the signed link (?t=<token>) without signing in. The token is
 * taken out of the address at once and kept for this tab only; a refused
 * token shows a readable sentence and a Sign in button.
 */
import { useInsertionEffect } from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
// The Node build: the browser build of the server renderer needs globals jsdom lacks.
import { renderToString } from 'react-dom/server.node';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import en from '../../src/locales/en.json';
import ar from '../../src/locales/ar.json';
import { metadata } from '../../src/app/review/[ref]/layout';

const REF = 'JDWL-ABC123';
const PAGE = `/review/${REF}`;
// Built from parts: the secret scanners read any key-like text written out in full as a real key.
const TOKEN = ['b7f3c2a1', '1767225600', 'Zk9-xQ_signature'].join('.');
const STORE_KEY = `review-link:${REF}`;
const LOGIN = `/login?callbackUrl=${encodeURIComponent(PAGE)}`;
const GOOGLE = 'https://search.google.com/local/writereview?placeid=ChIJy7RDC27bRT4R2fRwrnbtxYo';

// The real English strings, so a test fails when a key is missing from the locale file.
jest.mock('react-i18next', () => {
  const strings = jest.requireActual('../../src/locales/en.json');
  const lookup = (key: string): unknown =>
    key.split('.').reduce<unknown>((node, part) => (node && typeof node === 'object' ? (node as Record<string, unknown>)[part] : undefined), strings);
  return {
    useTranslation: () => ({
      t: (key: string, opts: Record<string, unknown> = {}) => {
        const found = lookup(key);
        const text = typeof found === 'string' ? found : typeof opts.defaultValue === 'string' ? opts.defaultValue : key;
        return text.replace(/\{\{(\w+)\}\}/g, (_m: string, name: string) => String(opts[name] ?? ''));
      },
      i18n: { language: 'en' },
    }),
  };
});
const router = { push: jest.fn(), replace: jest.fn() };
jest.mock('next/navigation', () => ({
  useParams: () => ({ ref: 'JDWL-ABC123' }),
  usePathname: () => '/review/JDWL-ABC123',
  useRouter: () => router,
}));
jest.mock('@/lib/localize', () => ({
  localized: (o: Record<string, string> | null, f: string) => (o ? o[`${f}En`] : ''),
}));
type TestUser = { id: string; role: 'CUSTOMER' | 'VENDOR' | 'ADMIN'; fullName: string };
const auth: { user: TestUser | null; loading: boolean } = { user: null, loading: false };
jest.mock('@/context/auth-context', () => ({ useAuth: () => auth }));
const toast = jest.fn();
jest.mock('@/components/toast', () => ({ useToast: () => ({ toast }) }));
// The API's own message when it sent one, else the page's fallback.
jest.mock('@/lib/api-error', () => ({
  getApiError: (e: { response?: { data?: { message?: string } } } | null, fallback: string) => e?.response?.data?.message ?? fallback,
}));
jest.mock('@/components/navbar', () => ({ __esModule: true, default: () => null }));
jest.mock('@/components/footer', () => ({ __esModule: true, default: () => null }));
const api = { get: jest.fn(), post: jest.fn() };
jest.mock('@/lib/api', () => ({ __esModule: true, default: api }));

import ReviewByRefPage from '../../src/app/review/[ref]/page';

const CUSTOMER: TestUser = { id: 'c1', role: 'CUSTOMER', fullName: 'Sara Mansour' };

/** What both the by-ref and the link "open" endpoints answer. */
function booking(extra: Record<string, unknown> = {}) {
  return {
    data: {
      prompt: {
        bookingId: 'b1', bookingRef: REF, endDate: '2026-11-30T18:00:00.000Z',
        activity: { id: 'a1', titleEn: 'Overnight Desert Safari', titleAr: 'سفاري', slug: 'overnight', coverImage: null },
      },
      alreadyReviewed: false,
      canReview: true,
      googleReviewUrl: GOOGLE,
      ...extra,
    },
  };
}

/** An API error as the axios client rejects with. */
function apiError(status: number, errorCode?: string, message?: string) {
  return { response: { status, data: { statusCode: status, errorCode, message } } };
}

/** Answers for the link endpoints; anything not listed succeeds. */
function linkApi(answers: Partial<Record<'open' | 'submit' | 'dismiss', () => Promise<unknown>>> = {}) {
  const defaults: Record<string, () => Promise<unknown>> = {
    '/reviews/link/open': () => Promise.resolve(booking()),
    '/reviews/link/submit': () => Promise.resolve({ data: { ok: true, rating: 5, commentStatus: null } }),
    '/reviews/link/dismiss': () => Promise.resolve({ data: { ok: true } }),
    '/customer/reviews': () => Promise.resolve({ data: { id: 'r1', commentStatus: null } }),
  };
  api.post.mockImplementation((url: string) => {
    const name = url.replace('/reviews/link/', '') as 'open' | 'submit' | 'dismiss';
    return (answers[name] ?? defaults[url] ?? (() => Promise.resolve({ data: {} })))();
  });
}

function pageTree() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  const Tree = () => <QueryClientProvider client={qc}><ReviewByRefPage /></QueryClientProvider>;
  return Tree;
}

/** Renders the page; `renderAgain` renders the same page once more (same state), as the app does on any update. */
function renderPage() {
  const Tree = pageTree();
  const view = render(<Tree />);
  return { ...view, renderAgain: () => view.rerender(<Tree />) };
}

/** Put the browser on the review page, as if the link had just been opened. */
function openAddress(address: string) {
  window.history.replaceState(null, '', address);
}

/**
 * The page under a stand-in for the app router, which writes a followed
 * link's address while it commits (after the page has rendered, as the real
 * one does) and renders again once it is told the address changed.
 */
function renderUnderRouter() {
  const Tree = pageTree();
  function Router({ address }: { address?: string }) {
    useInsertionEffect(() => {
      if (address) window.history.pushState({ __NA: true }, '', address);
    }, [address]);
    return <Tree />;
  }
  const view = render(<Router />);
  return {
    ...view,
    follow: (address: string) => {
      view.rerender(<Router address={address} />);
      view.rerender(<Router address={address} />);
    },
  };
}

/** A browser that refuses every use of the tab's storage (all cookies and site data blocked). */
function blockStorage() {
  const refuse = () => {
    throw new Error('The operation is insecure.');
  };
  jest.spyOn(Storage.prototype, 'getItem').mockImplementation(refuse);
  jest.spyOn(Storage.prototype, 'setItem').mockImplementation(refuse);
  jest.spyOn(Storage.prototype, 'removeItem').mockImplementation(refuse);
}

function postsTo(url: string) {
  return api.post.mock.calls.filter(([called]) => called === url);
}

beforeEach(() => {
  window.sessionStorage.clear();
  openAddress(PAGE);
  auth.user = null;
  auth.loading = false;
  api.get.mockReset().mockResolvedValue(booking());
  api.post.mockReset();
  linkApi();
});

describe('review link with a token', () => {
  it('opens the rating form with no sign-in', async () => {
    openAddress(`${PAGE}?t=${TOKEN}`);
    renderPage();

    await screen.findByText('Overnight Desert Safari');
    expect(api.post).toHaveBeenCalledWith('/reviews/link/open', { ref: REF, token: TOKEN });
    expect(screen.getByTestId('review-page-star-5')).toBeInTheDocument();
    expect(screen.getByTestId('review-comment')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Submit rating' })).toBeInTheDocument();
    expect(screen.getByTestId('review-page-never')).toBeInTheDocument();
    // Nothing of the signed-in flow: no redirect to login, no account request.
    expect(router.replace).not.toHaveBeenCalled();
    expect(router.push).not.toHaveBeenCalled();
    expect(api.get).not.toHaveBeenCalled();
  });

  it('does not wait for the sign-in check to finish', async () => {
    auth.loading = true;
    openAddress(`${PAGE}?t=${TOKEN}`);
    renderPage();

    await screen.findByText('Overnight Desert Safari');
    expect(screen.getByRole('button', { name: 'Submit rating' })).toBeInTheDocument();
    expect(router.replace).not.toHaveBeenCalled();
  });

  it('takes the token out of the address and keeps it for this tab', async () => {
    openAddress(`${PAGE}?t=${TOKEN}`);
    const replaceState = jest.spyOn(window.history, 'replaceState');
    renderPage();
    await screen.findByText('Overnight Desert Safari');

    expect(window.location.pathname).toBe(PAGE);
    expect(window.location.search).toBe('');
    expect(window.sessionStorage.getItem(STORE_KEY)).toBe(TOKEN);
    // The address was rewritten, and never to one that still carries the token.
    expect(replaceState).toHaveBeenCalled();
    for (const [, , address] of replaceState.mock.calls) expect(String(address)).not.toContain(TOKEN);
  });

  it('keeps the path, the other query parameters and the hash', async () => {
    openAddress(`${PAGE}?utm_source=email&t=${TOKEN}&utm_campaign=review#form`);
    renderPage();
    await screen.findByText('Overnight Desert Safari');

    expect(window.location.pathname).toBe(PAGE);
    expect(window.location.search).toBe('?utm_source=email&utm_campaign=review');
    expect(window.location.hash).toBe('#form');
  });

  it('rewrites the address twice: at once with the router\'s own state, then in the way the router listens to', async () => {
    // The app router marks its history entries; a rewrite that carries that
    // mark is not seen by the router, which would later put its own copy of
    // the address (with the token) back. Only a rewrite with a null state
    // makes the router take the new address.
    const routerState = { __NA: true };
    window.history.replaceState(routerState, '', `${PAGE}?t=${TOKEN}`);
    const replaceState = jest.spyOn(window.history, 'replaceState');
    renderPage();
    await screen.findByText('Overnight Desert Safari');

    await waitFor(() => expect(replaceState).toHaveBeenCalledTimes(2));
    expect(replaceState.mock.calls).toEqual([
      [routerState, '', PAGE],
      [null, '', PAGE],
    ]);
  });

  it('still works in a browser that blocks storage: the token lasts for this page view', async () => {
    blockStorage();
    openAddress(`${PAGE}?t=${TOKEN}`);
    const user = userEvent.setup();
    renderPage();
    await screen.findByText('Overnight Desert Safari');
    expect(window.location.search).toBe('');

    await user.click(screen.getByTestId('review-page-star-5'));
    await user.click(screen.getByRole('button', { name: 'Submit rating' }));
    await screen.findByTestId('review-thanks');
    expect(api.post).toHaveBeenCalledWith('/reviews/link/submit', { ref: REF, token: TOKEN, rating: 5 });
    expect(router.replace).not.toHaveBeenCalled();
  });

  it('takes up the link when it is followed while the page is already open', async () => {
    // Signed in and on the page without a token; then the notification link
    // to this same page is followed: new address, same page, no reload.
    auth.user = CUSTOMER;
    const user = userEvent.setup();
    const view = renderUnderRouter();
    await screen.findByText('Overnight Desert Safari');
    expect(postsTo('/reviews/link/open')).toHaveLength(0);

    view.follow(`${PAGE}?t=${TOKEN}`);

    expect(window.location.search).toBe('');
    expect(window.sessionStorage.getItem(STORE_KEY)).toBe(TOKEN);
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/reviews/link/open', { ref: REF, token: TOKEN }));
    await screen.findByText('Overnight Desert Safari');
    await user.click(screen.getByTestId('review-page-star-4'));
    await user.click(screen.getByRole('button', { name: 'Submit rating' }));
    await screen.findByTestId('review-thanks');
    expect(api.post).toHaveBeenCalledWith('/reviews/link/submit', { ref: REF, token: TOKEN, rating: 4 });
    expect(postsTo('/customer/reviews')).toHaveLength(0);
  });

  it('keeps showing the thanks state after the stored token is removed', async () => {
    openAddress(`${PAGE}?t=${TOKEN}`);
    const user = userEvent.setup();
    const view = renderPage();
    await screen.findByText('Overnight Desert Safari');
    await user.click(screen.getByTestId('review-page-star-5'));
    await user.click(screen.getByRole('button', { name: 'Submit rating' }));
    await screen.findByTestId('review-thanks');
    expect(window.sessionStorage.getItem(STORE_KEY)).toBeNull();

    view.renderAgain();
    expect(screen.getByTestId('review-thanks')).toBeInTheDocument();
    expect(router.replace).not.toHaveBeenCalled();
  });

  it('still works after a reload in the same tab, from sessionStorage', async () => {
    window.sessionStorage.setItem(STORE_KEY, TOKEN);
    renderPage();

    await screen.findByText('Overnight Desert Safari');
    expect(api.post).toHaveBeenCalledWith('/reviews/link/open', { ref: REF, token: TOKEN });
    expect(router.replace).not.toHaveBeenCalled();
    expect(api.get).not.toHaveBeenCalled();
  });

  it('is used even when someone is signed in on this device', async () => {
    auth.user = CUSTOMER;
    openAddress(`${PAGE}?t=${TOKEN}`);
    const user = userEvent.setup();
    renderPage();
    await screen.findByText('Overnight Desert Safari');

    await user.click(screen.getByTestId('review-page-star-5'));
    await user.click(screen.getByRole('button', { name: 'Submit rating' }));
    await screen.findByTestId('review-thanks');

    expect(api.post).toHaveBeenCalledWith('/reviews/link/submit', { ref: REF, token: TOKEN, rating: 5 });
    expect(postsTo('/customer/reviews')).toHaveLength(0);
    expect(api.get).not.toHaveBeenCalled();
  });

  it('submits ref, token, rating and the trimmed comment', async () => {
    linkApi({ submit: () => Promise.resolve({ data: { ok: true, rating: 4, commentStatus: 'PENDING' } }) });
    openAddress(`${PAGE}?t=${TOKEN}`);
    const user = userEvent.setup();
    renderPage();
    await screen.findByText('Overnight Desert Safari');

    await user.click(screen.getByTestId('review-page-star-4'));
    await user.type(screen.getByTestId('review-comment'), '  The guide was great.  ');
    await user.click(screen.getByRole('button', { name: 'Submit rating' }));
    await screen.findByTestId('review-thanks');

    expect(api.post).toHaveBeenCalledWith('/reviews/link/submit', {
      ref: REF, token: TOKEN, rating: 4, comment: 'The guide was great.',
    });
    expect(postsTo('/customer/reviews')).toHaveLength(0);
    // Thanks state: the pending-comment line, and the Google line as on the signed-in page.
    expect(screen.getByText('Your rating helps other customers and the organiser.')).toBeInTheDocument();
    expect(screen.getByTestId('review-comment-pending')).toHaveTextContent('Your comment will appear after our team has checked it.');
    expect(screen.getByRole('link', { name: 'Review us on Google' })).toHaveAttribute('href', GOOGLE);
    // The link has done its job: the token is no longer kept.
    expect(window.sessionStorage.getItem(STORE_KEY)).toBeNull();
  });

  it.each(['', '   ', ' \n '])('does not send an empty comment (%j)', async (typed) => {
    openAddress(`${PAGE}?t=${TOKEN}`);
    const user = userEvent.setup();
    renderPage();
    await screen.findByText('Overnight Desert Safari');

    await user.click(screen.getByTestId('review-page-star-5'));
    if (typed) await user.type(screen.getByTestId('review-comment'), typed);
    await user.click(screen.getByRole('button', { name: 'Submit rating' }));
    await screen.findByTestId('review-thanks');

    expect(postsTo('/reviews/link/submit')).toEqual([['/reviews/link/submit', { ref: REF, token: TOKEN, rating: 5 }]]);
    // No comment was sent, so nothing is said about one.
    expect(screen.queryByTestId('review-comment-pending')).not.toBeInTheDocument();
    expect(screen.getByTestId('google-review')).toBeInTheDocument();
  });

  it('"Don\'t ask again" goes to the link dismiss endpoint', async () => {
    openAddress(`${PAGE}?t=${TOKEN}`);
    const user = userEvent.setup();
    renderPage();
    await screen.findByText('Overnight Desert Safari');

    await user.click(screen.getByTestId('review-page-never'));

    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/reviews/link/dismiss', { ref: REF, token: TOKEN }));
    await waitFor(() => expect(toast).toHaveBeenCalledWith('We will not ask again for this booking.'));
  });

  it('shows the already-rated state, with the Google line', async () => {
    linkApi({ open: () => Promise.resolve(booking({ alreadyReviewed: true, canReview: false })) });
    openAddress(`${PAGE}?t=${TOKEN}`);
    renderPage();

    await screen.findByTestId('review-thanks');
    expect(screen.getByText('You already rated this activity. Thank you!')).toBeInTheDocument();
    expect(screen.getByTestId('google-review')).toBeInTheDocument();
    expect(screen.queryByTestId('review-comment')).not.toBeInTheDocument();
  });

  it('shows the cannot-be-rated state', async () => {
    linkApi({ open: () => Promise.resolve(booking({ canReview: false })) });
    openAddress(`${PAGE}?t=${TOKEN}`);
    renderPage();

    expect(await screen.findByTestId('review-not-available')).toHaveTextContent('This booking cannot be rated.');
    expect(screen.queryByTestId('review-comment')).not.toBeInTheDocument();
  });
});

describe('a refused review link', () => {
  it.each([
    [403, 'REVIEW.LINK_INVALID', 'This review link is not valid. Sign in to rate your booking.'],
    [410, 'REVIEW.LINK_EXPIRED', 'This review link has expired. Sign in to rate your booking.'],
    // The API's format check on a mangled token answers 400 without a code.
    [400, undefined, 'This review link is not valid. Sign in to rate your booking.'],
  ])('%i shows a readable sentence and a Sign in button', async (status, code, sentence) => {
    linkApi({ open: () => Promise.reject(apiError(status, code)) });
    openAddress(`${PAGE}?t=${TOKEN}`);
    const user = userEvent.setup();
    renderPage();

    expect(await screen.findByTestId('review-link-error')).toHaveTextContent(sentence);
    expect(screen.queryByTestId('review-form-card')).not.toBeInTheDocument();
    // The refused token is dropped, and the visitor is not sent anywhere on their own.
    expect(window.sessionStorage.getItem(STORE_KEY)).toBeNull();
    expect(router.replace).not.toHaveBeenCalled();
    expect(api.get).not.toHaveBeenCalled();

    const signIn = screen.getByTestId('review-link-signin');
    expect(signIn).toHaveTextContent('Sign in');
    await user.click(signIn);
    // Back to the review page afterwards, without the token.
    expect(router.push).toHaveBeenCalledWith(LOGIN);
  });

  it.each([403, 410])('%i with a signed-in customer falls back to the signed-in flow', async (status) => {
    auth.user = CUSTOMER;
    linkApi({ open: () => Promise.reject(apiError(status)) });
    openAddress(`${PAGE}?t=${TOKEN}`);
    const user = userEvent.setup();
    renderPage();

    await screen.findByText('Overnight Desert Safari');
    expect(screen.queryByTestId('review-link-error')).not.toBeInTheDocument();
    expect(api.get).toHaveBeenCalledWith(`/customer/review-prompts/by-ref/${REF}`);
    expect(window.sessionStorage.getItem(STORE_KEY)).toBeNull();

    await user.click(screen.getByTestId('review-page-star-3'));
    await user.click(screen.getByRole('button', { name: 'Submit rating' }));
    await screen.findByTestId('review-thanks');
    expect(api.post).toHaveBeenCalledWith('/customer/reviews', { activityId: 'a1', rating: 3 });
    expect(postsTo('/reviews/link/submit')).toHaveLength(0);
  });

  it('waits for the sign-in check before choosing between the sentence and the fallback', async () => {
    auth.loading = true;
    linkApi({ open: () => Promise.reject(apiError(403, 'REVIEW.LINK_INVALID')) });
    openAddress(`${PAGE}?t=${TOKEN}`);
    const view = renderPage();
    await waitFor(() => expect(postsTo('/reviews/link/open')).toHaveLength(1));
    await waitFor(() => expect(window.sessionStorage.getItem(STORE_KEY)).toBeNull());
    expect(screen.queryByTestId('review-link-error')).not.toBeInTheDocument();

    // The check ends: signed out.
    auth.loading = false;
    view.renderAgain();
    expect(await screen.findByTestId('review-link-error')).toBeInTheDocument();
  });

  it('does not try a refused token again when the same link is followed once more', async () => {
    linkApi({ open: () => Promise.reject(apiError(403, 'REVIEW.LINK_INVALID')) });
    openAddress(`${PAGE}?t=${TOKEN}`);
    const view = renderUnderRouter();
    await screen.findByTestId('review-link-error');

    view.follow(`${PAGE}?t=${TOKEN}`);

    // Out of the address all the same, but neither kept nor sent again.
    expect(window.location.search).toBe('');
    expect(window.sessionStorage.getItem(STORE_KEY)).toBeNull();
    expect(postsTo('/reviews/link/open')).toHaveLength(1);
    expect(screen.getByTestId('review-link-error')).toBeInTheDocument();
  });

  it('does not try a refused token again when the browser fails to remove it from storage', async () => {
    linkApi({ open: () => Promise.reject(apiError(410, 'REVIEW.LINK_EXPIRED')) });
    window.sessionStorage.setItem(STORE_KEY, TOKEN);
    jest.spyOn(Storage.prototype, 'removeItem').mockImplementation(() => {
      throw new Error('The operation is insecure.');
    });
    const view = renderPage();
    await screen.findByTestId('review-link-error');

    view.renderAgain();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(window.sessionStorage.getItem(STORE_KEY)).toBe(TOKEN);
    expect(postsTo('/reviews/link/open')).toHaveLength(1);
    expect(screen.getByTestId('review-link-error')).toBeInTheDocument();
  });

  it('a link that stops working before submit shows the sentence too', async () => {
    linkApi({ submit: () => Promise.reject(apiError(410, 'REVIEW.LINK_EXPIRED')) });
    openAddress(`${PAGE}?t=${TOKEN}`);
    const user = userEvent.setup();
    renderPage();
    await screen.findByText('Overnight Desert Safari');

    await user.click(screen.getByTestId('review-page-star-5'));
    await user.click(screen.getByRole('button', { name: 'Submit rating' }));

    expect(await screen.findByTestId('review-link-error')).toHaveTextContent('This review link has expired. Sign in to rate your booking.');
    expect(screen.getByTestId('review-link-signin')).toBeInTheDocument();
    expect(window.sessionStorage.getItem(STORE_KEY)).toBeNull();
    expect(toast).not.toHaveBeenCalled();
  });
});

describe('submit errors on the link', () => {
  it('409 already reviewed shows the already-rated state', async () => {
    linkApi({ submit: () => Promise.reject(apiError(409, 'REVIEW.ALREADY_REVIEWED', 'You have already rated this activity.')) });
    openAddress(`${PAGE}?t=${TOKEN}`);
    const user = userEvent.setup();
    renderPage();
    await screen.findByText('Overnight Desert Safari');

    await user.click(screen.getByTestId('review-page-star-5'));
    await user.click(screen.getByRole('button', { name: 'Submit rating' }));

    await screen.findByTestId('review-thanks');
    expect(screen.getByText('You already rated this activity. Thank you!')).toBeInTheDocument();
    expect(screen.getByTestId('google-review')).toBeInTheDocument();
    expect(screen.queryByTestId('review-comment-pending')).not.toBeInTheDocument();
    expect(toast).not.toHaveBeenCalled();
  });

  it('429 keeps the message the API client produces', async () => {
    const wait = 'Too many requests. Please wait 30 seconds before trying again.';
    linkApi({ submit: () => Promise.reject(apiError(429, undefined, wait)) });
    openAddress(`${PAGE}?t=${TOKEN}`);
    const user = userEvent.setup();
    renderPage();
    await screen.findByText('Overnight Desert Safari');

    await user.click(screen.getByTestId('review-page-star-5'));
    await user.type(screen.getByTestId('review-comment'), 'Lovely evening');
    await user.click(screen.getByRole('button', { name: 'Submit rating' }));

    await waitFor(() => expect(toast).toHaveBeenCalledWith(wait, 'error'));
    // Still on the form with what was typed, and the link still works for another try.
    expect(screen.getByTestId('review-comment')).toHaveValue('Lovely evening');
    expect(screen.queryByTestId('review-thanks')).not.toBeInTheDocument();
    expect(window.sessionStorage.getItem(STORE_KEY)).toBe(TOKEN);
  });

  it('any other error shows the API message, or the fallback when there is none', async () => {
    linkApi({ submit: () => Promise.reject(apiError(400, 'REVIEW.NOT_RATEABLE', 'This booking cannot be rated.')) });
    openAddress(`${PAGE}?t=${TOKEN}`);
    const user = userEvent.setup();
    renderPage();
    await screen.findByText('Overnight Desert Safari');
    await user.click(screen.getByTestId('review-page-star-5'));

    await user.click(screen.getByRole('button', { name: 'Submit rating' }));
    await waitFor(() => expect(toast).toHaveBeenCalledWith('This booking cannot be rated.', 'error'));

    linkApi({ submit: () => Promise.reject(new Error('Network Error')) });
    await user.click(screen.getByRole('button', { name: 'Submit rating' }));
    await waitFor(() => expect(toast).toHaveBeenCalledWith('Could not submit your rating', 'error'));
    expect(screen.queryByTestId('review-link-error')).not.toBeInTheDocument();
  });

  it('a link that cannot be checked right now keeps the token and offers another try', async () => {
    linkApi({ open: () => Promise.reject(apiError(429, undefined, 'Too many requests. Please wait 60 seconds before trying again.')) });
    openAddress(`${PAGE}?t=${TOKEN}`);
    const user = userEvent.setup();
    renderPage();

    expect(await screen.findByTestId('review-load-failed')).toHaveTextContent('Too many requests. Please wait 60 seconds before trying again.');
    expect(screen.queryByTestId('review-link-error')).not.toBeInTheDocument();
    expect(window.sessionStorage.getItem(STORE_KEY)).toBe(TOKEN);
    expect(router.replace).not.toHaveBeenCalled();

    linkApi();
    await user.click(screen.getByRole('button', { name: 'Try Again' }));
    await screen.findByText('Overnight Desert Safari');
    expect(postsTo('/reviews/link/open')).toHaveLength(2);
  });
});

describe('without a token', () => {
  it('a signed-out visitor is sent to sign in, as before', async () => {
    renderPage();

    await waitFor(() => expect(router.replace).toHaveBeenCalledWith(LOGIN));
    expect(api.post).not.toHaveBeenCalled();
    expect(api.get).not.toHaveBeenCalled();
    expect(screen.queryByTestId('review-link-error')).not.toBeInTheDocument();
    expect(screen.queryByTestId('review-form-card')).not.toBeInTheDocument();
  });

  it('nobody is sent to sign in while the sign-in check is still running', () => {
    auth.loading = true;
    renderPage();
    expect(router.replace).not.toHaveBeenCalled();
    expect(api.get).not.toHaveBeenCalled();
  });

  it('an empty "t" is not a token: it is dropped and sign-in is required', async () => {
    openAddress(`${PAGE}?t=`);
    renderPage();

    await waitFor(() => expect(router.replace).toHaveBeenCalledWith(LOGIN));
    expect(window.location.search).toBe('');
    expect(window.sessionStorage.getItem(STORE_KEY)).toBeNull();
    expect(api.post).not.toHaveBeenCalled();
  });

  it('a signed-in customer posts the stars and the comment to /customer/reviews', async () => {
    auth.user = CUSTOMER;
    api.post.mockReset().mockResolvedValue({ data: { id: 'r1', commentStatus: 'PENDING' } });
    const user = userEvent.setup();
    renderPage();
    await screen.findByText('Overnight Desert Safari');
    expect(api.get).toHaveBeenCalledWith(`/customer/review-prompts/by-ref/${REF}`);

    await user.click(screen.getByTestId('review-page-star-5'));
    await user.type(screen.getByTestId('review-comment'), ' رحلة رائعة، شكراً ');
    await user.click(screen.getByRole('button', { name: 'Submit rating' }));
    await screen.findByTestId('review-thanks');

    expect(api.post).toHaveBeenCalledWith('/customer/reviews', { activityId: 'a1', rating: 5, comment: 'رحلة رائعة، شكراً' });
    expect(postsTo('/reviews/link/open')).toHaveLength(0);
    expect(screen.getByTestId('review-comment-pending')).toBeInTheDocument();
    expect(screen.getByTestId('google-review')).toBeInTheDocument();
  });

  it('a signed-in customer who leaves the comment empty sends the stars only', async () => {
    auth.user = CUSTOMER;
    api.post.mockReset().mockResolvedValue({ data: { id: 'r1', commentStatus: null } });
    const user = userEvent.setup();
    renderPage();
    await screen.findByText('Overnight Desert Safari');

    await user.click(screen.getByTestId('review-page-star-2'));
    await user.click(screen.getByRole('button', { name: 'Submit rating' }));
    await screen.findByTestId('review-thanks');

    expect(api.post).toHaveBeenCalledWith('/customer/reviews', { activityId: 'a1', rating: 2 });
    expect(screen.queryByTestId('review-comment-pending')).not.toBeInTheDocument();
  });

  it('"Don\'t ask again" still goes to the account dismiss endpoint', async () => {
    auth.user = CUSTOMER;
    const user = userEvent.setup();
    renderPage();
    await screen.findByText('Overnight Desert Safari');

    await user.click(screen.getByTestId('review-page-never'));
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/customer/review-prompts/b1/dismiss', { mode: 'never' }));
  });
});

describe('the comment box', () => {
  beforeEach(() => {
    auth.user = CUSTOMER;
  });

  it('is an optional plain-text box that follows the direction of what is typed', async () => {
    renderPage();
    await screen.findByText('Overnight Desert Safari');

    const box = screen.getByLabelText('Add a comment (optional)');
    expect(box).toBe(screen.getByTestId('review-comment'));
    expect(box.tagName).toBe('TEXTAREA');
    expect(box).toHaveAttribute('dir', 'auto');
    // The 500 is counted in characters by the page; the attribute only bounds a paste.
    expect(box).toHaveAttribute('maxlength', '1000');
    expect(box).toHaveAttribute('placeholder', 'What did you like? What could be better?');
    expect(box).not.toBeRequired();
    expect(box).toHaveAccessibleDescription('Your stars count straight away. Your comment appears after our team has checked it.');
  });

  it('counts what is typed against 500', async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findByText('Overnight Desert Safari');
    const counter = screen.getByTestId('review-comment-counter');
    expect(counter).toHaveTextContent('0 / 500');

    await user.type(screen.getByTestId('review-comment'), 'Great');
    expect(counter).toHaveTextContent('5 / 500');
  });

  it('counts an emoji or an Arabic letter as one character, like the API does', async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findByText('Overnight Desert Safari');
    const box = screen.getByTestId('review-comment') as HTMLTextAreaElement;
    const counter = screen.getByTestId('review-comment-counter');
    const smile = String.fromCodePoint(0x1f600);

    await user.click(box);
    await user.paste(`${smile}${smile}${smile}`);
    expect(counter).toHaveTextContent('3 / 500');

    await user.clear(box);
    await user.paste('رحلة');
    expect(counter).toHaveTextContent('4 / 500');
  });

  it('500 emoji fit, the 501st does not, and none is cut in half', async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findByText('Overnight Desert Safari');
    const box = screen.getByTestId('review-comment') as HTMLTextAreaElement;
    const smile = String.fromCodePoint(0x1f600);

    await user.click(box);
    await user.paste(smile.repeat(499));
    expect(screen.getByTestId('review-comment-counter')).toHaveTextContent('499 / 500');
    await user.paste(`${smile}${smile}`);

    expect(Array.from(box.value)).toHaveLength(500);
    expect(box.value).toBe(smile.repeat(500));
    expect(screen.getByTestId('review-comment-counter')).toHaveTextContent('500 / 500');
  });

  it('stops at 500 characters', async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findByText('Overnight Desert Safari');
    const box = screen.getByTestId('review-comment') as HTMLTextAreaElement;

    await user.click(box);
    await user.paste('x'.repeat(620));

    expect(box.value).toHaveLength(500);
    expect(screen.getByTestId('review-comment-counter')).toHaveTextContent('500 / 500');
    await user.type(box, 'y');
    expect(box.value).toBe('x'.repeat(500));
  });

  it('needs a star before it can be sent: a comment alone does not enable Submit', async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findByText('Overnight Desert Safari');

    await user.type(screen.getByTestId('review-comment'), 'Great');
    expect(screen.getByRole('button', { name: 'Submit rating' })).toBeDisabled();
    await user.click(screen.getByTestId('review-page-star-1'));
    expect(screen.getByRole('button', { name: 'Submit rating' })).toBeEnabled();
  });
});

describe('first load, rendered on the server first', () => {
  it.each([
    ['storage works', false],
    ['storage is blocked', true],
  ])('shows what the server sent, then the form, with nothing left in the address (%s)', async (_name, blocked) => {
    const errors = jest.spyOn(console, 'error').mockImplementation(() => {});
    // What the server sends: it knows neither the address bar nor the tab's storage.
    const ServerTree = pageTree();
    const html = renderToString(<ServerTree />);
    expect(html).toContain('Loading...');
    expect(html).not.toContain('review-form-card');

    const container = document.createElement('div');
    container.innerHTML = html;
    document.body.appendChild(container);
    if (blocked) blockStorage();
    openAddress(`${PAGE}?t=${TOKEN}`);
    const Tree = pageTree();
    const view = render(<Tree />, { container, hydrate: true });

    await screen.findByText('Overnight Desert Safari');
    expect(api.post).toHaveBeenCalledWith('/reviews/link/open', { ref: REF, token: TOKEN });
    expect(window.location.search).toBe('');
    expect(router.replace).not.toHaveBeenCalled();
    // No "server and browser rendered different things" complaint from React.
    expect(errors).not.toHaveBeenCalled();
    view.unmount();
    container.remove();
  });
});

it('the page asks browsers to send only the site origin, never its address', () => {
  // Not 'no-referrer': the policy stays with the tab for the pages opened
  // next, and a payment form posted under it would carry no origin at all.
  expect(metadata.referrer).toBe('strict-origin');
  // Still private: not indexed, and titled as before.
  expect(metadata.robots).toEqual({ index: false, follow: false });
  expect(metadata.title).toBe('Rate your experience — AL Jadwal');
});

it('every string the page added exists in English and Arabic', () => {
  const keys = [
    'commentLabel', 'commentPlaceholder', 'commentHint', 'commentCounter',
    'thanksCommentPending', 'linkInvalid', 'linkExpired', 'signIn',
  ] as const;
  for (const key of keys) {
    expect(en.reviewAsk[key]).toEqual(expect.any(String));
    expect(ar.reviewAsk[key]).toEqual(expect.any(String));
  }
  expect(en.common.error).toEqual(expect.any(String));
  expect(en.common.retry).toEqual(expect.any(String));
  expect(ar.common.error).toEqual(expect.any(String));
  expect(ar.common.retry).toEqual(expect.any(String));
});
