/**
 * The error screen of /account/* (change password): it was hard-coded English
 * with a 36 px button. The English words are the ones it always showed.
 */
import { act, fireEvent, render, screen } from '@testing-library/react';
import i18n from '@/lib/i18n';
import AccountError from '../../src/app/account/error';

afterEach(async () => {
  await act(async () => {
    await i18n.changeLanguage('en');
  });
});

it('keeps its English words and retries', () => {
  const reset = jest.fn();
  render(<AccountError error={new Error('boom')} reset={reset} />);

  expect(screen.getByRole('heading', { name: 'Account section error' })).toBeInTheDocument();
  expect(
    screen.getByText(
      'We hit an unexpected error loading this account page. Try again, or refresh the browser if the problem persists.',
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
  render(<AccountError error={new Error('boom')} reset={jest.fn()} />);

  expect(screen.getByRole('button', { name: 'حاول مرة أخرى' })).toBeInTheDocument();
});
