/**
 * The root error boundary's crash screen was fixed English (heading, sentence,
 * two buttons) on Arabic pages. It sits outside I18nProvider and is a class,
 * so it reads the i18n singleton. Uses the app's real strings.
 */
import { act, fireEvent, render, screen } from '@testing-library/react';
import i18n from '@/lib/i18n';
import { ErrorBoundary } from '@/components/error-boundary';

let broken = true;
/** Requests the boundary made: [address, options]. */
let sent: Array<[string, RequestInit]> = [];
function Page() {
  if (broken) throw new Error('render failed');
  return <p>page content</p>;
}

beforeEach(() => {
  broken = true;
  // React prints the caught error; the boundary's report has no server here.
  jest.spyOn(console, 'error').mockImplementation(() => {});
  sent = [];
  (globalThis as { fetch?: unknown }).fetch = (url: string, init: RequestInit) => {
    sent.push([url, init]);
    return Promise.resolve({ ok: true });
  };
});

afterEach(async () => {
  delete (globalThis as { fetch?: unknown }).fetch;
  await act(async () => {
    await i18n.changeLanguage('en');
  });
});

describe('<ErrorBoundary /> crash screen', () => {
  it('English: the same words as before', () => {
    render(
      <ErrorBoundary>
        <Page />
      </ErrorBoundary>,
    );
    expect(screen.getByRole('heading', { level: 1, name: 'Something went wrong' })).toBeInTheDocument();
    expect(
      screen.getByText(
        'We hit an unexpected error and have logged it for review. You can try again or reload the page.',
      ),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Reload page' })).toBeInTheDocument();
  });

  it('Arabic: heading, sentence and both buttons are Arabic', async () => {
    await act(async () => {
      await i18n.changeLanguage('ar');
    });
    const { container } = render(
      <ErrorBoundary>
        <Page />
      </ErrorBoundary>,
    );
    expect(screen.getByRole('heading', { level: 1, name: 'حدث خطأ ما' })).toBeInTheDocument();
    expect(
      screen.getByText('حدث خطأ غير متوقع وتم تسجيله للمراجعة. يمكنك المحاولة مرة أخرى أو إعادة تحميل الصفحة.'),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'حاول مرة أخرى' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'إعادة تحميل الصفحة' })).toBeInTheDocument();
    expect(container.textContent).not.toMatch(/[A-Za-z]/);
  });

  it('both buttons are 44px tall on phones, and "Try again" still shows the page again', () => {
    render(
      <ErrorBoundary>
        <Page />
      </ErrorBoundary>,
    );
    const retry = screen.getByRole('button', { name: 'Try again' });
    expect(retry).toHaveClass('max-sm:min-h-11');
    expect(screen.getByRole('button', { name: 'Reload page' })).toHaveClass('max-sm:min-h-11');
    broken = false;
    fireEvent.click(retry);
    expect(screen.getByText('page content')).toBeInTheDocument();
  });

  it('still reports the error, without the query string', () => {
    window.history.pushState({}, '', '/explore?code=secret');
    render(
      <ErrorBoundary>
        <Page />
      </ErrorBoundary>,
    );
    expect(sent).toHaveLength(1);
    const [url, init] = sent[0];
    expect(url).toBe('/api/log/client-error');
    const body = JSON.parse(String(init.body));
    expect(body.message).toBe('render failed');
    expect(body.url).not.toContain('secret');
    window.history.pushState({}, '', '/');
  });

  it('a custom fallback is still used as it is', () => {
    render(
      <ErrorBoundary fallback={<p>custom fallback</p>}>
        <Page />
      </ErrorBoundary>,
    );
    expect(screen.getByText('custom fallback')).toBeInTheDocument();
  });
});
