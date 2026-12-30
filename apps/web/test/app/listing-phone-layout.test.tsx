/**
 * The listing page on a phone, in English and in Arabic.
 *
 * What these guard (all reported on a real listing, /ar/activity/north-villa):
 *  - a Google Maps link pasted as the address showed as 300 characters of text
 *    and made the whole page wider than the phone;
 *  - the Arabic page had English in it: "QAR", "FRI, SUN", screen-reader labels;
 *  - "Book now" left the Arabic site for the English booking page.
 *
 * Uses the app's real English and Arabic strings, so a test fails when a key
 * is missing from a locale file.
 */
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { __mock as navigation } from 'next/navigation'; // the router stand-in the tests share
import i18n from '@/lib/i18n';

jest.mock('@/context/auth-context', () => ({ useAuth: () => ({ user: null, loading: false }) })); // signed out
jest.mock('@/components/toast', () => ({ useToast: () => ({ toast: jest.fn() }) })); // no toast host
jest.mock('@/components/navbar', () => ({ __esModule: true, default: () => null })); // not under test
jest.mock('@/components/footer', () => ({ __esModule: true, default: () => null })); // not under test
jest.mock('@/components/terms-accept-modal', () => ({ __esModule: true, default: () => null })); // not under test
jest.mock('@/components/activity-location-map', () => ({ __esModule: true, default: () => null })); // Leaflet needs a real browser
const api = { get: jest.fn(), post: jest.fn() };
jest.mock('@/lib/api', () => ({ __esModule: true, default: api })); // no network

import ActivityDetailClient, {
  type ActivityDetail,
} from '../../src/app/activity/[slug]/_components/activity-detail-client';

// A real pasted link is one "word" of about 300 characters.
const MAPS_LINK = `https://www.google.com/maps/place/North+Villa/@25.9,51.5,17z/data=${'!3m1!4b1'.repeat(30)}`;

function listing(extra: Partial<ActivityDetail> = {}): ActivityDetail {
  return {
    id: 'a1',
    slug: 'north-villa',
    titleEn: 'North Villa',
    titleAr: 'فيلا الشمال',
    descriptionEn: 'A quiet villa by the sea.',
    descriptionAr: 'فيلا هادئة على البحر.',
    pricePerPerson: 2500,
    capacity: 10,
    coverImage: null,
    locationAddress: null,
    locationLat: null,
    locationLng: null,
    gallery: [],
    durationValue: 1,
    bookingType: 'DAILY',
    pricingModel: 'PER_UNIT',
    checkInTime: '14:00',
    checkOutTime: '12:00',
    activeDays: [],
    extraServices: null,
    cancellationPolicy: null,
    createdAt: '2026-01-01T00:00:00.000Z',
    category: { nameEn: 'Villas', nameAr: 'فلل' },
    city: { nameEn: 'Al Ruwais', nameAr: 'الرويس' },
    country: { nameEn: 'Qatar', nameAr: 'قطر', currencyCode: 'QAR' },
    vendor: { businessNameEn: 'North Stays', businessNameAr: 'إقامات الشمال', slug: 'north-stays' },
    reviews: [],
    hasUnits: false,
    unitCapacity: 0,
    unitCount: 0,
    _count: { reviews: 0, bookings: 0, likes: 0 },
    ...extra,
  };
}

function renderListing(extra: Partial<ActivityDetail> = {}) {
  api.get.mockResolvedValue({ data: [] });
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <ActivityDetailClient slug="north-villa" initialActivity={listing(extra)} />
    </QueryClientProvider>,
  );
}

/** A listing with a map. Waits for the lazily loaded map, so React does not warn about a late update. */
async function renderListingWithMap(extra: Partial<ActivityDetail> = {}) {
  await act(async () => {
    renderListing({ locationLat: 25.9, locationLng: 51.5, ...extra });
  });
}

async function useArabic() {
  await act(async () => {
    await i18n.changeLanguage('ar');
  });
}

/** The pinned Book bar (phones and tablets), not the desktop booking card. */
function bookBar(): HTMLElement {
  const inner = document.querySelector('.jadwal-bar-safe');
  if (!(inner instanceof HTMLElement)) throw new Error('no Book bar on the page');
  return inner;
}

afterEach(async () => {
  await act(async () => {
    await i18n.changeLanguage('en');
  });
});

describe('meeting point', () => {
  it('shows a pasted Google Maps link as a short link, never as text', () => {
    renderListing({ locationAddress: MAPS_LINK });

    const link = screen.getByRole('link', { name: 'Open in Google Maps' });
    expect(link).toHaveAttribute('href', MAPS_LINK);
    expect(link).toHaveAttribute('target', '_blank');
    expect(link.getAttribute('rel')).toContain('noopener');
    expect(link).toHaveClass('min-h-11'); // 44px to tap
    // The link itself is nowhere on the page as words; the city is.
    expect(document.body.textContent).not.toContain('google.com');
    expect(screen.getByText('Al Ruwais')).toBeInTheDocument();
  });

  it('names the link in Arabic on the Arabic page', async () => {
    await useArabic();
    renderListing({ locationAddress: MAPS_LINK });

    expect(screen.getByRole('link', { name: 'افتح في خرائط Google' })).toHaveAttribute('href', MAPS_LINK);
    expect(screen.getByRole('heading', { name: 'نقطة الالتقاء' })).toBeInTheDocument();
    expect(document.body.textContent).not.toContain('google.com');
  });

  it('keeps the words of an address and moves its link under them', () => {
    renderListing({ locationAddress: 'Gate 3, Al Khor https://goo.gl/maps/abc' });

    const words = screen.getByText('Gate 3, Al Khor');
    // A long address wraps inside the card instead of widening the page.
    expect(words.parentElement).toHaveClass('user-text');
    expect(screen.getByRole('link', { name: 'Open in Google Maps' })).toHaveAttribute('href', 'https://goo.gl/maps/abc');
  });

  it('does not call another site Google Maps', () => {
    renderListing({ locationAddress: 'https://example.com/where-we-are' });

    expect(screen.getByRole('link', { name: 'Open the map link' })).toHaveAttribute(
      'href',
      'https://example.com/where-we-are',
    );
    expect(screen.queryByRole('link', { name: 'Open in Google Maps' })).not.toBeInTheDocument();
  });

  it('with a map on the page there is one Google Maps link, not two: the host\'s, under the map', async () => {
    await renderListingWithMap({ locationAddress: MAPS_LINK });

    // getByRole fails on two links with the same name.
    const link = screen.getByRole('link', { name: 'Open in Google Maps' });
    expect(link).toHaveAttribute('href', MAPS_LINK);
    expect(link).toHaveClass('max-sm:min-h-11'); // 44px to tap
    expect(link.getAttribute('rel')).toContain('nofollow');
    // The city still shows above the map.
    expect(screen.getByText('Al Ruwais')).toBeInTheDocument();
  });

  it('with a map and no link in the address, the link under the map opens the pin as before', async () => {
    await renderListingWithMap({ locationAddress: 'Al Ruwais, north coast' });

    const link = screen.getByRole('link', { name: 'Open in Google Maps' });
    expect(link).toHaveAttribute('href', 'https://www.google.com/maps/search/?api=1&query=25.9,51.5');
    expect(link).toHaveAttribute('rel', 'noopener noreferrer');
  });

  it('with a map, a link to another site stays beside the address under its own name', async () => {
    await renderListingWithMap({ locationAddress: 'https://example.com/where-we-are' });

    expect(screen.getByRole('link', { name: 'Open the map link' })).toHaveAttribute(
      'href',
      'https://example.com/where-we-are',
    );
    expect(screen.getByRole('link', { name: 'Open in Google Maps' })).toHaveAttribute(
      'href',
      'https://www.google.com/maps/search/?api=1&query=25.9,51.5',
    );
  });

  it('tells search engines not to follow a link the host typed', () => {
    renderListing({ locationAddress: 'https://example.com/where-we-are' });

    const rel = screen.getByRole('link', { name: 'Open the map link' }).getAttribute('rel') ?? '';
    expect(rel.split(' ')).toEqual(expect.arrayContaining(['noopener', 'noreferrer', 'nofollow', 'ugc']));
  });

  it('an address without a link reads as it did before', () => {
    renderListing({ locationAddress: 'Al Ruwais, north coast' });

    expect(screen.getByText('Al Ruwais, north coast')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /Open/ })).not.toBeInTheDocument();
  });
});

describe('schedule days', () => {
  it('names the days in week order instead of printing the stored codes', () => {
    renderListing({ activeDays: ['FRI', 'SUN', 'TUE'] });

    expect(screen.getByText('Sun, Tue, Fri')).toBeInTheDocument();
    expect(screen.queryByText(/FRI/)).not.toBeInTheDocument();
  });

  it('names them in Arabic on the Arabic page', async () => {
    await useArabic();
    renderListing({ activeDays: ['FRI', 'SUN', 'TUE'] });

    expect(screen.getByText('الأحد، الثلاثاء، الجمعة')).toBeInTheDocument();
    expect(screen.queryByText(/FRI|SUN|TUE/)).not.toBeInTheDocument();
  });

  it('reads full day names saved by older listings, and "Every day" for all seven', () => {
    const { unmount } = renderListing({ activeDays: ['Friday', 'Sunday'] });
    expect(screen.getByText('Sun, Fri')).toBeInTheDocument();
    unmount();

    renderListing({ activeDays: ['FRI', 'SUN', 'TUE', 'MON', 'WED', 'SAT', 'THU'] });
    expect(screen.getByText('Every day')).toBeInTheDocument();
  });
});

describe('counts and commas', () => {
  const hourly = { bookingType: 'HOURLY', pricingModel: 'PER_PERSON' } as const;

  it('counts hours and nights the Arabic way under the title', async () => {
    await useArabic();

    // Two of something is one word in Arabic, not "2 ساعات".
    let page = renderListing({ ...hourly, durationValue: 2 });
    expect(screen.getByText('ساعتان')).toBeInTheDocument();
    page.unmount();

    page = renderListing({ ...hourly, durationValue: 11 });
    expect(screen.getByText('11 ساعة')).toBeInTheDocument();
    page.unmount();

    page = renderListing({ durationValue: 2 });
    expect(screen.getByText('ليلتان')).toBeInTheDocument();
    page.unmount();

    renderListing({ durationValue: 5 });
    expect(screen.getByText('5 ليالٍ')).toBeInTheDocument();
  });

  it('keeps the English words for hours, nights, people and reviews', () => {
    let page = renderListing({ ...hourly, durationValue: 1 });
    expect(screen.getByText('1 hour')).toBeInTheDocument();
    expect(screen.getByText('1 person')).toBeInTheDocument();
    page.unmount();

    page = renderListing({ ...hourly, durationValue: 3 });
    expect(screen.getByText('3 hours')).toBeInTheDocument();
    page.unmount();

    page = renderListing({ durationValue: 1 });
    expect(screen.getByText('1 night')).toBeInTheDocument();
    page.unmount();

    renderListing({ durationValue: 2, avgRating: 4.5, _count: { reviews: 1234, bookings: 0, likes: 0 } });
    expect(screen.getByText('2 nights')).toBeInTheDocument();
    expect(screen.getByText('1,234 Reviews')).toBeInTheDocument();
  });

  it('joins the city and the country with the comma of the page language', async () => {
    const page = renderListing();
    expect(screen.getByText('Al Ruwais, Qatar')).toBeInTheDocument();
    page.unmount();

    await useArabic();
    renderListing();
    expect(screen.getByText('الرويس، قطر')).toBeInTheDocument();
  });
});

describe('Book bar', () => {
  it('prints the price in Arabic on the Arabic page, with no "QAR"', async () => {
    await useArabic();
    renderListing();

    const bar = bookBar();
    expect(bar).toHaveTextContent('يبدأ من');
    expect(bar).toHaveTextContent('2,500 ر.ق / وحدة · ليلة');
    expect(bar.textContent).not.toMatch(/[A-Za-z]/);
  });

  it('keeps the English price line', () => {
    renderListing();

    expect(bookBar()).toHaveTextContent('from');
    expect(bookBar()).toHaveTextContent('2,500 QAR / unit · night');
  });

  it('lets the price shrink beside the button and stays clear of the home indicator', () => {
    renderListing();

    const bar = bookBar();
    // Two columns: the price may shrink to nothing, the button keeps its width.
    expect(bar).toHaveClass('grid', 'grid-cols-[minmax(0,1fr)_auto]', 'jadwal-bar-safe');
    expect(bar.parentElement).toHaveClass('sticky', 'bottom-0', 'lg:hidden');
    expect(within(bar).getByRole('button', { name: 'Book Now' })).toBeInTheDocument();
  });

  it('Book stays on the Arabic site', async () => {
    await useArabic();
    renderListing();

    fireEvent.click(within(bookBar()).getByRole('button', { name: 'احجز الآن' }));
    expect(navigation.push).toHaveBeenCalledWith('/ar/activity/north-villa/book');
  });

  it('Book goes to the same English address as before', () => {
    renderListing();

    fireEvent.click(within(bookBar()).getByRole('button', { name: 'Book Now' }));
    expect(navigation.push).toHaveBeenCalledWith('/activity/north-villa/book');
  });
});

describe('text the host typed', () => {
  it('lets a long title wrap', () => {
    renderListing({ titleEn: `Villa ${'x'.repeat(200)}` });

    expect(screen.getByRole('heading', { level: 1 })).toHaveClass('user-text');
  });

  it('reads an English-only title, description and inclusion left to right on the Arabic page', async () => {
    await useArabic();
    renderListing({
      titleAr: '',
      descriptionAr: null,
      extraServices: [{ name: '2. Kitchen and dining area', price: 0 }],
    });

    expect(screen.getByText('North Villa', { selector: 'h1 span' })).toHaveAttribute('dir', 'ltr');
    expect(screen.getByText('A quiet villa by the sea.')).toHaveAttribute('dir', 'ltr');
    // The host's "2." stays, and stays in front.
    const inclusion = screen.getByText('2. Kitchen and dining area');
    expect(inclusion).toHaveAttribute('dir', 'ltr');
    expect(inclusion.parentElement).toHaveClass('user-text');
  });

  it('leaves Arabic text on the Arabic page alone', async () => {
    await useArabic();
    renderListing();

    expect(screen.getByText('فيلا الشمال', { selector: 'h1 span' })).not.toHaveAttribute('dir');
    expect(screen.getByText('فيلا هادئة على البحر.')).not.toHaveAttribute('dir');
  });
});

describe('rating stars', () => {
  it('fit five 44px targets in the box on a 320px phone', () => {
    renderListing();

    const star = screen.getByRole('button', { name: '1 star' });
    expect(star).toHaveClass('max-sm:h-11', 'max-sm:flex-1', 'max-sm:max-w-11');
    // 12px at the sides of the box, not 16px: the row is then 220px = 5 x 44px.
    expect(star.parentElement?.parentElement).toHaveClass('p-4', 'max-sm:px-3');
  });
});

describe('labels a screen reader says', () => {
  it('names the rating stars in the page language', async () => {
    const { unmount } = renderListing();
    expect(screen.getByRole('button', { name: '1 star' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '5 stars' })).toBeInTheDocument();
    unmount();

    await useArabic();
    renderListing();
    expect(screen.getByRole('button', { name: 'نجمة واحدة' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /star/ })).not.toBeInTheDocument();
  });

  it('names the photo viewer and its buttons in Arabic', async () => {
    await useArabic();
    renderListing({ gallery: ['https://img.example/1.jpg', 'https://img.example/2.jpg'] });

    fireEvent.click(screen.getByRole('button', { name: 'فتح الصورة بالحجم الكامل' }));

    const viewer = screen.getByRole('dialog', { name: 'معرض الصور' });
    expect(within(viewer).getByRole('button', { name: 'إغلاق' })).toHaveClass('max-sm:p-2.5'); // 44px to tap
    expect(within(viewer).getByRole('button', { name: 'التالي' })).toHaveClass('max-sm:p-2.5');
    expect(viewer).toHaveTextContent('1 / 2');
  });
});

describe('a listing that is gone', () => {
  it('says so in Arabic and goes back to the Arabic explore page', async () => {
    await useArabic();
    api.get.mockRejectedValue(new Error('gone'));
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <ActivityDetailClient slug="north-villa" initialActivity={null} />
      </QueryClientProvider>,
    );

    expect(await screen.findByRole('heading', { name: 'النشاط غير موجود' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'العودة للاستكشاف' }));
    expect(navigation.push).toHaveBeenCalledWith('/ar/explore');
  });
});
