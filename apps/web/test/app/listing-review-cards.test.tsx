/**
 * Listing page review cards: the reviewer's name as the API formats it
 * ("Sara M."), "Guest" / "ضيف" when the account has no usable name, the
 * approved comment as plain text (never a link, never HTML), and three cards
 * first with "Show more reviews" for the rest.
 *
 * Uses the app's real English and Arabic strings, so a test fails when a key
 * is missing from a locale file.
 */
import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import i18n from '@/lib/i18n';

jest.mock('@/context/auth-context', () => ({ useAuth: () => ({ user: null, loading: false }) }));
jest.mock('@/components/toast', () => ({ useToast: () => ({ toast: jest.fn() }) }));
jest.mock('@/components/navbar', () => ({ __esModule: true, default: () => null }));
jest.mock('@/components/footer', () => ({ __esModule: true, default: () => null }));
jest.mock('@/components/terms-accept-modal', () => ({ __esModule: true, default: () => null }));
jest.mock('@/components/activity-location-map', () => ({ __esModule: true, default: () => null }));
const api = { get: jest.fn(), post: jest.fn() };
jest.mock('@/lib/api', () => ({ __esModule: true, default: api }));

import ReviewList, { type PublicReview } from '../../src/app/activity/[slug]/_components/review-list';
import ActivityDetailClient, {
  type ActivityDetail,
} from '../../src/app/activity/[slug]/_components/activity-detail-client';

function review(n: number, extra: Partial<PublicReview> = {}): PublicReview {
  return {
    id: `r${n}`,
    rating: 5,
    text: null,
    vendorReply: null,
    // Newest first, as the API sends them: r1 is the newest.
    createdAt: new Date(Date.UTC(2026, 11, 20 - n, 9, 0, 0)).toISOString(),
    customer: { displayName: `Reviewer${n} A.` },
    ...extra,
  };
}

function cards() {
  return screen.queryAllByTestId('review-card');
}

function names() {
  return screen.getAllByTestId('review-card-name').map((el) => el.textContent);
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

describe('reviewer name', () => {
  it('shows the name exactly as the API formatted it', () => {
    render(
      <ReviewList
        reviews={[
          review(1, { customer: { displayName: 'Sara M.' } }),
          review(2, { customer: { displayName: 'سارة م.' } }),
        ]}
      />,
    );

    expect(names()).toEqual(['Sara M.', 'سارة م.']);
  });

  it('shows "Guest" when the API sends no name', () => {
    render(
      <ReviewList
        reviews={[
          review(1, { customer: { displayName: null } }),
          review(2, { customer: null }),
          review(3, { customer: { displayName: '   ' } }),
        ]}
      />,
    );

    expect(names()).toEqual(['Guest', 'Guest', 'Guest']);
  });

  it('shows "ضيف" in Arabic when the API sends no name', async () => {
    await useArabic();
    render(<ReviewList reviews={[review(1, { customer: { displayName: null } })]} />);

    expect(names()).toEqual(['ضيف']);
    // The old hard-coded Arabic word is gone.
    expect(screen.queryByText('زائر')).not.toBeInTheDocument();
  });
});

describe('approved comment', () => {
  it('shows the comment under the name and stars, as text', () => {
    render(<ReviewList reviews={[review(1, { text: 'Great trip.\nThe guide was kind.' })]} />);

    const card = screen.getByTestId('review-card');
    const comment = within(card).getByTestId('review-card-comment');
    expect(comment.textContent).toBe('Great trip.\nThe guide was kind.');
    // After the name in the card.
    const name = within(card).getByTestId('review-card-name');
    expect(name.compareDocumentPosition(comment) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // Line breaks kept, long words wrapped, direction taken from the text itself.
    expect(comment).toHaveClass('whitespace-pre-line', 'break-words');
    expect(comment).toHaveAttribute('dir', 'auto');
    expect(comment.children).toHaveLength(0);
  });

  it('shows an Arabic comment as it was written', () => {
    const text = 'رحلة رائعة والمرشد لطيف جدا';
    render(<ReviewList reviews={[review(1, { text })]} />);

    expect(screen.getByTestId('review-card-comment').textContent).toBe(text);
  });

  it('never turns a link, an email or a phone number into something clickable', () => {
    const text = 'Book at https://example.com or www.example.com, write to sara@example.com or call +974 5555 1234';
    render(<ReviewList reviews={[review(1, { text })]} />);

    const card = screen.getByTestId('review-card');
    expect(within(card).queryAllByRole('link')).toHaveLength(0);
    expect(card.querySelector('a')).toBeNull();
    expect(card.querySelector('[href]')).toBeNull();
    expect(within(card).getByTestId('review-card-comment').textContent).toBe(text);
  });

  it('shows HTML typed into a comment as the characters themselves', () => {
    const text = '<b>bold</b> <a href="https://example.com">here</a> <img src=x onerror="alert(1)"> <script>alert(1)</script>';
    render(<ReviewList reviews={[review(1, { text })]} />);

    const card = screen.getByTestId('review-card');
    const comment = within(card).getByTestId('review-card-comment');
    expect(comment.textContent).toBe(text);
    expect(comment.children).toHaveLength(0);
    expect(card.querySelector('a, b, img, script')).toBeNull();
  });

  it('keeps the stars-only card when there is no approved comment', () => {
    render(<ReviewList reviews={[review(1, { text: null }), review(2, { text: '' })]} />);

    expect(cards()).toHaveLength(2);
    expect(screen.queryByTestId('review-card-comment')).not.toBeInTheDocument();
    expect(names()).toEqual(['Reviewer1 A.', 'Reviewer2 A.']);
  });
});

describe('three cards first, then "Show more reviews"', () => {
  it('shows the three newest and reveals the rest on request', async () => {
    const user = userEvent.setup();
    render(<ReviewList reviews={[1, 2, 3, 4, 5].map((n) => review(n, { text: `Comment ${n}` }))} />);

    expect(names()).toEqual(['Reviewer1 A.', 'Reviewer2 A.', 'Reviewer3 A.']);
    expect(screen.queryByText('Comment 4')).not.toBeInTheDocument();
    const more = screen.getByTestId('reviews-show-more');
    expect(more).toHaveTextContent('Show more reviews');
    expect(more.tagName).toBe('BUTTON');

    await user.click(more);

    expect(names()).toEqual(['Reviewer1 A.', 'Reviewer2 A.', 'Reviewer3 A.', 'Reviewer4 A.', 'Reviewer5 A.']);
    expect(screen.getByText('Comment 5')).toBeInTheDocument();
    expect(screen.queryByTestId('reviews-show-more')).not.toBeInTheDocument();
    // The button is gone: keyboard focus continues at the first new card.
    expect(cards()[3]).toHaveFocus();
  });

  it('keeps the order the API sent, whatever the dates say', () => {
    // r2 carries the newest date; the API order still wins.
    render(
      <ReviewList
        reviews={[
          review(1, { createdAt: '2026-12-01T09:00:00.000Z' }),
          review(2, { createdAt: '2026-12-09T09:00:00.000Z' }),
          review(3, { createdAt: '2026-12-05T09:00:00.000Z' }),
        ]}
      />,
    );

    expect(names()).toEqual(['Reviewer1 A.', 'Reviewer2 A.', 'Reviewer3 A.']);
  });

  it('has no button for three reviews or fewer', () => {
    render(<ReviewList reviews={[review(1), review(2), review(3)]} />);

    expect(cards()).toHaveLength(3);
    expect(screen.queryByTestId('reviews-show-more')).not.toBeInTheDocument();
  });

  it('labels the button in Arabic', async () => {
    await useArabic();
    render(<ReviewList reviews={[1, 2, 3, 4].map((n) => review(n))} />);

    expect(screen.getByTestId('reviews-show-more')).toHaveTextContent('عرض المزيد من التقييمات');
  });
});

describe('on the listing page', () => {
  function listing(reviews: PublicReview[], extra: Partial<ActivityDetail> = {}): ActivityDetail {
    return {
      id: 'a1',
      slug: 'overnight-desert-safari',
      titleEn: 'Overnight Desert Safari',
      titleAr: 'سفاري صحراوي',
      descriptionEn: 'A night in the dunes.',
      descriptionAr: 'ليلة في الكثبان.',
      pricePerPerson: 250,
      capacity: 10,
      coverImage: null,
      locationAddress: null,
      locationLat: null,
      locationLng: null,
      gallery: [],
      durationValue: 60,
      bookingType: 'HOURLY',
      pricingModel: 'PER_PERSON',
      checkInTime: null,
      checkOutTime: null,
      activeDays: [],
      extraServices: null,
      cancellationPolicy: null,
      createdAt: '2026-01-01T00:00:00.000Z',
      category: { nameEn: 'Desert', nameAr: 'الصحراء' },
      city: { nameEn: 'Doha', nameAr: 'الدوحة' },
      country: { nameEn: 'Qatar', nameAr: 'قطر', currencyCode: 'QAR' },
      vendor: { businessNameEn: 'Desert Co', businessNameAr: 'شركة الصحراء', slug: 'desert-co' },
      reviews,
      hasUnits: false,
      unitCapacity: 0,
      unitCount: 0,
      _count: { reviews: reviews.length, bookings: 12, likes: 3 },
      ...extra,
    };
  }

  function renderListing(reviews: PublicReview[], extra: Partial<ActivityDetail> = {}) {
    api.get.mockResolvedValue({ data: [] });
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    return render(
      <QueryClientProvider client={qc}>
        <ActivityDetailClient slug="overnight-desert-safari" initialActivity={listing(reviews, extra)} />
      </QueryClientProvider>,
    );
  }

  it('shows names, Guest, approved comments and three cards with "Show more reviews"', async () => {
    const user = userEvent.setup();
    renderListing([
      review(1, { customer: { displayName: 'Sara M.' }, text: 'Call 5555 1234 or see https://example.com' }),
      review(2, { customer: { displayName: null } }),
      review(3, { customer: { displayName: 'سارة م.' }, rating: 4 }),
      review(4, { customer: { displayName: 'Omar K.' } }),
    ]);

    expect(names()).toEqual(['Sara M.', 'Guest', 'سارة م.']);
    const first = cards()[0];
    expect(within(first).getByTestId('review-card-comment').textContent).toBe('Call 5555 1234 or see https://example.com');
    expect(first.querySelector('a')).toBeNull();
    expect(within(cards()[1]).queryByTestId('review-card-comment')).not.toBeInTheDocument();

    await user.click(screen.getByTestId('reviews-show-more'));
    expect(names()).toEqual(['Sara M.', 'Guest', 'سارة م.', 'Omar K.']);
  });

  it('shows "ضيف" in Arabic for a review without a name', async () => {
    await useArabic();
    renderListing([review(1, { customer: { displayName: null } })]);

    expect(names()).toEqual(['ضيف']);
    expect(screen.queryByText('زائر')).not.toBeInTheDocument();
  });

  it('keeps "No reviews yet" for a listing without reviews', () => {
    renderListing([]);

    expect(cards()).toHaveLength(0);
    expect(screen.getByText('No reviews yet')).toBeInTheDocument();
  });

  // The cards are the few reviews shown, those with an approved comment
  // first. The rating must count every review: two 1-star ratings without a
  // comment are not among the ten cards here, and still pull the number down.
  it('shows the rating over every review, not the average of the cards on the page', () => {
    const tenFiveStarComments = Array.from({ length: 10 }, (_, i) => review(i + 1, { text: `Lovely trip ${i + 1}` }));
    renderListing(tenFiveStarComments, {
      avgRating: 4.3,
      ratingCounts: { '1': 2, '2': 0, '3': 0, '4': 0, '5': 10 },
      _count: { reviews: 12, bookings: 12, likes: 3 },
    });

    expect(screen.getByTestId('reviews-average').textContent).toBe('4.3');
    // 4.3 is under the bar for the badge; the cards alone would say 5.0.
    expect(screen.queryByText('Top rated')).not.toBeInTheDocument();
    expect(screen.getByTestId('rating-bar-5')).toHaveStyle({ width: '83%' });
    expect(screen.getByTestId('rating-bar-1')).toHaveStyle({ width: '17%' });
    expect(screen.getByTestId('rating-bar-3')).toHaveStyle({ width: '0%' });
    expect(screen.getAllByText(/\(12\)/).length).toBeGreaterThan(0);
  });

  it('a top-rated listing keeps its badge when every review agrees', () => {
    renderListing([review(1), review(2)], { avgRating: 5, ratingCounts: { '5': 2 } });

    expect(screen.getByTestId('reviews-average').textContent).toBe('5.0');
    expect(screen.getByText('Top rated')).toBeInTheDocument();
    expect(screen.getByTestId('rating-bar-5')).toHaveStyle({ width: '100%' });
  });

  it('works the rating out from the cards when the API sends no totals', () => {
    renderListing([review(1, { rating: 5 }), review(2, { rating: 4 })]);

    expect(screen.getByTestId('reviews-average').textContent).toBe('4.5');
    expect(screen.getByTestId('rating-bar-5')).toHaveStyle({ width: '50%' });
    expect(screen.getByTestId('rating-bar-4')).toHaveStyle({ width: '50%' });
  });
});
