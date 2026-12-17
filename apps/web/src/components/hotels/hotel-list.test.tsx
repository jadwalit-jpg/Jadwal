/**
 * The vendor's list of hotels. Each hotel is priced in the currency of its
 * own country, which the server sends with the row. The list asks for nothing
 * else: no country list and no city list.
 */
// '@/lib/api' refuses to load without a base URL.
process.env.NEXT_PUBLIC_API_URL ||= 'https://api.example.test';

import { render, screen, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import api from '@/lib/api';
import i18n from '@/lib/i18n';
import type { HotelSummary } from '@/lib/hotel-types';
import enVendor from '@/locales/en.vendor.json';
import HotelList from './hotel-list';

jest.mock('@/context/auth-context', () => ({ // A signed-in vendor, without the real session code.
  useAuth: () => ({ user: { id: 'user-1' } }),
}));

i18n.addResourceBundle('en', 'translation', { vendor: enVendor }, true, true);

const row = (id: string, extra: Partial<HotelSummary>): HotelSummary => ({
  id,
  slug: id,
  status: 'ACTIVE',
  titleEn: `Hotel ${id}`,
  titleAr: `فندق ${id}`,
  coverImage: null,
  city: { id: 'city-1', nameEn: 'Doha', nameAr: 'الدوحة' },
  area: null,
  starRating: 4,
  roomTypeCount: 2,
  pendingRoomTypes: 0,
  fromPrice: '0.00',
  currency: 'QAR',
  createdAt: '2026-12-01T00:00:00.000Z',
  ...extra,
});

async function open(rows: HotelSummary[]) {
  const get = jest.spyOn(api, 'get').mockResolvedValue({ data: rows });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <HotelList />
    </QueryClientProvider>,
  );
  await screen.findByRole('heading', { name: rows[0].titleEn });
  return get;
}
const card = (name: string) => screen.getByRole('heading', { name }).closest('li') as HTMLElement;

describe('HotelList', () => {
  it('prints each price in the currency of its own hotel', async () => {
    const get = await open([
      row('a', { fromPrice: '12500.00', currency: 'QAR' }),
      row('b', { fromPrice: '540.50', currency: 'SAR' }),
      row('c', { fromPrice: '0.00', currency: 'AED' }),
    ]);
    expect(within(card('Hotel a')).getByText('From 12,500 QAR per night')).toBeInTheDocument();
    expect(within(card('Hotel b')).getByText('From 540.50 SAR per night')).toBeInTheDocument();
    expect(within(card('Hotel c')).getByText('No price on sale yet')).toBeInTheDocument();
    // One request serves the whole list.
    expect(get).toHaveBeenCalledTimes(1);
    expect(get).toHaveBeenCalledWith('/vendor/hotels');
  });

  it('reads the star rating out with its number', async () => {
    await open([row('a', { starRating: 4 })]);
    expect(within(card('Hotel a')).getByRole('img', { name: 'Star rating: 4' })).toBeInTheDocument();
  });
});
