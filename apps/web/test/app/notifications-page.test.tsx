/**
 * /notifications on a phone and in Arabic.
 *
 * The page printed "2 unread", "5m ago", "Load more" and "Showing all 25" in
 * English whatever the language, its two header actions and the row's delete
 * button were smaller than a thumb, and a long word in a stored title pushed
 * the time out of the card.
 *
 * Uses the app's real English and Arabic strings, so a test fails when a key
 * is missing from a locale file.
 */
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import i18n from '@/lib/i18n';

const auth = { user: { id: 'u1', role: 'CUSTOMER' }, loading: false };
jest.mock('@/context/auth-context', () => ({ useAuth: () => auth })); // the signed-in customer
jest.mock('@/components/navbar', () => ({ __esModule: true, default: () => null })); // page body only
jest.mock('@/components/footer', () => ({ __esModule: true, default: () => null })); // page body only
const api = { get: jest.fn(), patch: jest.fn(), delete: jest.fn() };
jest.mock('@/lib/api', () => ({ __esModule: true, default: api })); // no network

import NotificationsPage from '../../src/app/notifications/page';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** A time that far back, plus a second so the rounding cannot fall short. */
function ago(ms: number) {
  return new Date(Date.now() - ms - 1000).toISOString();
}

function notification(id: string, over: Record<string, unknown> = {}) {
  return {
    id,
    type: 'SYSTEM',
    title: `Notice ${id}`,
    message: `Message ${id}`,
    link: null,
    read: true,
    createdAt: '2026-01-15T12:00:00.000Z',
    ...over,
  };
}

const FRESH = notification('fresh', {
  title: 'Payment Successful',
  message: 'Your booking JDWL-ABC123 is confirmed.',
  link: '/bookings/b1',
  read: false,
  createdAt: ago(0),
});
const MINUTES = notification('minutes', { read: false, createdAt: ago(5 * MINUTE) });
const HOURS = notification('hours', { createdAt: ago(3 * HOUR) });
const DAYS = notification('days', { createdAt: ago(2 * DAY) });
const OLD = notification('old');
const ARABIC = notification('arabic', { title: 'كيف كانت تجربتك؟', message: 'قيّم رحلتك الآن.' });
const FIRST_PAGE = [FRESH, MINUTES, HOURS, DAYS, OLD, ARABIC];

/** Answers the list (one page or two) and the unread count. */
function serve(pages: ReturnType<typeof notification>[][], unreadCount: number) {
  const total = pages.reduce((sum, p) => sum + p.length, 0);
  api.get.mockImplementation((url: string, config?: { params?: { page?: number } }) => {
    if (url === '/notifications/unread-count') return Promise.resolve({ data: { unreadCount } });
    if (url === '/notifications') {
      const page = config?.params?.page ?? 1;
      return Promise.resolve({
        data: { data: pages[page - 1] ?? [], total, unreadCount, page, totalPages: pages.length },
      });
    }
    return Promise.reject(new Error(`unexpected request: ${url}`));
  });
}

function renderPage() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <NotificationsPage />
    </QueryClientProvider>,
  );
}

/** The list row that shows this title. */
async function row(title: string) {
  const el = await screen.findByText(title);
  const li = el.closest('li');
  if (!li) throw new Error(`no row for ${title}`);
  return li as HTMLElement;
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

describe('in English, as before', () => {
  it('prints the unread count, the relative times and the labels', async () => {
    serve([FIRST_PAGE], 2);
    renderPage();

    expect(within(await row(FRESH.title)).getByText('Just now')).toBeInTheDocument();
    expect(within(await row(MINUTES.title)).getByText('5m ago')).toBeInTheDocument();
    expect(within(await row(HOURS.title)).getByText('3h ago')).toBeInTheDocument();
    expect(within(await row(DAYS.title)).getByText('2d ago')).toBeInTheDocument();
    expect(within(await row(OLD.title)).getByText('Jan 15')).toBeInTheDocument();
    expect(await screen.findByText('2 unread')).toBeInTheDocument();

    expect(screen.getByRole('button', { name: 'Open: Payment Successful' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Delete notification: Payment Successful' })).toBeInTheDocument();
    // A row with nowhere to go is named by its title alone.
    expect(screen.getByRole('button', { name: OLD.title })).toBeInTheDocument();
  });

  it('loads the next page and then says it showed them all', async () => {
    const many = Array.from({ length: 20 }, (_, i) => notification(`p1-${i}`));
    const rest = Array.from({ length: 5 }, (_, i) => notification(`p2-${i}`));
    serve([many, rest], 0);
    renderPage();

    fireEvent.click(await screen.findByRole('button', { name: 'Load more' }));

    expect(await screen.findByText('Showing all 25')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Load more' })).not.toBeInTheDocument();
  });
});

describe('in Arabic', () => {
  it('prints the unread count, the relative times and the labels in Arabic', async () => {
    await useArabic();
    serve([FIRST_PAGE], 2);
    renderPage();

    expect(within(await row(FRESH.title)).getByText('الآن')).toBeInTheDocument();
    expect(within(await row(MINUTES.title)).getByText('منذ 5 د')).toBeInTheDocument();
    expect(within(await row(HOURS.title)).getByText('منذ 3 س')).toBeInTheDocument();
    expect(within(await row(DAYS.title)).getByText('منذ 2 ي')).toBeInTheDocument();
    // Arabic month name, Western digits like every price on the site.
    expect(within(await row(OLD.title)).getByText('15 يناير')).toBeInTheDocument();
    expect(await screen.findByText('2 غير مقروءة')).toBeInTheDocument();

    expect(screen.getByRole('button', { name: 'تعيين الكل كمقروء' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'مسح الكل' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'فتح: Payment Successful' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'حذف الإشعار: Payment Successful' })).toBeInTheDocument();
  });

  it('labels "load more" and the end of the list in Arabic', async () => {
    await useArabic();
    const many = Array.from({ length: 20 }, (_, i) => notification(`p1-${i}`));
    const rest = Array.from({ length: 5 }, (_, i) => notification(`p2-${i}`));
    serve([many, rest], 0);
    renderPage();

    fireEvent.click(await screen.findByRole('button', { name: 'تحميل المزيد' }));

    expect(await screen.findByText('تم عرض جميع الإشعارات (25)')).toBeInTheDocument();
  });

  it('lays a stored title and message out by their own script, on the page side', async () => {
    await useArabic();
    serve([FIRST_PAGE], 2);
    renderPage();

    // The API stores most texts in English. Inside an RTL row an English
    // sentence would get its full stop on the wrong side ("!Points Earned").
    for (const text of [FRESH.title, FRESH.message, ARABIC.title, ARABIC.message]) {
      const el = await screen.findByText(text);
      expect(el).toHaveAttribute('dir', 'auto');
      expect(el).toHaveClass('text-right');
    }
  });
});

describe('on a phone', () => {
  it('wraps a long word in a stored text instead of pushing the row wider', async () => {
    const LONG = notification('long', {
      title: 'https://maps.example.com/a-very-long-link-with-no-spaces-at-all-in-it',
      message: 'JDWL-0000000000000000000000000000000000000000000000000000',
    });
    serve([[LONG]], 0);
    renderPage();

    expect(await screen.findByText(LONG.title)).toHaveClass('user-text', 'text-left');
    expect(screen.getByText(LONG.message)).toHaveClass('user-text');
  });

  it('gives every action a 44px tap area', async () => {
    const many = Array.from({ length: 20 }, (_, i) => notification(`p1-${i}`, { read: false }));
    serve([many, [notification('p2-0')]], 20);
    renderPage();

    expect(await screen.findByRole('button', { name: 'Mark all read' })).toHaveClass('max-sm:min-h-11');
    expect(screen.getByRole('button', { name: 'Clear all' })).toHaveClass('max-sm:min-h-11');
    expect(screen.getByRole('button', { name: 'Load more' })).toHaveClass('max-sm:min-h-11');
    expect(screen.getByRole('button', { name: 'Delete notification: Notice p1-0' })).toHaveClass('max-sm:size-11');
  });
});
