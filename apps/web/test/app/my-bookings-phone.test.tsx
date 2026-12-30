/**
 * My Bookings as a customer reads it on a phone, in English and Arabic: the
 * count under the title, each card's amount, date and guests follow the page
 * language; the long title wraps on a phone; the filter chips are big enough
 * to tap; an empty filter names the status in the page language.
 *
 * Uses the app's real English and Arabic strings, so a test fails when a key
 * is missing from a locale file.
 */
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import i18n from '@/lib/i18n';

jest.mock('@/context/auth-context', () => ({ useAuth: () => ({ user: { id: 'u1', role: 'CUSTOMER' }, loading: false }) })); // signed-in customer
jest.mock('@/components/navbar', () => ({ __esModule: true, default: () => null })); // page body only
jest.mock('@/components/footer', () => ({ __esModule: true, default: () => null })); // page body only
const api = { get: jest.fn(), post: jest.fn() };
jest.mock('@/lib/api', () => ({ __esModule: true, default: api })); // the bookings come from the test

import MyBookingsPage from '../../src/app/bookings/page';

const LONG_TITLE = `Villa with a private pool, garden majlis and ${'UnbrokenLongWordWithNoSpaces'.repeat(3)}`;

function booking(id: string, ref: string, extra: Record<string, unknown> = {}) {
  return {
    id,
    ref,
    status: 'CONFIRMED',
    guests: 2,
    totalPrice: '1270.00',
    serviceFee: '5.00',
    pointsRedeemed: 0,
    pointsDiscount: '0',
    couponDiscount: '30',
    currencyCode: 'QAR',
    startDatetime: '2026-12-01T16:00:00.000Z',
    endDatetime: '2026-12-01T20:00:00.000Z',
    createdAt: '2026-11-20T10:00:00.000Z',
    activity: {
      titleEn: LONG_TITLE,
      titleAr: 'فيلا مع مسبح خاص ومجلس في الحديقة',
      slug: 'villa-private-pool',
      coverImage: null,
      bookingType: 'HOURLY',
    },
    payment: { status: 'PAID', method: 'CARD', paidAt: '2026-11-20T10:05:00.000Z' },
    ...extra,
  };
}

/** Answers the list request; a status filter the test names comes back empty. */
function serve(bookings: ReturnType<typeof booking>[], emptyStatus?: string) {
  api.get.mockImplementation((url: string, config?: { params?: { status?: string } }) => {
    if (url === '/bookings/my') {
      const data = emptyStatus && config?.params?.status === emptyStatus ? [] : bookings;
      return Promise.resolve({ data: { data, total: data.length, page: 1, limit: 10, totalPages: 1 } });
    }
    if (url === '/customer/review-status') return Promise.resolve({ data: { items: [] } });
    return Promise.reject(new Error(`unexpected request: ${url}`));
  });
}

function renderPage() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MyBookingsPage />
    </QueryClientProvider>,
  );
}

async function card(ref: string) {
  const label = await screen.findByText(`#${ref}`);
  return { label, article: label.closest('article') as HTMLElement };
}

async function useArabic() {
  await act(async () => {
    await i18n.changeLanguage('ar');
  });
}

afterEach(async () => {
  await act(async () => {
    await i18n.changeLanguage('en');
  });
});

describe('My Bookings in English', () => {
  it('keeps the count, amount, date and guests it showed', async () => {
    serve([booking('b1', 'JDWL-ONE01'), booking('b2', 'JDWL-TWO02')]);
    renderPage();
    const { article } = await card('JDWL-ONE01');
    expect(screen.getByText('2 bookings')).toBeInTheDocument();
    // Price + coupon + service fee, two decimals, as before.
    expect(within(article).getByText('QAR 1,305.00')).toBeInTheDocument();
    expect(article).toHaveTextContent('1 Dec 2026');
    expect(article).toHaveTextContent('16:00');
    expect(article).toHaveTextContent('2 guests');
  });

  it('says "1 booking" for one', async () => {
    serve([booking('b1', 'JDWL-ONE01')]);
    renderPage();
    await card('JDWL-ONE01');
    expect(screen.getByText('1 booking')).toBeInTheDocument();
  });

  it('lets a long title wrap on a phone and keeps one line from sm up', async () => {
    serve([booking('b1', 'JDWL-ONE01')]);
    renderPage();
    await card('JDWL-ONE01');
    const title = screen.getByText(LONG_TITLE);
    expect(title).toHaveClass('user-text', 'sm:truncate');
    expect(title).not.toHaveClass('truncate');
  });

  it('gives the filter chips 44 px on a phone and lets them wrap', async () => {
    serve([booking('b1', 'JDWL-ONE01')]);
    renderPage();
    await card('JDWL-ONE01');
    const chip = screen.getByRole('button', { name: 'Cancelled' });
    expect(chip).toHaveClass('max-sm:h-11');
    expect(chip.parentElement).toHaveClass('max-sm:flex-wrap');
  });
});

describe('My Bookings in Arabic', () => {
  it('prints the count, money, date and guests in Arabic with Western digits', async () => {
    await useArabic();
    serve([booking('b1', 'JDWL-ONE01'), booking('b2', 'JDWL-TWO02'), booking('b3', 'JDWL-THR03')]);
    renderPage();
    const { article, label } = await card('JDWL-ONE01');
    expect(screen.getByText('3 حجوزات')).toBeInTheDocument();
    expect(within(article).getByText('1,305.00 ر.ق')).toBeInTheDocument();
    expect(article).toHaveTextContent('1 ديسمبر 2026');
    expect(article).toHaveTextContent('ضيفان');
    expect(article).not.toHaveTextContent('QAR');
    expect(article.textContent).not.toMatch(/[\u0660-\u0669]/); // no Arabic-Indic digits
    // The Latin reference keeps "#" in front of it, and is named in Arabic.
    expect(label).toHaveAttribute('dir', 'ltr');
    expect(label).toHaveAttribute('aria-label', 'رقم الحجز');
  });

  it('names the status of an empty filter in Arabic', async () => {
    await useArabic();
    serve([booking('b1', 'JDWL-ONE01')], 'CANCELLED');
    renderPage();
    await card('JDWL-ONE01');
    fireEvent.click(screen.getByRole('button', { name: 'ملغي' }));
    expect(await screen.findByText('لا توجد حجوزات بحالة «ملغي»')).toBeInTheDocument();
    expect(document.body).not.toHaveTextContent(/cancelled/i);
  });
});

describe('My Bookings empty filter in English', () => {
  it('reads as before', async () => {
    serve([booking('b1', 'JDWL-ONE01')], 'CANCELLED');
    renderPage();
    await card('JDWL-ONE01');
    fireEvent.click(screen.getByRole('button', { name: 'Cancelled' }));
    expect(await screen.findByText('No cancelled bookings')).toBeInTheDocument();
  });
});
