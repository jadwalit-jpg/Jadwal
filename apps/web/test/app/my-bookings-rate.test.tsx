/**
 * My Bookings: a finished booking that can still be rated shows "Rate your
 * trip" (opens /review/<booking reference>); a rated one shows "You rated it
 * N stars". Every other booking, and every booking when the review status
 * cannot be loaded, looks as it did before.
 *
 * The action sits beside the card's own link, never inside it.
 *
 * Uses the app's real English and Arabic strings, so a test fails when a key
 * is missing from a locale file.
 */
import { act, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider, focusManager } from '@tanstack/react-query';
import i18n from '@/lib/i18n';

type Role = 'CUSTOMER' | 'VENDOR' | 'ADMIN';
const auth: { user: { id: string; role: Role } | null; loading: boolean } = {
  user: { id: 'u1', role: 'CUSTOMER' },
  loading: false,
};
jest.mock('@/context/auth-context', () => ({ useAuth: () => auth }));
jest.mock('@/components/navbar', () => ({ __esModule: true, default: () => null }));
jest.mock('@/components/footer', () => ({ __esModule: true, default: () => null }));
const api = { get: jest.fn(), post: jest.fn() };
jest.mock('@/lib/api', () => ({ __esModule: true, default: api }));

import MyBookingsPage from '../../src/app/bookings/page';

type Status = 'PENDING' | 'CONFIRMED' | 'CANCELLED' | 'COMPLETED';

interface StatusItem {
  bookingId: string;
  canRate: boolean;
  rating: number | null;
}

function booking(id: string, ref: string, status: Status) {
  return {
    id,
    ref,
    status,
    guests: 2,
    totalPrice: '500.00',
    serviceFee: '5.00',
    pointsRedeemed: 0,
    pointsDiscount: '0',
    couponDiscount: '0',
    currencyCode: 'QAR',
    startDatetime: '2026-12-01T16:00:00.000Z',
    endDatetime: '2026-12-01T20:00:00.000Z',
    createdAt: '2026-11-20T10:00:00.000Z',
    activity: {
      titleEn: `Trip ${ref}`,
      titleAr: `رحلة ${ref}`,
      slug: 'overnight-desert-safari',
      coverImage: null,
      bookingType: 'HOURLY',
      city: { nameEn: 'Doha', nameAr: 'الدوحة' },
    },
    payment: { status: 'PAID', method: 'CARD', paidAt: '2026-11-20T10:05:00.000Z' },
  };
}

const RATEABLE = booking('b-rateable', 'JDWL-RATE1', 'COMPLETED');
const RATED = booking('b-rated', 'JDWL-RATED', 'COMPLETED');
const NOT_LIVE = booking('b-not-live', 'JDWL-GONE1', 'COMPLETED');
const NO_ITEM = booking('b-no-item', 'JDWL-NONE1', 'COMPLETED');
const CONFIRMED = booking('b-confirmed', 'JDWL-CONF1', 'CONFIRMED');
const CANCELLED = booking('b-cancelled', 'JDWL-CANC1', 'CANCELLED');
const PENDING = booking('b-pending', 'JDWL-PEND1', 'PENDING');
const ALL = [RATEABLE, RATED, NOT_LIVE, NO_ITEM, CONFIRMED, CANCELLED, PENDING];

const STATUS_ITEMS: StatusItem[] = [
  { bookingId: RATEABLE.id, canRate: true, rating: null },
  { bookingId: RATED.id, canRate: false, rating: 4 },
  { bookingId: NOT_LIVE.id, canRate: false, rating: null },
];

type StatusBody = { items: StatusItem[] } | Record<string, never>;
/** What the status request gets: a body, a failure, or a body that arrives later. */
type StatusAnswer = StatusBody | Error | Promise<StatusBody>;

/** Answers the two requests the page makes; `status` can be swapped between renders. */
function serve(bookings: ReturnType<typeof booking>[], status: { current: StatusAnswer }) {
  api.get.mockImplementation((url: string) => {
    if (url === '/bookings/my') {
      return Promise.resolve({
        data: { data: bookings, total: bookings.length, page: 1, limit: 10, totalPages: 1 },
      });
    }
    if (url === '/customer/review-status') {
      const answer = status.current;
      if (answer instanceof Error) return Promise.reject(answer);
      return Promise.resolve(answer).then((data) => ({ data }));
    }
    return Promise.reject(new Error(`unexpected request: ${url}`));
  });
}

/** A status body the test hands over when it chooses to. */
function later() {
  let arrive!: (body: StatusBody) => void;
  const promise = new Promise<StatusBody>((resolve) => {
    arrive = resolve;
  });
  return { promise, arrive };
}

function statusCalls() {
  return api.get.mock.calls.filter(([url]) => url === '/customer/review-status').length;
}

function newClient() {
  return new QueryClient({ defaultOptions: { queries: { retry: false } } });
}

function renderPage(qc: QueryClient = newClient()) {
  return render(
    <QueryClientProvider client={qc}>
      <MyBookingsPage />
    </QueryClientProvider>,
  );
}

/** The card of one booking, found by the reference printed on it. */
async function card(b: { ref: string }) {
  const refLabel = await screen.findByText(`#${b.ref}`);
  const article = refLabel.closest('article');
  if (!article) throw new Error(`no card for ${b.ref}`);
  return article as HTMLElement;
}

/** The link that opens the booking itself. */
function cardLink(article: HTMLElement, b: { id: string }) {
  const link = article.querySelector(`a[href="/bookings/${b.id}"]`);
  if (!link) throw new Error(`no booking link in the card of ${b.id}`);
  return link as HTMLAnchorElement;
}

/** Waits until the review status was asked for and the page took the answer in. */
async function statusSettled(qc: QueryClient) {
  await waitFor(() => {
    expect(statusCalls()).toBeGreaterThan(0);
    expect(qc.isFetching({ queryKey: ['review-status'] })).toBe(0);
  });
}

async function useArabic() {
  await act(async () => {
    await i18n.changeLanguage('ar');
  });
}

beforeEach(() => {
  auth.user = { id: 'u1', role: 'CUSTOMER' };
  auth.loading = false;
});

afterEach(async () => {
  focusManager.setFocused(undefined);
  await act(async () => {
    await i18n.changeLanguage('en');
  });
});

describe('"Rate your trip"', () => {
  it('shows only on a finished booking that can still be rated, and opens its review page', async () => {
    serve(ALL, { current: { items: STATUS_ITEMS } });
    renderPage();

    const button = await screen.findByTestId('booking-rate-button');
    expect(button).toHaveTextContent('Rate your trip');
    expect(button).toHaveAttribute('href', `/review/${RATEABLE.ref}`);
    expect(within(await card(RATEABLE)).getByTestId('booking-rate-button')).toBe(button);

    // One button on the whole page: not on the rated one, the one whose
    // listing is no longer live, or the one the status says nothing about.
    expect(screen.getAllByTestId('booking-rate-button')).toHaveLength(1);
    for (const other of [RATED, NOT_LIVE, NO_ITEM, CONFIRMED, CANCELLED, PENDING]) {
      expect(within(await card(other)).queryByTestId('booking-rate-button')).not.toBeInTheDocument();
    }
  });

  it('is big enough to tap on a phone', async () => {
    serve([RATEABLE], { current: { items: STATUS_ITEMS } });
    renderPage();

    // 44 px high at least.
    expect(await screen.findByTestId('booking-rate-button')).toHaveClass('min-h-11');
  });

  it('is labelled in Arabic and opens the Arabic review page', async () => {
    await useArabic();
    serve([RATEABLE], { current: { items: STATUS_ITEMS } });
    renderPage();

    const button = await screen.findByTestId('booking-rate-button');
    expect(button).toHaveTextContent('قيّم رحلتك');
    expect(button).toHaveAttribute('href', `/ar/review/${RATEABLE.ref}`);
  });
});

describe('"You rated it N stars"', () => {
  it('shows the stars given, with no button', async () => {
    serve(ALL, { current: { items: STATUS_ITEMS } });
    renderPage();

    const rated = await screen.findByTestId('booking-rated');
    expect(rated).toHaveTextContent('You rated it 4 stars');
    const article = await card(RATED);
    expect(within(article).getByTestId('booking-rated')).toBe(rated);
    expect(within(article).queryByTestId('booking-rate-button')).not.toBeInTheDocument();
    // Text only: nothing to press in that line.
    expect(rated.querySelector('a, button')).toBeNull();
    expect(rated.closest('a, button')).toBeNull();
    expect(screen.getAllByTestId('booking-rated')).toHaveLength(1);
  });

  it('says "1 star" for a single star', async () => {
    serve([RATED], { current: { items: [{ bookingId: RATED.id, canRate: false, rating: 1 }] } });
    renderPage();

    expect(await screen.findByTestId('booking-rated')).toHaveTextContent(/^You rated it 1 star$/);
  });

  it.each([
    [1, 'قيّمتها بنجمة واحدة'],
    [2, 'قيّمتها بنجمتين'],
    [4, 'قيّمتها بـ 4 نجوم'],
    [5, 'قيّمتها بـ 5 نجوم'],
  ])('uses the Arabic wording for %i', async (rating, sentence) => {
    await useArabic();
    serve([RATED], { current: { items: [{ bookingId: RATED.id, canRate: false, rating }] } });
    renderPage();

    expect((await screen.findByTestId('booking-rated')).textContent).toBe(sentence);
  });

  it('wins over a stray "can rate": a rated booking never offers the button', async () => {
    serve([RATED], { current: { items: [{ bookingId: RATED.id, canRate: true, rating: 5 }] } });
    renderPage();

    expect(await screen.findByTestId('booking-rated')).toHaveTextContent('You rated it 5 stars');
    expect(screen.queryByTestId('booking-rate-button')).not.toBeInTheDocument();
  });
});

describe('bookings that get nothing new', () => {
  it.each([
    ['confirmed', CONFIRMED],
    ['cancelled', CANCELLED],
    ['pending', PENDING],
  ])('shows nothing on a %s booking, whatever the status says about it', async (_name, b) => {
    const qc = newClient();
    // An unfinished booking is never offered, even if an item came back for it.
    serve([b], {
      current: {
        items: [{ bookingId: b.id, canRate: true, rating: null }],
      },
    });
    const first = renderPage(qc);
    const article = await card(b);
    await statusSettled(qc);
    expect(within(article).queryByTestId('booking-rate-button')).not.toBeInTheDocument();
    expect(within(article).queryByTestId('booking-rated')).not.toBeInTheDocument();
    first.unmount();

    serve([b], { current: { items: [{ bookingId: b.id, canRate: false, rating: 3 }] } });
    const qc2 = newClient();
    renderPage(qc2);
    const again = await card(b);
    await statusSettled(qc2);
    expect(within(again).queryByTestId('booking-rated')).not.toBeInTheDocument();
    expect(within(again).queryByTestId('booking-rate-button')).not.toBeInTheDocument();
  });

  it('shows nothing when the listing cannot be rated or the status has no item for the booking', async () => {
    const qc = newClient();
    serve([NOT_LIVE, NO_ITEM], { current: { items: STATUS_ITEMS } });
    renderPage(qc);

    await card(NOT_LIVE);
    await card(NO_ITEM);
    await statusSettled(qc);
    expect(screen.queryByTestId('booking-rate-button')).not.toBeInTheDocument();
    expect(screen.queryByTestId('booking-rated')).not.toBeInTheDocument();
  });
});

describe('when the review status is not there', () => {
  it('shows the bookings as before when the request fails', async () => {
    const qc = newClient();
    serve(ALL, { current: new Error('Network Error') });
    renderPage(qc);

    for (const b of ALL) {
      const article = await card(b);
      expect(cardLink(article, b)).toHaveTextContent(`Trip ${b.ref}`);
    }
    await statusSettled(qc);
    await waitFor(() => expect(qc.getQueryState(['review-status'])?.status).toBe('error'));
    expect(screen.queryByTestId('booking-rate-button')).not.toBeInTheDocument();
    expect(screen.queryByTestId('booking-rated')).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'My Bookings' })).toBeInTheDocument();
  });

  it.each([
    ['an empty list', { items: [] }],
    ['an answer without a list', {}],
  ])('shows nothing new for %s', async (_name, answer) => {
    const qc = newClient();
    serve(ALL, { current: answer as StatusAnswer });
    renderPage(qc);

    for (const b of ALL) await card(b);
    await statusSettled(qc);
    expect(screen.queryByTestId('booking-rate-button')).not.toBeInTheDocument();
    expect(screen.queryByTestId('booking-rated')).not.toBeInTheDocument();
  });

  it('skips a broken entry and still shows the good ones', async () => {
    const broken = { items: [null, { canRate: true, rating: null }, ...STATUS_ITEMS] };
    serve(ALL, { current: broken as unknown as StatusAnswer });
    renderPage();

    expect(await screen.findByTestId('booking-rate-button')).toHaveAttribute('href', `/review/${RATEABLE.ref}`);
    expect(screen.getByTestId('booking-rated')).toHaveTextContent('You rated it 4 stars');
    expect(screen.getAllByTestId('booking-rate-button')).toHaveLength(1);
  });

  it.each([
    ['a visitor who is not signed in', null],
    ['a vendor', { id: 'v1', role: 'VENDOR' as Role }],
    ['an admin', { id: 'a1', role: 'ADMIN' as Role }],
  ])('does not ask for it for %s', async (_name, user) => {
    auth.user = user;
    serve(ALL, { current: { items: STATUS_ITEMS } });
    renderPage();

    for (const b of ALL) await card(b);
    expect(statusCalls()).toBe(0);
    expect(screen.queryByTestId('booking-rate-button')).not.toBeInTheDocument();
    expect(screen.queryByTestId('booking-rated')).not.toBeInTheDocument();
  });
});

describe('the card keeps one link of its own', () => {
  it('puts the button beside the card link, not inside it', async () => {
    serve(ALL, { current: { items: STATUS_ITEMS } });
    renderPage();

    const button = await screen.findByTestId('booking-rate-button');
    const article = await card(RATEABLE);
    const link = cardLink(article, RATEABLE);

    // The button is a link of its own; the nearest anchor is itself.
    expect(button.closest('a')).toBe(button);
    expect(button.closest('a')).not.toBe(link);
    expect(link.contains(button)).toBe(false);
    expect(button.parentElement?.closest('a')).toBeNull();
    // Both live in the same card.
    expect(article.contains(link)).toBe(true);
    expect(article.contains(button)).toBe(true);
    // The card link still opens the booking and still holds the card's content.
    expect(link).toHaveAttribute('href', `/bookings/${RATEABLE.id}`);
    expect(link).toHaveTextContent(`Trip ${RATEABLE.ref}`);
    expect(link).toHaveTextContent(`#${RATEABLE.ref}`);
  });

  it('never nests a link or a button inside a link anywhere on the page', async () => {
    serve(ALL, { current: { items: STATUS_ITEMS } });
    const { container } = renderPage();

    await screen.findByTestId('booking-rate-button');
    await screen.findByTestId('booking-rated');
    expect(container.querySelector('a a, a button, button a, button button')).toBeNull();
    // Every booking still has its link.
    for (const b of ALL) {
      expect(cardLink(await card(b), b)).toBeInTheDocument();
    }
  });
});

describe('opening the page again', () => {
  const NOT_RATED_YET: StatusBody = { items: [{ bookingId: RATEABLE.id, canRate: true, rating: null }] };
  const NOW_RATED: StatusBody = { items: [{ bookingId: RATEABLE.id, canRate: false, rating: 5 }] };

  it('asks for the status again, so a review sent in between shows', async () => {
    const qc = newClient();
    const status: { current: StatusAnswer } = { current: NOT_RATED_YET };
    serve([RATEABLE], status);

    const first = renderPage(qc);
    expect(await screen.findByTestId('booking-rate-button')).toBeInTheDocument();
    expect(statusCalls()).toBe(1);
    expect(qc.getQueryData(['review-status'])).toEqual(NOT_RATED_YET);
    first.unmount();

    // The customer rated the trip on the review page and came back.
    const fresh = later();
    status.current = fresh.promise;
    renderPage(qc);

    // The card is back at once; the old answer is not shown while the new one is on its way.
    await card(RATEABLE);
    await waitFor(() => expect(statusCalls()).toBe(2));
    expect(screen.queryByTestId('booking-rate-button')).not.toBeInTheDocument();
    expect(screen.queryByTestId('booking-rated')).not.toBeInTheDocument();

    await act(async () => {
      fresh.arrive(NOW_RATED);
    });
    expect(await screen.findByTestId('booking-rated')).toHaveTextContent('You rated it 5 stars');
    expect(screen.queryByTestId('booking-rate-button')).not.toBeInTheDocument();
  });

  it('does not fall back to the old answer when the new request fails', async () => {
    const qc = newClient();
    const status: { current: StatusAnswer } = { current: NOT_RATED_YET };
    serve([RATEABLE], status);

    const first = renderPage(qc);
    expect(await screen.findByTestId('booking-rate-button')).toBeInTheDocument();
    first.unmount();

    status.current = new Error('Network Error');
    renderPage(qc);

    const article = await card(RATEABLE);
    await waitFor(() => expect(statusCalls()).toBe(2));
    await waitFor(() => expect(qc.getQueryState(['review-status'])?.status).toBe('error'));
    expect(screen.queryByTestId('booking-rate-button')).not.toBeInTheDocument();
    expect(screen.queryByTestId('booking-rated')).not.toBeInTheDocument();
    // The booking itself is still there and still opens.
    expect(cardLink(article, RATEABLE)).toHaveTextContent(`Trip ${RATEABLE.ref}`);
  });

  it('asks again when the customer comes back to the tab', async () => {
    const qc = newClient();
    const status: { current: StatusAnswer } = { current: NOT_RATED_YET };
    serve([RATEABLE], status);
    renderPage(qc);
    expect(await screen.findByTestId('booking-rate-button')).toBeInTheDocument();
    expect(statusCalls()).toBe(1);

    // Rated in another tab (the email link), then back to this one.
    status.current = NOW_RATED;
    await act(async () => {
      focusManager.setFocused(false);
      focusManager.setFocused(true);
    });

    expect(await screen.findByTestId('booking-rated')).toHaveTextContent('You rated it 5 stars');
    expect(statusCalls()).toBe(2);
    expect(screen.queryByTestId('booking-rate-button')).not.toBeInTheDocument();
  });
});
