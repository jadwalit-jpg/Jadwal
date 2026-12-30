/**
 * The 404 page, the route error page and the maintenance page in Arabic and
 * on a phone. The 404 page and the maintenance page were fixed English; the
 * "Go home" links left the Arabic site; the buttons were 36 to 40 px tall.
 *
 * Uses the app's real English and Arabic strings.
 */
import { act, render, screen } from '@testing-library/react';
import i18n from '@/lib/i18n';

let mockLang: 'en' | 'ar' = 'en';
// The real reader needs a request (next/headers); the language is set per test.
jest.mock('@/lib/lang-cookie.server', () => ({ readLangServer: () => Promise.resolve(mockLang) })); // no request here

import NotFound, { metadata as notFoundMetadata } from '../../src/app/not-found';
import MaintenancePage, { metadata as maintenanceMetadata } from '../../src/app/maintenance/page';
import RootError from '../../src/app/error';

afterEach(async () => {
  mockLang = 'en';
  await act(async () => {
    await i18n.changeLanguage('en');
  });
});

describe('404 page', () => {
  it('English: the same words and link as before', async () => {
    render(await NotFound());
    expect(screen.getByRole('heading', { level: 1, name: '404' })).toBeInTheDocument();
    expect(screen.getByText('Page not found')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Go home' })).toHaveAttribute('href', '/');
  });

  it('Arabic: Arabic text, and the link goes to the Arabic home page', async () => {
    mockLang = 'ar';
    render(await NotFound());
    expect(screen.getByText('الصفحة غير موجودة')).toBeInTheDocument();
    const home = screen.getByRole('link', { name: 'العودة للرئيسية' });
    expect(home).toHaveAttribute('href', '/ar');
    // 44px tall on customer phones.
    expect(home).toHaveClass('cphone:min-h-11');
  });

  it('is still kept out of search results', () => {
    expect(notFoundMetadata).toEqual({ robots: { index: false, follow: false } });
  });
});

describe('route error page', () => {
  const error = Object.assign(new Error('boom'), { digest: '1234567890' });

  it('English: same text; both actions are 44px tall on customer phones', () => {
    const reset = jest.fn();
    render(<RootError error={error} reset={reset} />);
    expect(screen.getByRole('heading', { level: 1, name: 'Something went wrong' })).toBeInTheDocument();
    const retry = screen.getByRole('button', { name: 'Try again' });
    const home = screen.getByRole('link', { name: 'Go home' });
    expect(retry).toHaveClass('cphone:min-h-11');
    expect(home).toHaveClass('cphone:min-h-11');
    expect(home).toHaveAttribute('href', '/');
    retry.click();
    expect(reset).toHaveBeenCalledTimes(1);
  });

  it('Arabic: "Go home" stays on the Arabic site', async () => {
    await act(async () => {
      await i18n.changeLanguage('ar');
    });
    render(<RootError error={error} reset={jest.fn()} />);
    expect(screen.getByRole('link', { name: 'العودة للرئيسية' })).toHaveAttribute('href', '/ar');
  });
});

describe('maintenance page', () => {
  it('English: "COMING SOON" in letters, and a line can only break between the two words', async () => {
    const { container } = render(await MaintenancePage());
    const title = screen.getByRole('heading', { level: 1, name: 'Coming Soon' });
    const words = Array.from(title.querySelectorAll(':scope > span.whitespace-nowrap'));
    expect(words.map((w) => w.textContent)).toEqual(['COMING', 'SOON']);
    // Ten bouncing letters, as before.
    expect(container.querySelectorAll('h1 .animate-bounce')).toHaveLength(10);
  });

  it('Arabic: one joined word, no letter spacing', async () => {
    mockLang = 'ar';
    render(await MaintenancePage());
    const title = screen.getByRole('heading', { level: 1, name: 'قريباً' });
    expect(title).toHaveTextContent('قريباً');
    expect(title.className).not.toContain('tracking-');
    expect(title.querySelectorAll('span')).toHaveLength(0);
  });

  it('its metadata is unchanged', () => {
    expect(maintenanceMetadata.title).toBe('AL Jadwal — Coming Soon');
    expect(maintenanceMetadata.robots).toEqual({ index: false, follow: false });
  });
});
