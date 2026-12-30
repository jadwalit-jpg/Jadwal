/**
 * The last-resort crash page (app/global-error.tsx) replaces the whole
 * document, providers included. It was fixed English: <html lang="en"> with no
 * dir, "Something went wrong", "Try again", whatever language the visitor was
 * reading. It now takes the page's language from the address (or, on a page
 * with no /ar address, from the saved choice).
 */
import { act } from '@testing-library/react';
import { createRoot, type Root } from 'react-dom/client';
import en from '@/locales/en.json';
import ar from '@/locales/ar.json';
import GlobalError from '../../src/app/global-error';

let root: Root | null = null;

/** Rendered into the document itself, as Next does: the page is an <html>. */
async function show(path: string, cookie = '') {
  window.history.pushState({}, '', path);
  document.cookie = `jadwal_lang=${cookie}; path=/${cookie ? '' : '; max-age=0'}`;
  const reset = jest.fn();
  root = createRoot(document);
  await act(async () => {
    root!.render(<GlobalError error={new Error('boom')} reset={reset} />);
  });
  return reset;
}

afterEach(async () => {
  await act(async () => {
    root?.unmount();
  });
  root = null;
  document.cookie = 'jadwal_lang=; path=/; max-age=0';
  window.history.pushState({}, '', '/');
});

describe('global error page', () => {
  it('English address: English, left to right, as before', async () => {
    await show('/explore');
    expect(document.documentElement).toHaveAttribute('lang', 'en');
    expect(document.documentElement).toHaveAttribute('dir', 'ltr');
    expect(document.querySelector('h2')).toHaveTextContent('Something went wrong');
    expect(document.querySelector('button')).toHaveTextContent('Try again');
  });

  it('/ar address: Arabic, right to left', async () => {
    const reset = await show('/ar/activity/desert-safari');
    expect(document.documentElement).toHaveAttribute('lang', 'ar');
    expect(document.documentElement).toHaveAttribute('dir', 'rtl');
    expect(document.querySelector('h2')).toHaveTextContent('حدث خطأ ما');
    const button = document.querySelector('button') as HTMLButtonElement;
    expect(button).toHaveTextContent('حاول مرة أخرى');
    // 44px on phones.
    expect(button).toHaveClass('max-sm:min-h-11');
    await act(async () => {
      button.click();
    });
    expect(reset).toHaveBeenCalledTimes(1);
  });

  it('a page with no /ar address follows the saved language', async () => {
    await show('/bookings', 'ar');
    expect(document.documentElement).toHaveAttribute('lang', 'ar');
    expect(document.querySelector('h2')).toHaveTextContent('حدث خطأ ما');
  });

  it('the saved language does not override an English public address', async () => {
    await show('/explore', 'ar');
    expect(document.documentElement).toHaveAttribute('lang', 'en');
  });

  it('says the same words as the translated error page', async () => {
    // The page cannot use i18n, so its two sentences are written in the file;
    // this keeps them equal to the locale files.
    await show('/');
    expect(document.querySelector('h2')).toHaveTextContent(en.error.title);
    expect(document.querySelector('button')).toHaveTextContent(en.error.tryAgain);
    await act(async () => {
      root?.unmount();
    });
    await show('/ar');
    expect(document.querySelector('h2')).toHaveTextContent(ar.error.title);
    expect(document.querySelector('button')).toHaveTextContent(ar.error.tryAgain);
  });
});
