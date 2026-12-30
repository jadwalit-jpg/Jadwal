/**
 * The error screen of /bookings/*: it was hard-coded English with a 36 px
 * button. The English words are the ones it always showed.
 */
import { act, fireEvent, render, screen } from '@testing-library/react';
import i18n from '@/lib/i18n';
import BookingsError from '../../src/app/bookings/error';

afterEach(async () => {
  await act(async () => {
    await i18n.changeLanguage('en');
  });
});

it('keeps its English words and retries', () => {
  const reset = jest.fn();
  render(<BookingsError error={new Error('boom')} reset={reset} />);

  expect(screen.getByRole('heading', { name: 'Bookings section error' })).toBeInTheDocument();
  expect(
    screen.getByText(
      'We hit an unexpected error loading this booking page. Try again, or refresh the browser if the problem persists.',
    ),
  ).toBeInTheDocument();
  // Never the raw error.
  expect(screen.queryByText(/boom/)).not.toBeInTheDocument();

  const retry = screen.getByRole('button', { name: 'Try again' });
  expect(retry).toHaveClass('max-sm:min-h-11'); // 44px to tap
  fireEvent.click(retry);
  expect(reset).toHaveBeenCalledTimes(1);
});

it('offers the retry in Arabic', async () => {
  await act(async () => {
    await i18n.changeLanguage('ar');
  });
  render(<BookingsError error={new Error('boom')} reset={jest.fn()} />);

  expect(screen.getByRole('button', { name: 'حاول مرة أخرى' })).toBeInTheDocument();
});
