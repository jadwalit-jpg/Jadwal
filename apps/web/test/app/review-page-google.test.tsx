/**
 * /review/<ref>: after the customer submits stars, the page shows the Google
 * review line and link — for EVERY rating. Google forbids asking only happy
 * customers, so the link must never depend on the star value.
 */
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const GOOGLE = 'https://search.google.com/local/writereview?placeid=ChIJy7RDC27bRT4R2fRwrnbtxYo';

jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (k: string, o?: { defaultValue?: string; count?: number }) =>
      (o?.defaultValue ?? k).replace('{{count}}', String(o?.count ?? '')),
    i18n: { language: 'en' },
  }),
}));
jest.mock('next/navigation', () => ({
  useParams: () => ({ ref: 'JDWL-ABC123' }),
  usePathname: () => '/review/JDWL-ABC123',
  useRouter: () => ({ push: jest.fn(), replace: jest.fn() }),
}));
jest.mock('@/lib/localize', () => ({
  localized: (o: Record<string, string> | null, f: string) => (o ? o[`${f}En`] : ''),
}));
jest.mock('@/context/auth-context', () => ({
  useAuth: () => ({ user: { id: 'c1', role: 'CUSTOMER', fullName: 'Sara' }, loading: false }),
}));
jest.mock('@/components/toast', () => ({ useToast: () => ({ toast: jest.fn() }) }));
jest.mock('@/lib/api-error', () => ({ getApiError: (_e: unknown, fallback: string) => fallback }));
jest.mock('@/components/navbar', () => ({ __esModule: true, default: () => null }));
jest.mock('@/components/footer', () => ({ __esModule: true, default: () => null }));
const api = { get: jest.fn(), post: jest.fn() };
jest.mock('@/lib/api', () => ({ __esModule: true, default: api }));

import ReviewByRefPage from '../../src/app/review/[ref]/page';

function byRef(extra: Record<string, unknown> = {}) {
  return {
    data: {
      prompt: {
        bookingId: 'b1', bookingRef: 'JDWL-ABC123', endDate: '2026-11-30T18:00:00.000Z',
        activity: { id: 'a1', titleEn: 'Overnight Desert Safari', titleAr: 'سفاري', slug: 'overnight', coverImage: null },
      },
      alreadyReviewed: false,
      canReview: true,
      googleReviewUrl: GOOGLE,
      ...extra,
    },
  };
}

function renderPage() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(<QueryClientProvider client={qc}><ReviewByRefPage /></QueryClientProvider>);
}

beforeEach(() => {
  api.get.mockReset().mockResolvedValue(byRef());
  api.post.mockReset().mockResolvedValue({ data: { id: 'r1' } });
});

it.each([1, 2, 3, 4, 5])('after a %i-star rating the Google line and link are shown', async (stars) => {
  const user = userEvent.setup();
  renderPage();
  await screen.findByText('Overnight Desert Safari');
  // Not before the customer has rated.
  expect(screen.queryByTestId('google-review')).not.toBeInTheDocument();

  await user.click(screen.getByTestId(`review-page-star-${stars}`));
  await user.click(screen.getByRole('button', { name: 'Submit rating' }));

  const line = await screen.findByTestId('google-review');
  expect(api.post).toHaveBeenCalledWith('/customer/reviews', { activityId: 'a1', rating: stars });
  expect(line).toHaveTextContent('Enjoyed it? A Google review helps other families find us.');
  const link = screen.getByRole('link', { name: 'Review us on Google' });
  expect(link).toHaveAttribute('href', GOOGLE);
  expect(link).toHaveAttribute('target', '_blank');
  expect(link).toHaveAttribute('rel', 'noopener noreferrer');
});

it('a customer who already rated sees it too', async () => {
  api.get.mockResolvedValue(byRef({ alreadyReviewed: true, canReview: false }));
  renderPage();
  await waitFor(() => expect(screen.getByTestId('google-review')).toBeInTheDocument());
});
