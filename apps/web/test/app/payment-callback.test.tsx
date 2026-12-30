/**
 * /payment/callback on a phone and on an Arabic page.
 *
 * The failed state prints the reason the API puts in ?error=, which is an
 * English sentence: an Arabic page now shows Arabic for it. English pages
 * print the same text as before. The links are 44px to tap and the card has
 * room for its text at 320px.
 *
 * The page only shows a status. What it polls and where it sends the customer
 * is not part of this change and is not exercised here.
 */
import { act, render, screen } from '@testing-library/react';
import i18n from '@/lib/i18n';

let search = '';
jest.mock('next/navigation', () => ({ // the address of the page comes from the test
  useSearchParams: () => new URLSearchParams(search),
  useRouter: () => ({ push: jest.fn(), replace: jest.fn(), back: jest.fn(), refresh: jest.fn() }),
}));
jest.mock('@tanstack/react-query', () => ({ // no network in a unit test
  useQuery: () => ({ data: undefined }),
  useQueryClient: () => ({ invalidateQueries: jest.fn() }),
}));
jest.mock('@/lib/api', () => ({ __esModule: true, default: { get: jest.fn() } })); // no network in a unit test

import PaymentCallbackPage from '../../src/app/payment/callback/page';

const failedWith = (error?: string) =>
  `status=failed&bookingId=b-1${error === undefined ? '' : `&error=${encodeURIComponent(error)}`}`;

async function setLanguage(lang: 'en' | 'ar') {
  await act(async () => {
    await i18n.changeLanguage(lang);
  });
}

/** The paragraph under the "Payment Failed" title. */
const reason = () => screen.getByRole('heading', { level: 1 }).nextElementSibling as HTMLElement;

const REFUND = 'This booking was cancelled before payment completed. Your payment will be refunded.';

afterEach(async () => {
  await setLanguage('en');
});

describe('/payment/callback failed state', () => {
  it('English: prints the reason from the API as before', () => {
    search = failedWith('Insufficient funds. Please try a different card.');
    render(<PaymentCallbackPage />);
    expect(screen.getByRole('heading', { name: 'Payment Failed' })).toBeInTheDocument();
    expect(reason()).toHaveTextContent('Insufficient funds. Please try a different card.');
  });

  it('English: no reason gives the general text; a long one is still cut at 200 characters', () => {
    search = failedWith();
    const first = render(<PaymentCallbackPage />);
    expect(reason()).toHaveTextContent('Your payment could not be processed. Please try again.');
    first.unmount();

    search = failedWith('x'.repeat(300));
    render(<PaymentCallbackPage />);
    expect(reason().textContent).toBe(`${'x'.repeat(200)}…`);
  });

  it('Arabic: a known reason is shown in Arabic, never the English sentence', async () => {
    await setLanguage('ar');
    for (const sentence of [REFUND, 'Insufficient funds. Please try a different card.', 'Payment could not be verified']) {
      search = failedWith(sentence);
      const { unmount } = render(<PaymentCallbackPage />);
      expect(screen.getByRole('heading', { name: 'فشل الدفع' })).toBeInTheDocument();
      expect(reason().textContent).toMatch(/[\u0600-\u06FF]/);
      expect(reason().textContent).not.toMatch(/[A-Za-z]{3,}/);
      unmount();
    }
  });

  it('Arabic: the plain "Payment failed" and a text nobody listed give the general Arabic text', async () => {
    await setLanguage('ar');
    for (const sentence of ['Payment failed', 'Payment could not be processed. Please try again.', 'Something a visitor typed']) {
      search = failedWith(sentence);
      const { unmount } = render(<PaymentCallbackPage />);
      expect(reason()).toHaveTextContent('لم يتم معالجة الدفع. حاول مرة أخرى.');
      unmount();
    }
  });

  it('a long word in the reason wraps instead of leaving the card', () => {
    search = failedWith('https://example.com/' + 'a'.repeat(120));
    render(<PaymentCallbackPage />);
    expect(reason()).toHaveClass('user-text');
  });

  it('the links are 44px on a phone and go where they went', () => {
    search = failedWith('Payment failed');
    render(<PaymentCallbackPage />);
    const retry = screen.getByRole('link', { name: 'Try Again' });
    expect(retry).toHaveAttribute('href', '/bookings/b-1');
    expect(retry).toHaveClass('min-h-11');
    const back = screen.getByRole('link', { name: 'Back to My Bookings' });
    expect(back).toHaveAttribute('href', '/bookings');
    // A 44px row on a phone, the plain text link it was from sm up.
    expect(back).toHaveClass('min-h-11', 'flex', 'sm:block', 'sm:min-h-0');
  });
});

describe('/payment/callback other states', () => {
  it('checking: both actions are there and 44px', () => {
    search = 'status=checking';
    render(<PaymentCallbackPage />);
    expect(screen.getByTestId('payment-checking')).toBeInTheDocument();
    const bookings = screen.getByRole('link', { name: 'Back to My Bookings' });
    expect(bookings).toHaveAttribute('href', '/bookings');
    expect(bookings).toHaveClass('min-h-11');
    expect(screen.getByTestId('payment-checking-whatsapp')).toHaveClass('py-3');
  });

  it('success: the booking link is 44px', () => {
    search = 'status=success&bookingId=b-9';
    render(<PaymentCallbackPage />);
    expect(screen.getByRole('heading', { name: 'Payment Successful' })).toBeInTheDocument();
    const view = screen.getByRole('link', { name: 'View Booking' });
    expect(view).toHaveAttribute('href', '/bookings/b-9');
    expect(view).toHaveClass('min-h-11');
  });

  it('the card and the page have phone padding and keep their padding from sm up', () => {
    search = 'status=checking';
    render(<PaymentCallbackPage />);
    const card = screen.getByTestId('payment-checking').parentElement as HTMLElement;
    expect(card).toHaveClass('p-6', 'sm:p-10', 'max-w-md', 'w-full');
    expect(card.parentElement).toHaveClass('p-4', 'sm:p-6');
  });
});
