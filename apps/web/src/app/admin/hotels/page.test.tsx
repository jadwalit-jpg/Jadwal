/**
 * Admin → Hotels list.
 *
 * Each hotel shows its vendor, city / area, stars, room types (with how many
 * wait for approval), lowest price, commission and status, and links to its
 * editor. The line at the top says whether customers can see Stays. Search,
 * the status filter and the pager ask the server for the right page.
 *
 * jsdom applies no CSS, so the phone cards and the desktop table are both in
 * the page: the checks below read the table.
 */
// '@/lib/api' refuses to load without a base URL.
process.env.NEXT_PUBLIC_API_URL ||= 'https://api.example.test';

import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import api from '@/lib/api';
import type { HotelListResponse, HotelSummary } from '@/lib/hotel-types';
import { HotelsList } from './page';

const hotel = (n: number, extra: Partial<HotelSummary> = {}): HotelSummary => ({
  id: `hotel-${n}`,
  slug: `hotel-${n}`,
  status: 'ACTIVE',
  titleEn: `Hotel ${n}`,
  titleAr: `فندق ${n}`,
  coverImage: null,
  city: { id: 'city-doha', nameEn: 'Doha', nameAr: 'الدوحة' },
  area: null,
  starRating: null,
  roomTypeCount: 0,
  pendingRoomTypes: 0,
  fromPrice: '0.00',
  currency: 'QAR',
  createdAt: '2026-12-01T00:00:00.000Z',
  vendor: { id: 'vendor-1', businessNameEn: 'Sea Hotels', businessNameAr: null, slug: 'sea-hotels' },
  commissionPct: null,
  ...extra,
});

const pearl = hotel(1, {
  titleEn: 'Pearl Hotel',
  status: 'PENDING',
  coverImage: 'https://cdn.example.com/pearl.jpg',
  area: { id: 'area-1', nameEn: 'West Bay', nameAr: 'الخليج الغربي' },
  starRating: 4,
  roomTypeCount: 3,
  pendingRoomTypes: 1,
  fromPrice: '450.00',
  commissionPct: '12.50',
});

const listOf = (data: HotelSummary[], extra: Partial<HotelListResponse> = {}): HotelListResponse => ({
  data,
  total: data.length,
  page: 1,
  limit: 20,
  totalPages: 1,
  ...extra,
});

/** The hotel list requests, newest last, as "page=1&limit=20&..." strings. */
let asked: string[] = [];
/** Every address the screen asked the API for. */
let urls: string[] = [];

function open({
  list = listOf([pearl, hotel(2)]),
  staysEnabled = false,
  failList = false,
}: { list?: HotelListResponse | ((query: URLSearchParams) => HotelListResponse); staysEnabled?: boolean; failList?: boolean } = {}) {
  asked = [];
  urls = [];
  jest.spyOn(api, 'get').mockImplementation(async (url: string) => {
    urls.push(url);
    if (url.startsWith('/admin/hotels?')) {
      const query = url.slice('/admin/hotels?'.length);
      asked.push(query);
      if (failList) throw new Error('down');
      return { data: typeof list === 'function' ? list(new URLSearchParams(query)) : list };
    }
    if (url === '/admin/settings/platform') return { data: { staysEnabled } };
    throw new Error(`Unexpected request: ${url}`);
  });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <HotelsList />
    </QueryClientProvider>,
  );
}

/** The table row of one hotel. */
const row = async (name: string) => {
  const table = await screen.findByRole('table');
  return within(table).getByText(name).closest('tr') as HTMLElement;
};

describe('HotelsList', () => {
  it('shows what an admin needs to know about each hotel', async () => {
    open();
    const first = await row('Pearl Hotel');
    expect(within(first).getByText('Sea Hotels')).toBeInTheDocument();
    expect(within(first).getByText('Doha / West Bay')).toBeInTheDocument();
    expect(within(first).getByRole('img', { name: '4 of 5 stars' })).toBeInTheDocument();
    expect(within(first).getByText('3')).toBeInTheDocument();
    expect(within(first).getByText('1 waiting')).toBeInTheDocument();
    expect(within(first).getByText('12.5%')).toBeInTheDocument();
    expect(within(first).getByText('Waiting for approval')).toBeInTheDocument();
    expect(within(first).getByRole('link', { name: 'Open Pearl Hotel' })).toHaveAttribute('href', '/admin/hotels/hotel-1');
    expect(within(first).getByText('450 QAR')).toBeInTheDocument();
  });

  it("prints each price in the hotel's own currency, without asking for cities or countries", async () => {
    // Two hotels of the same city row: only the row's own currency can tell them apart.
    open({
      list: listOf([
        hotel(1, { titleEn: 'Pearl Hotel', fromPrice: '12500.00', currency: 'QAR' }),
        hotel(2, { titleEn: 'Marina Hotel', fromPrice: '540.50', currency: 'AED' }),
      ]),
    });
    expect(within(await row('Pearl Hotel')).getByText('12,500 QAR')).toBeInTheDocument();
    expect(within(await row('Marina Hotel')).getByText('540.50 AED')).toBeInTheDocument();
    await screen.findByText(/Stays is OFF/);
    expect(urls.sort()).toEqual(['/admin/hotels?page=1&limit=20', '/admin/settings/platform']);
  });

  it('uses plain words where a hotel has nothing set yet', async () => {
    open();
    const second = await row('Hotel 2');
    expect(within(second).getByText('Doha')).toBeInTheDocument();
    expect(within(second).getByText('Not set')).toBeInTheDocument();
    expect(within(second).getByText('No price yet')).toBeInTheDocument();
    expect(within(second).getByText("Vendor's usual")).toBeInTheDocument();
    expect(within(second).getByText('Live')).toBeInTheDocument();
    expect(within(second).queryByText(/waiting/)).not.toBeInTheDocument();
  });

  it('says that Stays is off for customers and links to Settings', async () => {
    open({ staysEnabled: false });
    expect(await screen.findByText(/Stays is OFF\. Customers cannot see hotels yet\./)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Change in Settings' })).toHaveAttribute('href', '/admin/settings');
  });

  it('says that Stays is on for customers', async () => {
    open({ staysEnabled: true });
    expect(await screen.findByText(/Stays is ON\. Customers can see hotels that are live\./)).toBeInTheDocument();
  });

  it('links to the new hotel form', async () => {
    open();
    expect(screen.getByRole('link', { name: 'New hotel' })).toHaveAttribute('href', '/admin/hotels/new');
  });

  it('asks for the first page of 20 hotels', async () => {
    open();
    await row('Pearl Hotel');
    expect(asked).toEqual(['page=1&limit=20']);
  });

  it('searches after a short pause and goes back to page 1', async () => {
    open({ list: (query) => listOf([pearl], { page: Number(query.get('page')), total: 45, totalPages: 3 }) });
    await row('Pearl Hotel');
    fireEvent.click(screen.getByRole('button', { name: 'Next page' }));
    await waitFor(() => expect(asked.at(-1)).toBe('page=2&limit=20'));

    fireEvent.change(screen.getByLabelText('Search hotels'), { target: { value: ' pearl ' } });
    await waitFor(() => expect(asked.at(-1)).toBe('page=1&limit=20&search=pearl'));
  });

  it('filters by status', async () => {
    open();
    await row('Pearl Hotel');
    fireEvent.click(screen.getByRole('button', { name: 'All statuses' }));
    fireEvent.click(screen.getByRole('button', { name: 'Waiting for approval' }));
    await waitFor(() => expect(asked.at(-1)).toBe('page=1&limit=20&status=PENDING'));
  });

  it('moves between pages and shows which hotels are on screen', async () => {
    open({ list: (query) => listOf([pearl], { page: Number(query.get('page')), total: 45, totalPages: 3 }) });
    await row('Pearl Hotel');
    expect(screen.getByText('Showing 1–20 of 45')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Previous page' })).toBeDisabled();

    fireEvent.click(screen.getByRole('button', { name: 'Next page' }));
    expect(await screen.findByText('Showing 21–40 of 45')).toBeInTheDocument();
    expect(screen.getByText('2 / 3')).toBeInTheDocument();
  });

  it('goes to the last page when the page asked for is gone', async () => {
    let shrunk = false;
    open({
      list: (query) => {
        const page = Number(query.get('page'));
        if (!shrunk) return listOf([pearl], { page, total: 21, totalPages: 2 });
        return listOf(page === 1 ? [pearl] : [], { page, total: 1, totalPages: 1 });
      },
    });
    await row('Pearl Hotel');

    // Hotels were removed while the admin was reading page 1.
    shrunk = true;
    fireEvent.click(screen.getByRole('button', { name: 'Next page' }));
    await waitFor(() => expect(asked).toEqual(['page=1&limit=20', 'page=2&limit=20', 'page=1&limit=20']));
    await row('Pearl Hotel');
  });

  it('is made for a finger on a phone: 16 px search text and 44 px page arrows', async () => {
    open({ list: (query) => listOf([pearl], { page: Number(query.get('page')), total: 45, totalPages: 3 }) });
    await row('Pearl Hotel');
    // jsdom applies no CSS, so the classes are what can be checked here.
    // iOS zooms the page when an input with text under 16 px gets focus.
    expect(screen.getByLabelText('Search hotels')).toHaveClass('text-base', 'sm:text-sm');
    for (const name of ['Previous page', 'Next page']) {
      expect(screen.getByRole('button', { name })).toHaveClass('min-h-11', 'min-w-11');
    }
  });

  it('says so when there are no hotels yet', async () => {
    open({ list: listOf([]) });
    expect(await screen.findByText('No hotels yet. Use "New hotel" to add the first one.')).toBeInTheDocument();
  });

  it('says so when nothing matches the filter', async () => {
    open({ list: (query) => listOf(query.get('status') ? [] : [pearl]) });
    await row('Pearl Hotel');
    fireEvent.click(screen.getByRole('button', { name: 'All statuses' }));
    fireEvent.click(screen.getByRole('button', { name: 'Refused' }));
    expect(await screen.findByText('No hotels match your search.')).toBeInTheDocument();
  });

  it('offers to try again when the list cannot be loaded', async () => {
    open({ failList: true });
    expect(await screen.findByText(/Could not load the hotels\./)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(asked).toHaveLength(2));
  });
});
