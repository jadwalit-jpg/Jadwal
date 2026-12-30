/**
 * /bookings/[id] as a customer reads it on a phone, in English and Arabic.
 *
 * - Money, dates and counts follow the page language (Arabic: the Arabic
 *   currency name after the number, Arabic month names, Western digits).
 * - A map link pasted as the listing address shows as a short "Open in Google
 *   Maps" link, never as raw text that makes the page wider than the screen.
 * - The booking reference and the phone number keep their order in Arabic.
 *
 * Uses the app's real English and Arabic strings, so a test fails when a key
 * is missing from a locale file.
 */
import { act, render, screen, within } from '@testing-library/react';
import i18n from '@/lib/i18n';

const BOOKING_ID = 'b0a3c6ab-7c0e-4a51-9e26-3c0d6f3c1f11';
const MAPS_LINK = 'https://maps.app.goo.gl/AbCdEfGhIjKlMnOp9?g_st=ic&entry=phone-layout-check-with-a-long-tail';

const router = { push: jest.fn(), replace: jest.fn(), back: jest.fn(), refresh: jest.fn() };
jest.mock('next/navigation', () => ({ // the page's route
  useParams: () => ({ id: BOOKING_ID }),
  useRouter: () => router,
  usePathname: () => `/bookings/${BOOKING_ID}`,
  useSearchParams: () => new URLSearchParams(),
}));
const bookingQuery = jest.fn();
jest.mock('@tanstack/react-query', () => ({ // the booking comes from the test, not the network
  useQuery: (...args: unknown[]) => bookingQuery(...args),
  useQueryClient: () => ({ invalidateQueries: jest.fn().mockResolvedValue(undefined) }),
}));
jest.mock('@/lib/api', () => ({ __esModule: true, default: { get: jest.fn(), post: jest.fn(), delete: jest.fn() } })); // no requests
jest.mock('@/lib/fb-pixel', () => ({ fbTrack: jest.fn() })); // no tracking
jest.mock('@/lib/gtag', () => ({ GA4_MEASUREMENT_ID: '' })); // no tracking
jest.mock('@/components/navbar', () => ({ __esModule: true, default: () => null })); // page body only
jest.mock('@/components/footer', () => ({ __esModule: true, default: () => null })); // page body only
jest.mock('@/components/booking-email-otp-modal', () => ({ BookingEmailOtpModal: () => null })); // not under test
jest.mock('@/components/toast', () => ({ useToast: () => ({ toast: jest.fn() }) })); // not under test

import BookingDetailPage from '../../src/app/bookings/[id]/page';

function booking(extra: Record<string, unknown> = {}, activity: Record<string, unknown> = {}) {
  return {
    id: BOOKING_ID,
    ref: 'JDWL-PHONE1',
    status: 'COMPLETED',
    activityId: 'act-1',
    startDatetime: '2026-12-20T14:00:00.000Z',
    endDatetime: '2026-12-21T11:00:00.000Z',
    guests: 2,
    totalPrice: '1270',
    serviceFee: '5',
    currencyCode: 'QAR',
    couponDiscount: '30',
    couponCode: 'WINTER-10',
    pointsRedeemed: 0,
    pointsDiscount: '0',
    reservedUntil: null,
    emailOtpVerifiedAt: '2026-12-01T10:00:00.000Z',
    createdAt: '2026-12-01T10:00:00.000Z',
    bookingPhone: '+97455555555',
    selectedExtras: [{ name: 'Private chef dinner', nameAr: 'عشاء مع طاهٍ خاص', price: 50, qty: 2, perPerson: true }],
    activity: {
      titleEn: 'Villa with a private pool', titleAr: 'فيلا مع مسبح خاص', slug: 'villa-private-pool',
      bookingType: 'DAILY', locationAddress: 'Sealine, Qatar', coverImage: null,
      country: { currencyCode: 'QAR' },
      ...activity,
    },
    payment: { id: 'pay-1', amount: '1275', method: 'CARD', paidAt: '2026-12-01T10:05:00.000Z', status: 'SUCCESS' },
    ...extra,
  };
}

function renderWith(data: ReturnType<typeof booking>) {
  bookingQuery.mockReturnValue({ data, isLoading: false, isError: false });
  return render(<BookingDetailPage />);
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

describe('/bookings/[id] in English', () => {
  it('keeps the amounts, dates and wording it had', () => {
    renderWith(booking());
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Booked #JDWL-PHONE1');
    expect(screen.getByText('QAR 1,300.00')).toBeInTheDocument(); // subtotal: price + coupon
    expect(screen.getByText('− QAR 30.00')).toBeInTheDocument();
    expect(screen.getByText('QAR 5.00')).toBeInTheDocument();
    expect(screen.getByText('QAR 1,275.00')).toBeInTheDocument(); // you paid
    expect(screen.getByText('20 Dec 2026')).toBeInTheDocument();
    expect(screen.getByText('21 Dec 2026')).toBeInTheDocument();
    expect(screen.getByText('2 guests')).toBeInTheDocument();
    const addons = screen.getByTestId('booking-addons-summary');
    expect(addons).toHaveTextContent('Private chef dinner · 50 × 2 guests');
    expect(addons).toHaveTextContent('QAR 100.00');
  });

  it('wraps a long add-on line on a phone and keeps it on one line from 640 px up', () => {
    renderWith(booking());
    const line = screen.getByText('Private chef dinner · 50 × 2 guests');
    expect(line).toHaveClass('user-text'); // phones: the "× guests" part is never cut off
    expect(line).toHaveClass('sm:truncate'); // wider screens: one line with an ellipsis, as before
    expect(line).not.toHaveClass('truncate');
  });

  it('shows a typed address as text, with no link', () => {
    renderWith(booking());
    expect(screen.getByText('Sealine, Qatar')).toBeInTheDocument();
    expect(screen.queryByTestId('booking-address-link')).not.toBeInTheDocument();
  });

  it('shows the booked hours of an hourly booking in words', () => {
    renderWith(booking(
      { startDatetime: '2026-12-20T14:00:00.000Z', endDatetime: '2026-12-20T16:00:00.000Z' },
      { bookingType: 'HOURLY' },
    ));
    expect(screen.getByText('14:00 — 16:00')).toBeInTheDocument();
    expect(screen.getByText('2 hours')).toBeInTheDocument();
  });
});

describe('/bookings/[id] address', () => {
  it('turns a pasted Google Maps link into a short link and never prints it', () => {
    renderWith(booking({}, { locationAddress: MAPS_LINK }));
    const link = screen.getByTestId('booking-address-link');
    expect(link).toHaveTextContent('Open in Google Maps');
    expect(link).toHaveAttribute('href', MAPS_LINK);
    expect(link).toHaveAttribute('target', '_blank');
    expect(link).toHaveAttribute('rel', 'noopener noreferrer');
    expect(link).toHaveClass('min-h-11'); // 44 px to tap
    expect(document.body).not.toHaveTextContent('maps.app.goo.gl');
  });

  it('keeps the words typed next to a link, and wraps them', () => {
    renderWith(booking({}, { locationAddress: `Gate 3, Al Khor ${MAPS_LINK}` }));
    expect(screen.getByText('Gate 3, Al Khor')).toHaveClass('user-text');
    expect(screen.getByTestId('booking-address-link')).toHaveAttribute('href', MAPS_LINK);
    expect(document.body).not.toHaveTextContent('maps.app.goo.gl');
  });

  it('names a link that is not Google Maps plainly', () => {
    renderWith(booking({}, { locationAddress: 'https://example.com/where-we-are' }));
    expect(screen.getByTestId('booking-address-link')).toHaveTextContent('Open the map link');
  });

  it('leaves a bare coordinate pair as typed: this page has no map to show instead', () => {
    renderWith(booking({}, { locationAddress: '25.2973927, 51.5500061' }));
    expect(screen.getByText('25.2973927, 51.5500061')).toBeInTheDocument();
    expect(screen.queryByTestId('booking-address-link')).not.toBeInTheDocument();
  });

  it('shows no location row when the listing has no address', () => {
    renderWith(booking({}, { locationAddress: null }));
    expect(screen.queryByText('Location')).not.toBeInTheDocument();
  });
});

describe('/bookings/[id] in Arabic', () => {
  it('prints money with the Arabic currency name after the number', async () => {
    await useArabic();
    renderWith(booking());
    expect(screen.getByText('1,300.00 ر.ق')).toBeInTheDocument();
    expect(screen.getByText('− 30.00 ر.ق')).toBeInTheDocument();
    expect(screen.getByText('5.00 ر.ق')).toBeInTheDocument();
    expect(screen.getByText('1,275.00 ر.ق')).toBeInTheDocument();
    expect(screen.getByTestId('booking-addons-summary')).toHaveTextContent('100.00 ر.ق');
    expect(document.body).not.toHaveTextContent('QAR');
  });

  it('prints dates with Arabic month names and Western digits', async () => {
    await useArabic();
    renderWith(booking());
    expect(screen.getByText('20 ديسمبر 2026')).toBeInTheDocument();
    expect(screen.getByText('21 ديسمبر 2026')).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/[\u0660-\u0669]/); // no Arabic-Indic digits
  });

  it('counts guests and hours with the Arabic plural forms', async () => {
    await useArabic();
    renderWith(booking(
      { startDatetime: '2026-12-20T14:00:00.000Z', endDatetime: '2026-12-20T16:00:00.000Z' },
      { bookingType: 'HOURLY' },
    ));
    expect(screen.getByText('ضيفان')).toBeInTheDocument(); // 2 guests
    expect(screen.getByText('ساعتان')).toBeInTheDocument(); // 2 hours
    expect(screen.getByTestId('booking-addons-summary')).toHaveTextContent('عشاء مع طاهٍ خاص · 50 × ضيفان');
  });

  it('keeps "#" in front of the reference and "+" in front of the phone number', async () => {
    await useArabic();
    renderWith(booking());
    const heading = screen.getByRole('heading', { level: 1 });
    const ref = within(heading).getByText('#JDWL-PHONE1');
    expect(ref.tagName).toBe('BDI');
    expect(ref).toHaveAttribute('dir', 'ltr');
    const phone = screen.getByText('+97455555555');
    expect(phone.tagName).toBe('BDI');
    expect(phone).toHaveAttribute('dir', 'ltr');
    expect(within(screen.getByText('الكوبون', { exact: false })).getByText('WINTER-10')).toHaveAttribute('dir', 'ltr');
  });

  it('lets an English address keep its own order on the Arabic page', async () => {
    await useArabic();
    renderWith(booking({}, { locationAddress: '25 Al Waab Street.' }));
    // The address is one field for both languages: its own letters set its direction.
    expect(screen.getByText('25 Al Waab Street.')).toHaveAttribute('dir', 'auto');
  });

  it('labels the map link in Arabic', async () => {
    await useArabic();
    renderWith(booking({}, { locationAddress: MAPS_LINK }));
    expect(screen.getByTestId('booking-address-link')).toHaveTextContent('افتح في خرائط Google');
  });

  it('says the refund banner amount in the page language', async () => {
    await useArabic();
    renderWith(booking({
      status: 'CANCELLED',
      payment: { id: 'pay-1', amount: '1275', method: 'CARD', paidAt: null, status: 'REFUNDED', refundAmount: '1275', refundedAt: '2026-12-02T00:00:00.000Z', refundMethod: 'BANK_TRANSFER' },
    }));
    expect(screen.getByText('تم رد المبلغ خارج الموقع: 1,275 ر.ق عن طريق تحويل بنكي بتاريخ 2 ديسمبر 2026')).toBeInTheDocument();
  });

  it('opens the Arabic listing from "Book again"', async () => {
    await useArabic();
    renderWith(booking({ status: 'CANCELLED', payment: null }));
    screen.getByRole('button', { name: i18n.t('booking.bookAgain') }).click();
    expect(router.push).toHaveBeenCalledWith('/ar/activity/villa-private-pool');
  });
});
