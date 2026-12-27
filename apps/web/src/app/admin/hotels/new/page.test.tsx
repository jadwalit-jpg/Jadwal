/**
 * Admin → Hotels → New hotel.
 *
 * Only approved vendors are offered; the cities are those of the vendor's
 * country; area, stars and commission are optional; a hotel that was added
 * opens in its editor; the server's refusals are shown in plain words.
 */
// '@/lib/api' refuses to load without a base URL.
process.env.NEXT_PUBLIC_API_URL ||= 'https://api.example.test';

import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useRouter } from 'next/navigation';
import api from '@/lib/api';
import { NewHotelForm } from './page';

const seaHotels = {
  id: 'vendor-1',
  businessNameEn: 'Sea Hotels',
  countryId: 'qa',
  user: { email: 'owner@seahotels.example' },
  country: { nameEn: 'Qatar' },
};
const dubaiStays = {
  id: 'vendor-2',
  businessNameEn: 'Dubai Stays',
  countryId: 'ae',
  user: { email: 'hello@dubaistays.example' },
  country: { nameEn: 'United Arab Emirates' },
};

const CITIES = [
  { id: 'city-doha', nameEn: 'Doha', countryId: 'qa' },
  { id: 'city-wakra', nameEn: 'Al Wakrah', countryId: 'qa' },
  { id: 'city-dubai', nameEn: 'Dubai', countryId: 'ae' },
];

/** The API refusing a request. */
const refused = (data: Record<string, unknown>) => ({ isAxiosError: true, response: { status: 400, data } });

/** The vendor list requests, as "status=ACTIVE&limit=8..." strings. */
let vendorQueries: string[] = [];

function open(areas: { id: string; nameEn: string }[] = [{ id: 'area-1', nameEn: 'West Bay' }]) {
  vendorQueries = [];
  const get = jest.spyOn(api, 'get').mockImplementation(async (url: string) => {
    if (url.startsWith('/admin/vendors?')) {
      const query = url.slice('/admin/vendors?'.length);
      vendorQueries.push(query);
      const search = new URLSearchParams(query).get('search')?.toLowerCase() ?? '';
      return { data: { data: [seaHotels, dubaiStays].filter((v) => v.businessNameEn.toLowerCase().includes(search)) } };
    }
    if (url === '/admin/settings/cities') return { data: CITIES };
    if (url === '/admin/areas') return { data: areas };
    throw new Error(`Unexpected request: ${url}`);
  });
  const post = jest.spyOn(api, 'post').mockResolvedValue({ data: { id: 'hotel-9' } });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <NewHotelForm />
    </QueryClientProvider>,
  );
  return { get, post };
}

const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const click = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));

/** Pick the vendor, write both names and choose Doha. */
async function fillRequired() {
  fireEvent.click(await screen.findByRole('button', { name: /Sea Hotels/ }));
  type('Hotel name (English) *', ' Pearl Hotel ');
  type('Hotel name (Arabic) *', 'فندق اللؤلؤة');
  click('Choose a city');
  click('Doha');
}

describe('NewHotelForm', () => {
  it('offers approved vendors with their business name and email', async () => {
    open();
    expect(await screen.findByRole('button', { name: 'Sea Hotels owner@seahotels.example' })).toBeInTheDocument();
    expect(vendorQueries).toEqual(['status=ACTIVE&limit=8']);
  });

  it('searches vendors after a short pause', async () => {
    open();
    await screen.findByRole('button', { name: /Sea Hotels/ });
    fireEvent.change(screen.getByLabelText('Search vendors'), { target: { value: ' dubai ' } });
    await waitFor(() => expect(vendorQueries.at(-1)).toBe('status=ACTIVE&limit=8&search=dubai'));
    await waitFor(() => expect(screen.queryByRole('button', { name: /Sea Hotels/ })).not.toBeInTheDocument());
    expect(screen.getByRole('button', { name: /Dubai Stays/ })).toBeInTheDocument();
  });

  it("offers only the cities of the vendor's country", async () => {
    open();
    // No vendor yet: the city cannot be chosen.
    expect(screen.getByRole('button', { name: 'Choose a vendor first' })).toBeDisabled();

    fireEvent.click(await screen.findByRole('button', { name: /Sea Hotels/ }));
    expect(screen.getByText('owner@seahotels.example · Qatar')).toBeInTheDocument();
    click('Choose a city');
    expect(screen.getByRole('button', { name: 'Doha' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Al Wakrah' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Dubai' })).not.toBeInTheDocument();
  });

  it('forgets the city and the area when another vendor is chosen', async () => {
    const { post } = open();
    await fillRequired();
    click('Change');
    fireEvent.click(await screen.findByRole('button', { name: /Dubai Stays/ }));
    click('Add hotel');
    expect(screen.getByText('Choose a city.')).toBeInTheDocument();
    expect(post).not.toHaveBeenCalled();
  });

  it('adds the hotel with only what is needed and opens its editor', async () => {
    const { post } = open();
    await fillRequired();
    click('Add hotel');

    await waitFor(() =>
      expect(post).toHaveBeenCalledWith('/admin/hotels', {
        vendorId: 'vendor-1',
        titleEn: 'Pearl Hotel',
        titleAr: 'فندق اللؤلؤة',
        cityId: 'city-doha',
      }),
    );
    await waitFor(() => expect(useRouter().push).toHaveBeenCalledWith('/admin/hotels/hotel-9'));
  });

  it('sends the area, the stars and the commission when they are set', async () => {
    const { get, post } = open();
    await fillRequired();
    await waitFor(() => expect(get).toHaveBeenCalledWith('/admin/areas', { params: { cityId: 'city-doha' } }));
    click('No area');
    fireEvent.click(await screen.findByRole('button', { name: 'West Bay' }));
    click('4 stars');
    type('Commission %', '12.5');
    click('Add hotel');

    await waitFor(() =>
      expect(post).toHaveBeenCalledWith('/admin/hotels', {
        vendorId: 'vendor-1',
        titleEn: 'Pearl Hotel',
        titleAr: 'فندق اللؤلؤة',
        cityId: 'city-doha',
        areaId: 'area-1',
        starRating: 4,
        commissionPct: 12.5,
      }),
    );
  });

  it('clears the stars when the same star is tapped again', async () => {
    const { post } = open();
    await fillRequired();
    click('3 stars');
    expect(screen.getByText('3 of 5')).toBeInTheDocument();
    click('3 stars');
    expect(screen.getByText('Not set')).toBeInTheDocument();
    click('Add hotel');
    await waitFor(() => expect(post).toHaveBeenCalled());
    expect(post).toHaveBeenCalledWith('/admin/hotels', expect.not.objectContaining({ starRating: expect.anything() }));
  });

  it('says what is missing and does not ask the server', async () => {
    const { post } = open();
    await screen.findByRole('button', { name: /Sea Hotels/ });
    click('Add hotel');
    expect(screen.getByText('Choose a vendor.')).toBeInTheDocument();
    expect(screen.getAllByText('Write a name.')).toHaveLength(2);
    expect(screen.getByText('Choose a city.')).toBeInTheDocument();
    expect(post).not.toHaveBeenCalled();
  });

  it('refuses a name or a percent the server would refuse', async () => {
    const { post } = open();
    await fillRequired();
    type('Hotel name (English) *', 'Pearl Hotel #1');
    type('Commission %', '120');
    click('Add hotel');
    expect(screen.getByText("Use letters, numbers, spaces and - ' ( ) , . + & : only.")).toBeInTheDocument();
    expect(screen.getByText('Write a percent from 0 to 100, with at most 2 decimals.')).toBeInTheDocument();
    expect(post).not.toHaveBeenCalled();
  });

  it('tells the admin when the city has no areas yet', async () => {
    open([]);
    await fillRequired();
    expect(
      await screen.findByText('This city has no areas yet. You can add them under Countries & Cities and choose one later.'),
    ).toBeInTheDocument();
  });

  it.each([
    ['HOTEL.VENDOR_NOT_ACTIVE', 'This vendor is not approved, or the account is suspended. Choose an approved vendor.'],
    ['HOTEL.CITY_NOT_IN_COUNTRY', "This city is not in the vendor's country. Choose another city."],
    ['HOTEL.AREA_NOT_IN_CITY', 'This area is not in the chosen city. Choose another area.'],
    [
      'HOTEL.CATEGORY_NAME_TAKEN',
      'Another category already uses the name or slug of the Hotels category. Rename that category first, then add the hotel.',
    ],
  ])('shows %s in plain words', async (errorCode, words) => {
    const { post } = open();
    post.mockRejectedValue(refused({ statusCode: 400, message: 'Server words', errorCode }));
    await fillRequired();
    click('Add hotel');
    expect(await screen.findByRole('alert')).toHaveTextContent(words);
    expect(useRouter().push).not.toHaveBeenCalled();
    // The admin can correct the form and try again.
    expect(screen.getByRole('button', { name: 'Add hotel' })).toBeEnabled();
  });

  it("falls back to the server's message for any other error", async () => {
    const { post } = open();
    post.mockRejectedValue(refused({ statusCode: 400, message: 'A hotel with this name was just added.' }));
    await fillRequired();
    click('Add hotel');
    expect(await screen.findByRole('alert')).toHaveTextContent('A hotel with this name was just added.');
  });

  it('says so when the server gives no message at all', async () => {
    const { post } = open();
    post.mockRejectedValue(new Error('Network Error'));
    await fillRequired();
    click('Add hotel');
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not add the hotel.');
  });
});
