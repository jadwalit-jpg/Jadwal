/**
 * The error screen of /payment/*: it was hard-coded English with a 36 px
 * button. The English words are the ones it always showed.
 */
import { act, fireEvent, render, screen } from '@testing-library/react';
import i18n from '@/lib/i18n';
import PaymentError from '../../src/app/payment/error';

afterEach(async () => {
  await act(async () => {
    await i18n.changeLanguage('en');
  });
});

it('keeps its English words and retries', () => {
  const reset = jest.fn();
  render(<PaymentError error={new Error('boom')} reset={reset} />);

  expect(screen.getByRole('heading', { name: 'Payment page error' })).toBeInTheDocument();
  expect(
    screen.getByText(
      'We couldn\'t render this payment page. Your booking and any in-flight payment status are unaffected. Try again, or check "My Bookings" to see the latest state.',
    ),
  ).toBeInTheDocument();
  // Never the raw error.
  expect(screen.queryByText(/boom/)).not.toBeInTheDocument();

  const retry = screen.getByRole('button', { name: 'Try again' });
  expect(retry).toHaveClass('max-sm:min-h-11'); // 44px to tap
  fireEvent.click(retry);
  expect(reset).toHaveBeenCalledTimes(1);
});

it('is in Arabic on an Arabic page', async () => {
  await act(async () => {
    await i18n.changeLanguage('ar');
  });
  render(<PaymentError error={new Error('boom')} reset={jest.fn()} />);

  expect(screen.getByRole('heading', { name: 'تعذّر عرض صفحة الدفع' })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'حاول مرة أخرى' })).toBeInTheDocument();
  expect(document.body.textContent).not.toMatch(/[A-Za-z]{3,}/);
});
