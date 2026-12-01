/**
 * Admin → Trending page: server paging, search, status filter, Ended label.
 *
 * The list is fetched per page / search / filter and shows the server's real
 * total; Previous / Next move pages; typing in the search box asks the server
 * after the debounce and resets to page 1; the All / Current / Ended chips
 * reset to page 1; only ended cards carry the "Ended" label; an edit keeps the
 * page; a delete that empties the last page falls back to the previous one.
 */
import { render, screen, within, fireEvent, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const toast = jest.fn();
jest.mock('@/components/toast', () => ({ useToast: () => ({ toast }) }));
jest.mock('@/lib/api-error', () => ({ getApiError: (_e: unknown, fallback: string) => fallback }));
const api = { get: jest.fn(), post: jest.fn(), patch: jest.fn(), delete: jest.fn() };
jest.mock('@/lib/api', () => ({ __esModule: true, default: api }));
// The real layout needs auth + sidebar queries; the page is what is under test.
jest.mock('../../src/app/admin/_components/admin-layout', () => ({
  __esModule: true,
  default: ({ children, title }: { children: React.ReactNode; title: string }) => (
    <div><h1>{title}</h1>{children}</div>
  ),
}));
type PickerProps = { value: string; onChange: (v: string) => void; placeholder?: string };
jest.mock('@/components/date-picker', () => ({
  __esModule: true,
  default: ({ value, onChange, placeholder }: PickerProps) => (
    <input aria-label={placeholder} value={value} onChange={(e) => onChange(e.target.value)} />
  ),
}));
jest.mock('@/components/time-picker', () => ({
  __esModule: true,
  default: ({ value, onChange, placeholder }: PickerProps) => (
    <input aria-label={placeholder} value={value} onChange={(e) => onChange(e.target.value)} />
  ),
}));

import AdminTrendingPage, {
  clampPage, TRENDING_PAGE_SIZE, type TrendingEvent, type TrendingListResponse,
} from '../../src/app/admin/trending/page';

function card(n: number, extra: Partial<TrendingEvent> = {}): TrendingEvent {
  return {
    id: `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`,
    titleEn: `Event ${n}`, titleAr: `فعالية ${n}`,
    description: null, descriptionAr: null, image: null,
    eventDate: null, eventEndDate: null, countryId: null,
    isActive: true, createdAt: '2025-01-01T00:00:00.000Z', isEnded: false,
    ...extra,
  };
}
const range = (from: number, to: number) => Array.from({ length: Math.max(0, to - from + 1) }, (_, i) => from + i);
function pageOf(cards: TrendingEvent[], total: number, page: number, limit = TRENDING_PAGE_SIZE): TrendingListResponse {
  return { data: cards, total, page, limit, totalPages: Math.ceil(total / limit) };
}

/** Answers api.get: the countries list is empty; trending pages come from `handler`. */
function serve(handler: (params: URLSearchParams) => TrendingListResponse) {
  api.get.mockImplementation((url: string) => {
    if (url.startsWith('/admin/settings/countries')) return Promise.resolve({ data: [] });
    return Promise.resolve({ data: handler(new URLSearchParams(url.split('?')[1] ?? '')) });
  });
}
/** A plain table of `total` cards, 20 per page, in id order. */
function serveTable(getTotal: () => number) {
  serve((params) => {
    const total = getTotal();
    const page = Number(params.get('page'));
    const start = (page - 1) * TRENDING_PAGE_SIZE + 1;
    return pageOf(range(start, Math.min(start + TRENDING_PAGE_SIZE - 1, total)).map((n) => card(n)), total, page);
  });
}
const trendingQueries = () =>
  api.get.mock.calls.map((c) => c[0] as string).filter((u) => u.startsWith('/admin/settings/trending'))
    .map((u) => new URLSearchParams(u.split('?')[1] ?? ''));
const lastQuery = () => trendingQueries()[trendingQueries().length - 1];

function renderPage() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(<QueryClientProvider client={qc}><AdminTrendingPage /></QueryClientProvider>);
}
const cards = () => screen.getAllByTestId('trending-card');
const next = () => screen.getByRole('button', { name: 'Next page' });
const prev = () => screen.getByRole('button', { name: 'Previous page' });

describe('Admin trending page — paging', () => {
  test('shows the real total and 20 cards; Next asks the server for page 2', async () => {
    serveTable(() => 43);
    renderPage();

    expect(await screen.findByText('43 trending items')).toBeInTheDocument();
    expect(lastQuery().get('page')).toBe('1');
    expect(lastQuery().get('limit')).toBe('20');
    expect(lastQuery().has('search')).toBe(false);
    expect(lastQuery().has('status')).toBe(false);
    expect(cards()).toHaveLength(20);
    expect(screen.getByTestId('trending-page')).toHaveTextContent('1 / 3');
    expect(screen.getByText('Showing 1–20 of 43')).toBeInTheDocument();
    expect(prev()).toBeDisabled();

    fireEvent.click(next());
    await screen.findByText('Showing 21–40 of 43');
    expect(lastQuery().get('page')).toBe('2');
    expect(screen.getByTestId('trending-page')).toHaveTextContent('2 / 3');
    expect(screen.getByText('Event 21')).toBeInTheDocument();
    expect(prev()).toBeEnabled();

    fireEvent.click(next());
    await screen.findByText('Showing 41–43 of 43');
    expect(cards()).toHaveLength(3);
    expect(next()).toBeDisabled();
  });

  test('no pager for a single page; singular label for one item', async () => {
    serveTable(() => 1);
    renderPage();
    expect(await screen.findByText('1 trending item')).toBeInTheDocument();
    expect(screen.queryByTestId('trending-page')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Next page' })).not.toBeInTheDocument();
  });

  test('clampPage keeps the page unless it is past the last one', () => {
    expect(clampPage(2, 5)).toBe(2);
    expect(clampPage(3, 2)).toBe(2);
    expect(clampPage(1, 0)).toBe(1);
    expect(clampPage(4, 0)).toBe(1);
  });
});

describe('Admin trending page — Ended label, filter and search', () => {
  test('only ended cards carry the Ended label', async () => {
    serve(() => pageOf([card(1, { isEnded: true, eventDate: '2025-01-05T15:00:00.000Z' }), card(2)], 2, 1));
    renderPage();
    await screen.findByText('2 trending items');
    const [ended, current] = cards();
    expect(within(ended).getByText('Ended')).toBeInTheDocument();
    expect(ended).toHaveAttribute('data-ended', 'true');
    expect(within(current).queryByText('Ended')).not.toBeInTheDocument();
    expect(current).not.toHaveAttribute('data-ended');
  });

  test('the Ended chip sends status=ENDED and resets to page 1; All removes the filter', async () => {
    serve((params) => {
      if (params.get('status') === 'ENDED') return pageOf([card(99, { isEnded: true })], 1, 1);
      const page = Number(params.get('page'));
      return pageOf(range((page - 1) * 20 + 1, page * 20).map((n) => card(n)), 43, page);
    });
    renderPage();
    await screen.findByText('43 trending items');
    fireEvent.click(next());
    await screen.findByText('Showing 21–40 of 43');

    const endedChip = screen.getByRole('button', { name: 'Ended' });
    fireEvent.click(endedChip);
    await screen.findByText('1 trending item');
    expect(lastQuery().get('status')).toBe('ENDED');
    expect(lastQuery().get('page')).toBe('1');
    expect(endedChip).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: 'All' })).toHaveAttribute('aria-pressed', 'false');
    expect(within(cards()[0]).getByText('Ended')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'All' }));
    await screen.findByText('43 trending items');
    expect(lastQuery().has('status')).toBe(false);
    expect(lastQuery().get('page')).toBe('1');
  });

  test('typing in the search box asks the server after the debounce and resets to page 1', async () => {
    serve((params) => {
      if (params.get('search') === 'doha') return pageOf([card(7, { titleEn: 'Doha Winter Festival' })], 1, 1);
      const page = Number(params.get('page'));
      return pageOf(range((page - 1) * 20 + 1, page * 20).map((n) => card(n)), 43, page);
    });
    renderPage();
    await screen.findByText('43 trending items');
    fireEvent.click(next());
    await screen.findByText('Showing 21–40 of 43');

    fireEvent.change(screen.getByLabelText('Search trending items by name'), { target: { value: 'doha' } });
    // Nothing is sent before the 300 ms debounce.
    expect(lastQuery().has('search')).toBe(false);
    await screen.findByText('1 trending item');
    expect(lastQuery().get('search')).toBe('doha');
    expect(lastQuery().get('page')).toBe('1');
    expect(screen.getByText('Doha Winter Festival')).toBeInTheDocument();
  });

  test('a search with no match says so without the "first item" button', async () => {
    serve((params) => (params.get('search') ? pageOf([], 0, 1) : pageOf([card(1)], 1, 1)));
    renderPage();
    await screen.findByText('1 trending item');
    fireEvent.change(screen.getByLabelText('Search trending items by name'), { target: { value: 'zzz' } });
    expect(await screen.findByText('No trending items match your search or filter')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Add Your First Item' })).not.toBeInTheDocument();
  });
});

describe('Admin trending page — edit and delete keep the page', () => {
  test('editing a card on page 2 saves it and stays on page 2', async () => {
    serveTable(() => 43);
    api.patch.mockResolvedValue({ data: {} });
    renderPage();
    await screen.findByText('43 trending items');
    fireEvent.click(next());
    await screen.findByText('Showing 21–40 of 43');

    const card21 = cards().find((c) => within(c).queryByText('Event 21'))!;
    fireEvent.click(within(card21).getByRole('button', { name: /edit/i }));
    const title = screen.getByPlaceholderText('Event title') as HTMLInputElement;
    expect(title.value).toBe('Event 21');
    fireEvent.change(title, { target: { value: 'Event 21 renamed' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save Changes' }));

    await waitFor(() => expect(api.patch).toHaveBeenCalledTimes(1));
    expect(api.patch.mock.calls[0][0]).toBe(`/admin/settings/trending/${card(21).id}`);
    expect(api.patch.mock.calls[0][1]).toEqual(expect.objectContaining({ titleEn: 'Event 21 renamed', isActive: true }));
    await waitFor(() => expect(toast).toHaveBeenCalledWith('Trending item updated'));
    // The list is refetched for the same page.
    await waitFor(() => expect(trendingQueries().filter((q) => q.get('page') === '2').length).toBeGreaterThanOrEqual(2));
    expect(lastQuery().get('page')).toBe('2');
    expect(screen.getByTestId('trending-page')).toHaveTextContent('2 / 3');
  });

  test('deleting the only card on the last page falls back to the previous page', async () => {
    let total = 41;
    serveTable(() => total);
    api.delete.mockImplementation(async () => { total = 40; return { data: {} }; });
    renderPage();
    await screen.findByText('41 trending items');
    fireEvent.click(next());
    await screen.findByText('Showing 21–40 of 41');
    fireEvent.click(next());
    await screen.findByText('Showing 41–41 of 41');
    expect(cards()).toHaveLength(1);

    fireEvent.click(within(cards()[0]).getByRole('button', { name: /delete/i }));
    expect(screen.getByText('Delete Trending Item')).toBeInTheDocument();
    const confirmButtons = screen.getAllByRole('button', { name: 'Delete' });
    fireEvent.click(confirmButtons[confirmButtons.length - 1]);

    await waitFor(() => expect(api.delete).toHaveBeenCalledWith(`/admin/settings/trending/${card(41).id}`));
    await screen.findByText('40 trending items');
    await waitFor(() => expect(screen.getByTestId('trending-page')).toHaveTextContent('2 / 2'));
    expect(lastQuery().get('page')).toBe('2');
    expect(screen.getByText('Showing 21–40 of 40')).toBeInTheDocument();
    expect(toast).toHaveBeenCalledWith('Trending item deleted');
  });
});
