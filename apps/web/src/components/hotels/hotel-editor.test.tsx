/**
 * The hotel editor as a whole, with the real texts and a stand-in for the
 * network.
 *
 * - An address with a hotel id that does not exist, or is not an id at all,
 *   says "not found" and offers no "Try again". Any other failure does.
 * - A save refused with 409 loads the hotel again, so the page shows its true state.
 * - Prices are in the hotel's own currency, and only the cities of the
 *   hotel's country are offered.
 * - A commission that is typed and not saved counts as unsaved work.
 * - The reason for refusing a hotel can be 300 characters long.
 */
// '@/lib/api' refuses to load without a base URL.
process.env.NEXT_PUBLIC_API_URL ||= 'https://api.example.test';

import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ToastProvider } from '@/components/toast';
import api from '@/lib/api';
import i18n from '@/lib/i18n';
import type { HotelDetail } from '@/lib/hotel-types';
import enVendor from '@/locales/en.vendor.json';
import HotelEditor from './hotel-editor';
import type { EditorMode } from './hotel-form';

jest.mock('next/dynamic', () => ({ // The admin panel is the real one. The map, the time wheel and the prices tab are empty boxes.
  __esModule: true,
  default: (load: () => unknown) =>
    String(load).includes('hotel-admin-panel') ? jest.requireActual('./hotel-admin-panel').default : () => null,
}));

// The editor's own strings, loaded the way the editor loads them.
i18n.addResourceBundle('en', 'translation', { vendor: enVendor }, true, true);
const t = i18n.getFixedT('en');
const en = (key: string, options?: Record<string, unknown>) => String(t(`vendor.hotels.${key}`, options ?? {}));

const hotelWith = (extra: Partial<HotelDetail> = {}, policy: Partial<HotelDetail['hotel']> = {}): HotelDetail => ({
  id: 'hotel-1',
  slug: 'pearl-hotel',
  status: 'PENDING',
  titleEn: 'Pearl Hotel',
  titleAr: 'فندق اللؤلؤة',
  descriptionEn: 'A quiet hotel by the sea.',
  descriptionAr: 'فندق هادئ على البحر.',
  cityId: 'city-doha',
  city: { id: 'city-doha', nameEn: 'Doha', nameAr: 'الدوحة' },
  countryId: 'country-qa',
  currency: 'QAR',
  locationAddress: 'Corniche Street',
  locationLat: 25.2854,
  locationLng: 51.531,
  coverImage: null,
  gallery: [],
  checkInTime: '15:00',
  checkOutTime: '12:00',
  roomTypes: [],
  goLive: { canGoLive: false, missing: ['STARS', 'PHOTO', 'ROOM_TYPE'] },
  createdAt: '2026-12-01T00:00:00.000Z',
  updatedAt: '2026-12-01T00:00:00.000Z',
  ...extra,
  hotel: {
    starRating: null,
    amenities: [],
    kidsFreeUnderAge: 0,
    freeKidsDontCount: false,
    extraBedPrice: null,
    breakfastPrice: null,
    freeCancelHours: 24,
    areaId: null,
    area: null,
    commissionPct: null,
    ...policy,
  },
});

const CITIES = [
  { id: 'city-doha', nameEn: 'Doha', nameAr: 'الدوحة', countryId: 'country-qa' },
  { id: 'city-wakra', nameEn: 'Al Wakrah', nameAr: 'الوكرة', countryId: 'country-qa' },
  { id: 'city-riyadh', nameEn: 'Riyadh', nameAr: 'الرياض', countryId: 'country-sa' },
];

/** An answer of the server with this HTTP status. */
const failure = (status: number, data: unknown = {}) => ({ response: { status, data } });

/**
 * Opens the editor. `detail` answers each request for the hotel: it gets the
 * number of the request (1 = first) and returns the hotel or throws.
 */
function open(mode: EditorMode, detail: (request: number) => HotelDetail) {
  const side = mode === 'admin' ? 'admin' : 'vendor';
  let requests = 0;
  jest.spyOn(api, 'get').mockImplementation(async (url: string) => {
    if (url === `/${side}/hotels/hotel-1`) return { data: detail(++requests) };
    if (url === '/catalog/cities') return { data: CITIES };
    // Areas of the city.
    return { data: [] };
  });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, retryDelay: 0 }, mutations: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <ToastProvider>
        <HotelEditor hotelId="hotel-1" mode={mode} backHref={`/${side}/hotels`} />
      </ToastProvider>
    </QueryClientProvider>,
  );
  return { requests: () => requests };
}

const field = (label: string) => screen.getByRole('group', { name: (name) => name.startsWith(label) });
const nameBox = () => within(field(en('details.titleEn'))).getByRole('textbox');
/** Sends the event the sidebars send before a language switch or a sign out. True = go on. */
const mayLeave = () => window.dispatchEvent(new Event('jadwal:before-leave', { cancelable: true }));
/** Whether the editor would stop the page from being closed. Asks the user nothing. */
const unsaved = () => {
  const closing = new Event('beforeunload', { cancelable: true });
  window.dispatchEvent(closing);
  return closing.defaultPrevented;
};

describe('a hotel that cannot be opened', () => {
  it.each([404, 400])('HTTP %i: says the hotel was not found, asks once and offers no "Try again"', async (status) => {
    const page = open('vendor', () => {
      throw failure(status);
    });
    expect(await screen.findByText(en('notFound'))).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: en('retry') })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: en('back') })).toHaveAttribute('href', '/vendor/hotels');
    expect(page.requests()).toBe(1);
  });

  it('any other failure: asks a second time by itself, then offers "Try again"', async () => {
    let down = true;
    const page = open('vendor', () => {
      if (down) throw failure(503);
      return hotelWith();
    });
    expect(await screen.findByText(en('loadFailed'))).toBeInTheDocument();
    expect(page.requests()).toBe(2);

    down = false;
    fireEvent.click(screen.getByRole('button', { name: en('retry') }));
    expect(await screen.findByRole('heading', { name: 'Pearl Hotel' })).toBeInTheDocument();
  });
});

describe('a save the server refuses', () => {
  async function saveNewName(status: number, data: unknown) {
    const page = open('vendor', (request) => (request === 1 ? hotelWith() : hotelWith({ status: 'INACTIVE' })));
    await screen.findByRole('heading', { name: 'Pearl Hotel' });
    jest.spyOn(api, 'patch').mockRejectedValue(failure(status, data));
    fireEvent.change(nameBox(), { target: { value: 'Pearl Hotel Doha' } });
    fireEvent.click(screen.getByRole('button', { name: en('save') }));
    return page;
  }

  it('409: shows the message and loads the hotel again', async () => {
    const page = await saveNewName(409, { errorCode: 'HOTEL.NOT_READY', params: { missing: 'PHOTO' } });
    expect(await screen.findByText(en('errors.NOT_READY', { missing: en('missing.PHOTO') }))).toBeInTheDocument();
    await waitFor(() => expect(page.requests()).toBe(2));
    // The page now shows the state the server has. What was typed is still there.
    expect(await screen.findByText(en('status.INACTIVE'))).toBeInTheDocument();
    expect(nameBox()).toHaveValue('Pearl Hotel Doha');
  });

  it('any other refusal: shows the message and keeps the page as it is', async () => {
    const page = await saveNewName(400, { errorCode: 'HOTEL.CITY_NOT_IN_COUNTRY' });
    expect(await screen.findByText(en('errors.CITY_NOT_IN_COUNTRY'))).toBeInTheDocument();
    expect(page.requests()).toBe(1);
  });
});

describe('what the hotel itself says', () => {
  it('prints prices in the currency of the hotel', async () => {
    open('vendor', () => hotelWith({ currency: 'SAR', countryId: 'country-sa', cityId: 'city-riyadh', city: CITIES[2] }));
    await screen.findByRole('heading', { name: 'Pearl Hotel' });
    expect(within(field(en('details.extraBed'))).getByText('SAR')).toBeInTheDocument();
    expect(within(field(en('details.breakfast'))).getByText('SAR')).toBeInTheDocument();
    expect(screen.queryByText('QAR')).not.toBeInTheDocument();
  });

  it('offers the cities of the hotel\'s country only', async () => {
    open('vendor', () => hotelWith());
    await screen.findByRole('heading', { name: 'Pearl Hotel' });
    const city = field(en('details.city'));
    // The list of cities arrives a moment after the hotel.
    await waitFor(() => {
      fireEvent.click(within(city).getByRole('button', { name: 'Doha' }));
      expect(screen.getByRole('button', { name: 'Al Wakrah' })).toBeInTheDocument();
    });
    expect(screen.queryByRole('button', { name: 'Riyadh' })).not.toBeInTheDocument();
  });

  it('ties each tab to its panel', async () => {
    open('vendor', () => hotelWith());
    await screen.findByRole('heading', { name: 'Pearl Hotel' });
    const details = screen.getByRole('tab', { name: en('tabs.details') });
    expect(details).toHaveAttribute('aria-controls', 'hotel-panel-details');
    expect(screen.getByRole('tabpanel', { name: en('tabs.details') })).toHaveAttribute('id', 'hotel-panel-details');
    // The prices panel is only in the page once its tab was opened.
    const prices = screen.getByRole('tab', { name: en('tabs.prices') });
    expect(prices).not.toHaveAttribute('aria-controls');
    fireEvent.click(prices);
    expect(prices).toHaveAttribute('aria-controls', 'hotel-panel-prices');
    expect(document.getElementById('hotel-panel-prices')).toBeInTheDocument();
  });
});

describe('the admin side', () => {
  let confirm: jest.SpyInstance;
  beforeEach(() => {
    // The user answers "stay".
    confirm = jest.spyOn(window, 'confirm').mockReturnValue(false);
  });

  async function openAdmin(policy: Partial<HotelDetail['hotel']> = {}) {
    open('admin', () => hotelWith({}, policy));
    await screen.findByRole('heading', { name: 'Pearl Hotel' });
    return (await screen.findByLabelText(en('admin.commission'))) as HTMLInputElement;
  }

  it('counts a commission that is typed and not saved as unsaved work', async () => {
    const box = await openAdmin();
    expect(mayLeave()).toBe(true);
    expect(confirm).not.toHaveBeenCalled();

    fireEvent.change(box, { target: { value: '12.5' } });
    await waitFor(() => expect(mayLeave()).toBe(false));
    expect(confirm).toHaveBeenCalledWith(en('unsaved'));

    // Back to the saved value: nothing is unsaved any more.
    fireEvent.change(box, { target: { value: '' } });
    await waitFor(() => expect(mayLeave()).toBe(true));
  });

  it('also counts a commission that cannot be read, and says how to write one', async () => {
    const box = await openAdmin({ commissionPct: '10.00' });
    expect(box).toHaveValue('10');
    expect(screen.getByRole('button', { name: en('admin.commissionSave') })).toBeDisabled();

    fireEvent.change(box, { target: { value: '1.234' } });
    expect(screen.getByText('Enter a percentage from 0 to 100 with at most 2 decimals.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: en('admin.commissionSave') })).toBeDisabled();
    await waitFor(() => expect(mayLeave()).toBe(false));
  });

  it('saves a new commission and is clean again', async () => {
    const box = await openAdmin();
    const patch = jest.spyOn(api, 'patch').mockResolvedValue({ data: hotelWith({}, { commissionPct: '12.50' }) });
    fireEvent.change(box, { target: { value: '12.5' } });
    await waitFor(() => expect(unsaved()).toBe(true));
    fireEvent.click(screen.getByRole('button', { name: en('admin.commissionSave') }));
    await waitFor(() => expect(patch).toHaveBeenCalledWith('/admin/hotels/hotel-1/commission', { commissionPct: 12.5 }));
    expect(await screen.findByText(en('admin.commissionSaved'))).toBeInTheDocument();
    await waitFor(() => expect(unsaved()).toBe(false));
    expect(mayLeave()).toBe(true);
    expect(confirm).not.toHaveBeenCalled();
  });

  it('takes a reason of up to 300 characters for refusing the hotel', async () => {
    await openAdmin();
    fireEvent.click(screen.getByRole('button', { name: en('admin.refuse') }));
    const dialog = screen.getByRole('dialog', { name: en('admin.confirm.BLOCKED') });
    expect(within(dialog).getByRole('textbox')).toHaveAttribute('maxlength', '300');
    // Escape answers like Cancel.
    await act(async () => {
      fireEvent.keyDown(window, { key: 'Escape' });
    });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('reads left to right whatever the page around it does', async () => {
    await openAdmin();
    expect(screen.getByRole('heading', { name: 'Pearl Hotel' }).closest('[dir]')).toHaveAttribute('dir', 'ltr');
  });
});
