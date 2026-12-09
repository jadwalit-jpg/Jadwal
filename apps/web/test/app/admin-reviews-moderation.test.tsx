/**
 * Admin → Reviews: the "Pending comments" filter with its count, and the
 * Approve / Hide buttons on a customer's comment.
 *
 * A comment is shown as plain text (never a link, never HTML) with its state
 * and what the server flagged in it. Approve and Hide send the decision, then
 * the list and the waiting count are loaded again. Reviews with no comment
 * keep the plain row. Search, paging and delete work as before.
 */
import { render, screen, within, fireEvent, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import en from '../../src/locales/en.json';

// The real English strings, so a test fails when a key is missing from the locale file.
jest.mock('react-i18next', () => {
  const strings = jest.requireActual('../../src/locales/en.json');
  const lookup = (key: string): unknown =>
    key.split('.').reduce<unknown>((node, part) => (node && typeof node === 'object' ? (node as Record<string, unknown>)[part] : undefined), strings);
  return {
    useTranslation: () => ({
      t: (key: string) => {
        const found = lookup(key);
        return typeof found === 'string' ? found : key;
      },
      i18n: { language: 'en' },
    }),
  };
});
const toast = jest.fn();
jest.mock('@/components/toast', () => ({ useToast: () => ({ toast }) }));
// The API's own message when it sent one, else the page's fallback.
const getApiError = jest.fn(
  (e: { response?: { data?: { message?: string } } } | null, fallback: string) => e?.response?.data?.message ?? fallback,
);
jest.mock('@/lib/api-error', () => ({ getApiError: (e: never, fallback: string) => getApiError(e, fallback) }));
const api = { get: jest.fn(), post: jest.fn(), patch: jest.fn(), delete: jest.fn() };
jest.mock('@/lib/api', () => ({ __esModule: true, default: api }));
// The real layout needs auth + sidebar queries; the page is what is under test.
jest.mock('../../src/app/admin/_components/admin-layout', () => ({
  __esModule: true,
  default: ({ children, title }: { children: React.ReactNode; title: string }) => (
    <div><h1>{title}</h1>{children}</div>
  ),
}));

import AdminReviewsPage from '../../src/app/admin/reviews/page';

const T = en.adminReviews;

type Status = 'PENDING' | 'APPROVED' | 'HIDDEN';
type Flag = 'link' | 'email' | 'phone';
interface Row {
  id: string;
  rating: number;
  text: string | null;
  commentStatus: Status | null;
  commentFlags: Flag[];
  vendorReply: string | null;
  createdAt: string;
  customer: { fullName: string; email: string };
  activity: { titleEn: string };
}
interface ListResponse { data: Row[]; total: number; page: number; limit: number; totalPages: number; pendingComments: number }

const LIMIT = 20;
const idOf = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

/** A review with a comment waiting for a decision, unless `extra` says otherwise. */
function review(n: number, extra: Partial<Row> = {}): Row {
  return {
    id: idOf(n),
    rating: 4,
    text: `Comment ${n}`,
    commentStatus: 'PENDING',
    commentFlags: [],
    vendorReply: null,
    createdAt: '2026-12-01T10:00:00.000Z',
    customer: { fullName: `Customer ${n}`, email: `customer${n}@example.com` },
    activity: { titleEn: `Activity ${n}` },
    ...extra,
  };
}
const starsOnly = (n: number) => review(n, { text: null, commentStatus: null });
const isWaiting = (r: Row) => r.commentStatus === 'PENDING';

/**
 * A stand-in for the API over one list of reviews: GET pages and filters it,
 * PATCH records the decision, DELETE removes the row. Tests change `db.rows`
 * to set the scene.
 */
function serveReviews(rows: Row[]) {
  const db = { rows };
  api.get.mockImplementation(async (url: string) => {
    const params = new URLSearchParams(url.split('?')[1] ?? '');
    const page = Number(params.get('page'));
    const search = (params.get('search') ?? '').toLowerCase();
    let matching = db.rows;
    if (search) matching = matching.filter((r) => `${r.text ?? ''} ${r.customer.fullName}`.toLowerCase().includes(search));
    if (params.get('comment') === 'pending') matching = matching.filter(isWaiting);
    const body: ListResponse = {
      data: matching.slice((page - 1) * LIMIT, page * LIMIT),
      total: matching.length, page, limit: LIMIT, totalPages: Math.ceil(matching.length / LIMIT),
      pendingComments: db.rows.filter(isWaiting).length,
    };
    return { data: body };
  });
  api.patch.mockImplementation(async (url: string, body: { action: 'approve' | 'hide' }) => {
    const id = url.split('/')[3];
    db.rows = db.rows.map((r) => (r.id === id ? { ...r, commentStatus: body.action === 'approve' ? 'APPROVED' : 'HIDDEN' } : r));
    return { data: db.rows.find((r) => r.id === id) };
  });
  api.delete.mockImplementation(async (url: string) => {
    db.rows = db.rows.filter((r) => r.id !== url.split('/')[3]);
    return { data: {} };
  });
  return db;
}

/** An API error as the axios client rejects with. */
function apiError(status: number, message?: string) {
  return { response: { status, data: { statusCode: status, message } } };
}

const listQueries = () =>
  api.get.mock.calls.map((c) => c[0] as string).filter((u) => u.startsWith('/admin/reviews'))
    .map((u) => new URLSearchParams(u.split('?')[1] ?? ''));
const lastQuery = () => listQueries()[listQueries().length - 1];

function renderPage() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(<QueryClientProvider client={qc}><AdminReviewsPage /></QueryClientProvider>);
}

/** The table row of the review whose customer is "Customer <n>". */
const rowOf = (n: number) => screen.getByText(`Customer ${n}`).closest('tr') as HTMLTableRowElement;
const findRow = async (n: number) => (await screen.findByText(`Customer ${n}`)).closest('tr') as HTMLTableRowElement;
const pendingCount = () => screen.getByTestId('reviews-pending-count');
const allFilter = () => screen.getByTestId('reviews-filter-all');
const pendingFilter = () => screen.getByTestId('reviews-filter-pending');

describe('Admin reviews — filter and waiting count', () => {
  test('shows both choices and how many comments wait; the first load asks for every review', async () => {
    serveReviews([review(1), review(2), review(3, { commentStatus: 'APPROVED' }), starsOnly(4), review(5)]);
    renderPage();

    await findRow(1);
    expect(allFilter()).toHaveTextContent(T.filterAll);
    expect(allFilter()).toHaveAttribute('aria-pressed', 'true');
    expect(pendingFilter()).toHaveTextContent(T.filterPending);
    expect(pendingFilter()).toHaveAttribute('aria-pressed', 'false');
    expect(pendingCount()).toHaveTextContent(/^3$/);
    // The count sits after the label, inside the "Pending comments" choice.
    expect(pendingFilter()).toContainElement(pendingCount());
    expect(pendingFilter()).toHaveTextContent(`${T.filterPending}3`);

    expect(listQueries()).toHaveLength(1);
    expect(lastQuery().get('page')).toBe('1');
    expect(lastQuery().get('limit')).toBe('20');
    expect(lastQuery().has('comment')).toBe(false);
    expect(lastQuery().has('search')).toBe(false);
    expect(screen.getAllByRole('row')).toHaveLength(1 + 5);
  });

  test('the count is shown when nothing waits', async () => {
    serveReviews([review(1, { commentStatus: 'APPROVED' }), starsOnly(2)]);
    renderPage();
    await findRow(1);
    expect(pendingCount()).toHaveTextContent(/^0$/);
    expect(pendingCount()).toBeVisible();
  });

  test('choosing Pending comments asks for comment=pending and goes back to page 1; All reviews removes it', async () => {
    // 43 reviews; the three waiting ones are the last three, so they are not on page 2.
    serveReviews(Array.from({ length: 43 }, (_, i) => (i >= 40 ? review(i + 1) : starsOnly(i + 1))));
    renderPage();
    await screen.findByText('Showing 1–20 of 43');
    fireEvent.click(screen.getByRole('button', { name: 'Next page' }));
    await screen.findByText('Showing 21–40 of 43');
    expect(lastQuery().get('page')).toBe('2');

    fireEvent.click(pendingFilter());
    await findRow(41);
    expect(lastQuery().get('comment')).toBe('pending');
    expect(lastQuery().get('page')).toBe('1');
    expect(pendingFilter()).toHaveAttribute('aria-pressed', 'true');
    expect(allFilter()).toHaveAttribute('aria-pressed', 'false');
    await waitFor(() => expect(screen.getAllByRole('row')).toHaveLength(1 + 3));
    expect(screen.queryByText('Customer 21')).not.toBeInTheDocument();
    // The count stays on the button while the filter is on.
    expect(pendingCount()).toHaveTextContent(/^3$/);

    // Back to every review, again from page 1. That page is still fresh from
    // the first load, so the next request is the one for a page not seen yet.
    fireEvent.click(allFilter());
    await screen.findByText('Showing 1–20 of 43');
    expect(allFilter()).toHaveAttribute('aria-pressed', 'true');
    expect(pendingFilter()).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(screen.getByRole('button', { name: 'Next page' }));
    fireEvent.click(screen.getByRole('button', { name: 'Next page' }));
    await screen.findByText('Showing 41–43 of 43');
    expect(lastQuery().get('page')).toBe('3');
    expect(lastQuery().has('comment')).toBe(false);
  });

  test('an empty pending list says no comments are waiting', async () => {
    serveReviews([review(1, { commentStatus: 'APPROVED' }), starsOnly(2)]);
    renderPage();
    await findRow(1);
    fireEvent.click(pendingFilter());
    expect(await screen.findByText(T.noPending)).toBeInTheDocument();
    expect(lastQuery().get('comment')).toBe('pending');
    expect(screen.queryByText('No reviews found.')).not.toBeInTheDocument();
    expect(pendingCount()).toHaveTextContent(/^0$/);
  });

  test('the unfiltered empty list keeps its old sentence', async () => {
    serveReviews([]);
    renderPage();
    expect(await screen.findByText('No reviews found.')).toBeInTheDocument();
    expect(screen.queryByText(T.noPending)).not.toBeInTheDocument();
  });
});

describe('Admin reviews — a comment and its buttons', () => {
  test('a pending comment shows its text, the Pending state, Approve and Hide', async () => {
    serveReviews([review(1, { text: 'Great trip, the guide was kind.' })]);
    renderPage();
    const row = await findRow(1);

    expect(within(row).getByTestId('review-comment-text')).toHaveTextContent('Great trip, the guide was kind.');
    const status = within(row).getByTestId('review-comment-status');
    expect(status).toHaveTextContent(T.statusPending);
    expect(status).toHaveAttribute('data-status', 'PENDING');
    const approve = within(row).getByTestId('review-comment-approve');
    const hide = within(row).getByTestId('review-comment-hide');
    expect(approve).toHaveTextContent(T.approve);
    expect(approve).toBeEnabled();
    expect(hide).toHaveTextContent(T.hide);
    expect(hide).toBeEnabled();
    expect(within(row).queryByTestId('review-comment-flags')).not.toBeInTheDocument();
  });

  test('an approved comment offers only Hide; a hidden one only Approve', async () => {
    serveReviews([review(1, { commentStatus: 'APPROVED' }), review(2, { commentStatus: 'HIDDEN' })]);
    renderPage();
    const approved = await findRow(1);
    const hidden = rowOf(2);

    expect(within(approved).getByTestId('review-comment-status')).toHaveTextContent(T.statusApproved);
    expect(within(approved).getByTestId('review-comment-hide')).toBeInTheDocument();
    expect(within(approved).queryByTestId('review-comment-approve')).not.toBeInTheDocument();

    expect(within(hidden).getByTestId('review-comment-status')).toHaveTextContent(T.statusHidden);
    expect(within(hidden).getByTestId('review-comment-approve')).toBeInTheDocument();
    expect(within(hidden).queryByTestId('review-comment-hide')).not.toBeInTheDocument();
    // A hidden comment stays readable to the admin.
    expect(within(hidden).getByTestId('review-comment-text')).toHaveTextContent('Comment 2');
  });

  test('a review with no comment keeps the plain row: no state, no flags, no buttons', async () => {
    serveReviews([starsOnly(1), review(2)]);
    renderPage();
    const row = await findRow(1);

    expect(within(row).getByText('—')).toBeInTheDocument();
    expect(within(row).queryByTestId('review-comment-text')).not.toBeInTheDocument();
    expect(within(row).queryByTestId('review-comment-status')).not.toBeInTheDocument();
    expect(within(row).queryByTestId('review-comment-flags')).not.toBeInTheDocument();
    expect(within(row).queryByTestId('review-comment-approve')).not.toBeInTheDocument();
    expect(within(row).queryByTestId('review-comment-hide')).not.toBeInTheDocument();
    // Delete is the only button in the row.
    expect(within(row).getAllByRole('button')).toHaveLength(1);
    expect(within(row).getByTitle('Delete review')).toBeInTheDocument();
  });

  test('empty text is no comment either', async () => {
    serveReviews([review(1, { text: '', commentStatus: null })]);
    renderPage();
    const row = await findRow(1);
    expect(within(row).queryByTestId('review-comment-text')).not.toBeInTheDocument();
    expect(within(row).queryByTestId('review-comment-approve')).not.toBeInTheDocument();
    expect(within(row).queryByTestId('review-comment-hide')).not.toBeInTheDocument();
    expect(pendingCount()).toHaveTextContent(/^0$/);
  });

  test('a blank comment saved long ago waits like any other, so Hide can clear it from the queue', async () => {
    // The server counts it as waiting and accepts a decision on it.
    serveReviews([review(1, { text: '   ' })]);
    renderPage();
    const row = await findRow(1);
    expect(pendingCount()).toHaveTextContent(/^1$/);
    expect(within(row).getByTestId('review-comment-status')).toHaveTextContent(T.statusPending);
    expect(within(row).getByTestId('review-comment-approve')).toBeEnabled();

    fireEvent.click(within(row).getByTestId('review-comment-hide'));
    await waitFor(() => expect(api.patch).toHaveBeenCalledWith(`/admin/reviews/${idOf(1)}/comment`, { action: 'hide' }));
    await waitFor(() => expect(pendingCount()).toHaveTextContent(/^0$/));
    expect(within(rowOf(1)).getByTestId('review-comment-status')).toHaveTextContent(T.statusHidden);
  });

  test('flags name what was found in the comment', async () => {
    serveReviews([
      review(1, { commentFlags: ['link', 'phone'] }),
      review(2, { commentFlags: ['email'] }),
      review(3, { commentFlags: ['link', 'email', 'phone'] }),
      review(4),
    ]);
    renderPage();
    const linkAndPhone = within(await findRow(1)).getByTestId('review-comment-flags');
    expect(linkAndPhone).toBeVisible();
    expect(linkAndPhone).toHaveTextContent(T.flagged);
    expect(linkAndPhone).toHaveTextContent(T.flagLink);
    expect(linkAndPhone).toHaveTextContent(T.flagPhone);
    expect(linkAndPhone).not.toHaveTextContent(T.flagEmail);

    const emailOnly = within(rowOf(2)).getByTestId('review-comment-flags');
    expect(emailOnly).toHaveTextContent(T.flagged);
    expect(emailOnly).toHaveTextContent(T.flagEmail);
    expect(emailOnly).not.toHaveTextContent(T.flagLink);
    expect(emailOnly).not.toHaveTextContent(T.flagPhone);

    const all = within(rowOf(3)).getByTestId('review-comment-flags');
    expect(all).toHaveTextContent(`${T.flagged}${T.flagLink}${T.flagEmail}${T.flagPhone}`);

    expect(within(rowOf(4)).queryByTestId('review-comment-flags')).not.toBeInTheDocument();
  });

  test('a comment with a link, an email, a phone number and markup is plain text: no anchor, no HTML', async () => {
    const text = [
      'Book direct at https://cheap-trips.example/deal?x=1 or www.cheap-trips.example',
      'mail sara@example.com, call +974 5551 2345',
      '<a href="https://evil.example">click</a> <b>bold</b> <img src=x onerror=alert(1)>',
      'مرحبا',
    ].join('\n');
    serveReviews([review(1, { text, commentFlags: ['link', 'email', 'phone'] })]);
    const { container } = renderPage();
    const comment = within(await findRow(1)).getByTestId('review-comment-text');

    // The text is shown character for character, line breaks included.
    expect(comment.textContent).toBe(text);
    expect(comment.children).toHaveLength(0);
    expect(container.querySelector('a')).toBeNull();
    expect(container.querySelector('[href]')).toBeNull();
    expect(container.querySelector('b, img')).toBeNull();
    // Arabic reads right to left on the English page; line breaks are kept and long words wrap.
    expect(comment).toHaveAttribute('dir', 'auto');
    expect(comment.className).toContain('whitespace-pre-wrap');
    expect(comment.className).toContain('wrap-anywhere');
  });
});

describe('Admin reviews — Approve and Hide', () => {
  test('Approve sends { action: "approve" }, locks the buttons meanwhile, then reloads the list and the count', async () => {
    const db = serveReviews([review(1), review(2)]);
    let finish: () => void = () => {};
    api.patch.mockImplementation((url: string) => new Promise((resolve) => {
      finish = () => {
        db.rows = db.rows.map((r) => (url.includes(r.id) ? { ...r, commentStatus: 'APPROVED' } : r));
        resolve({ data: {} });
      };
    }));
    renderPage();
    const row = await findRow(1);
    expect(pendingCount()).toHaveTextContent(/^2$/);
    const loadsBefore = listQueries().length;

    fireEvent.click(within(row).getByTestId('review-comment-approve'));
    await waitFor(() => expect(api.patch).toHaveBeenCalledTimes(1));
    expect(api.patch).toHaveBeenCalledWith(`/admin/reviews/${idOf(1)}/comment`, { action: 'approve' });
    // In flight: no second decision can be sent.
    await waitFor(() => expect(within(rowOf(1)).getByTestId('review-comment-approve')).toBeDisabled());
    expect(within(rowOf(1)).getByTestId('review-comment-hide')).toBeDisabled();
    fireEvent.click(within(rowOf(1)).getByTestId('review-comment-hide'));
    expect(api.patch).toHaveBeenCalledTimes(1);
    expect(toast).not.toHaveBeenCalled();

    finish();
    await waitFor(() => expect(within(rowOf(1)).getByTestId('review-comment-status')).toHaveTextContent(T.statusApproved));
    expect(listQueries().length).toBeGreaterThan(loadsBefore);
    expect(pendingCount()).toHaveTextContent(/^1$/);
    expect(within(rowOf(1)).queryByTestId('review-comment-approve')).not.toBeInTheDocument();
    await waitFor(() => expect(within(rowOf(1)).getByTestId('review-comment-hide')).toBeEnabled());
    expect(toast).toHaveBeenCalledTimes(1);
    expect(toast).toHaveBeenCalledWith(T.approved);
    // The other comment was not touched.
    expect(within(rowOf(2)).getByTestId('review-comment-status')).toHaveTextContent(T.statusPending);
  });

  test('Hide sends { action: "hide" } and reloads', async () => {
    serveReviews([review(1), review(2)]);
    renderPage();
    const row = await findRow(2);

    fireEvent.click(within(row).getByTestId('review-comment-hide'));
    await waitFor(() => expect(api.patch).toHaveBeenCalledTimes(1));
    expect(api.patch).toHaveBeenCalledWith(`/admin/reviews/${idOf(2)}/comment`, { action: 'hide' });
    await waitFor(() => expect(within(rowOf(2)).getByTestId('review-comment-status')).toHaveTextContent(T.statusHidden));
    expect(pendingCount()).toHaveTextContent(/^1$/);
    expect(within(rowOf(2)).queryByTestId('review-comment-hide')).not.toBeInTheDocument();
    expect(within(rowOf(2)).getByTestId('review-comment-approve')).toBeInTheDocument();
    expect(toast).toHaveBeenCalledTimes(1);
    expect(toast).toHaveBeenCalledWith(T.hidden);
  });

  test('a decision can be changed: Hide on an approved comment, Approve on a hidden one', async () => {
    serveReviews([review(1, { commentStatus: 'APPROVED' }), review(2, { commentStatus: 'HIDDEN' })]);
    renderPage();
    fireEvent.click(within(await findRow(1)).getByTestId('review-comment-hide'));
    await waitFor(() => expect(within(rowOf(1)).getByTestId('review-comment-status')).toHaveTextContent(T.statusHidden));
    expect(api.patch).toHaveBeenLastCalledWith(`/admin/reviews/${idOf(1)}/comment`, { action: 'hide' });

    await waitFor(() => expect(within(rowOf(2)).getByTestId('review-comment-approve')).toBeEnabled());
    fireEvent.click(within(rowOf(2)).getByTestId('review-comment-approve'));
    await waitFor(() => expect(within(rowOf(2)).getByTestId('review-comment-status')).toHaveTextContent(T.statusApproved));
    expect(api.patch).toHaveBeenLastCalledWith(`/admin/reviews/${idOf(2)}/comment`, { action: 'approve' });
    expect(api.patch).toHaveBeenCalledTimes(2);
  });

  test('under Pending comments a decided comment leaves the list', async () => {
    serveReviews([review(1), review(2)]);
    renderPage();
    await findRow(1);
    fireEvent.click(pendingFilter());
    await waitFor(() => expect(lastQuery().get('comment')).toBe('pending'));

    fireEvent.click(within(await findRow(1)).getByTestId('review-comment-approve'));
    await waitFor(() => expect(screen.queryByText('Customer 1')).not.toBeInTheDocument());
    expect(screen.getByText('Customer 2')).toBeInTheDocument();
    expect(pendingCount()).toHaveTextContent(/^1$/);

    await waitFor(() => expect(within(rowOf(2)).getByTestId('review-comment-hide')).toBeEnabled());
    fireEvent.click(within(rowOf(2)).getByTestId('review-comment-hide'));
    expect(await screen.findByText(T.noPending)).toBeInTheDocument();
    expect(pendingCount()).toHaveTextContent(/^0$/);
  });

  test('deciding the only comment on the last pending page steps back to the page before', async () => {
    serveReviews(Array.from({ length: 21 }, (_, i) => review(i + 1)));
    renderPage();
    await findRow(1);
    fireEvent.click(pendingFilter());
    await screen.findByText('Showing 1–20 of 21');
    fireEvent.click(screen.getByRole('button', { name: 'Next page' }));
    const last = await findRow(21);
    expect(screen.getAllByRole('row')).toHaveLength(1 + 1);

    fireEvent.click(within(last).getByTestId('review-comment-approve'));
    // Page 2 is gone; the twenty still waiting are shown, not "no comments are waiting".
    await findRow(20);
    expect(lastQuery().get('page')).toBe('1');
    expect(lastQuery().get('comment')).toBe('pending');
    expect(screen.queryByText(T.noPending)).not.toBeInTheDocument();
    expect(pendingCount()).toHaveTextContent(/^20$/);
  });

  test('a failed decision shows the failure message and leaves the comment as it was', async () => {
    serveReviews([review(1)]);
    const failure = apiError(500);
    api.patch.mockRejectedValue(failure);
    renderPage();
    const row = await findRow(1);
    const loadsBefore = listQueries().length;

    fireEvent.click(within(row).getByTestId('review-comment-approve'));
    await waitFor(() => expect(toast).toHaveBeenCalledWith(T.actionFailed, 'error'));
    expect(toast).toHaveBeenCalledTimes(1);
    expect(getApiError).toHaveBeenCalledWith(failure, T.actionFailed);
    expect(within(rowOf(1)).getByTestId('review-comment-status')).toHaveTextContent(T.statusPending);
    expect(pendingCount()).toHaveTextContent(/^1$/);
    expect(listQueries()).toHaveLength(loadsBefore);
    // The admin can try again.
    await waitFor(() => expect(within(rowOf(1)).getByTestId('review-comment-approve')).toBeEnabled());
    expect(within(rowOf(1)).getByTestId('review-comment-hide')).toBeEnabled();
  });

  test('a failed Hide shows the reason the API gave', async () => {
    serveReviews([review(1)]);
    api.patch.mockRejectedValue(apiError(400, 'This review has no comment'));
    renderPage();
    fireEvent.click(within(await findRow(1)).getByTestId('review-comment-hide'));
    await waitFor(() => expect(toast).toHaveBeenCalledWith('This review has no comment', 'error'));
    expect(api.patch).toHaveBeenCalledWith(`/admin/reviews/${idOf(1)}/comment`, { action: 'hide' });
    expect(toast).not.toHaveBeenCalledWith(T.hidden);
  });
});

describe('Admin reviews — search and delete as before', () => {
  test('typing in the search box asks the server after the debounce, from page 1, keeping the filter', async () => {
    serveReviews([review(1, { text: 'Lovely dhow cruise' }), review(2), starsOnly(3)]);
    renderPage();
    await findRow(1);
    fireEvent.click(pendingFilter());
    await waitFor(() => expect(lastQuery().get('comment')).toBe('pending'));

    fireEvent.change(screen.getByPlaceholderText('Search by text or customer name...'), { target: { value: 'dhow' } });
    await waitFor(() => expect(lastQuery().get('search')).toBe('dhow'));
    expect(lastQuery().get('page')).toBe('1');
    expect(lastQuery().get('comment')).toBe('pending');
    await waitFor(() => expect(screen.queryByText('Customer 2')).not.toBeInTheDocument());
    expect(screen.getByText('Customer 1')).toBeInTheDocument();
    // The count is the whole queue, not the search result.
    expect(pendingCount()).toHaveTextContent(/^2$/);
  });

  test('a pending search with no match says no reviews were found, not that nothing waits', async () => {
    serveReviews([review(1)]);
    renderPage();
    await findRow(1);
    fireEvent.click(pendingFilter());
    fireEvent.change(screen.getByPlaceholderText('Search by text or customer name...'), { target: { value: 'zzz' } });
    expect(await screen.findByText('No reviews found.')).toBeInTheDocument();
    expect(screen.queryByText(T.noPending)).not.toBeInTheDocument();
    expect(pendingCount()).toHaveTextContent(/^1$/);
  });

  test('delete asks first, then removes the review and updates the count', async () => {
    serveReviews([review(1), review(2)]);
    renderPage();
    const row = await findRow(1);

    fireEvent.click(within(row).getByTitle('Delete review'));
    expect(screen.getByText('Delete Review')).toBeInTheDocument();
    expect(api.delete).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));

    await waitFor(() => expect(api.delete).toHaveBeenCalledWith(`/admin/reviews/${idOf(1)}`));
    await waitFor(() => expect(screen.queryByText('Customer 1')).not.toBeInTheDocument());
    expect(screen.getByText('Customer 2')).toBeInTheDocument();
    expect(pendingCount()).toHaveTextContent(/^1$/);
    expect(toast).toHaveBeenCalledWith('Review deleted successfully');
    expect(api.patch).not.toHaveBeenCalled();
  });
});
