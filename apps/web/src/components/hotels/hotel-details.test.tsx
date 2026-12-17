/**
 * The Details tab of the hotel editor, drawn with the real texts, the real
 * photo uploader and a stand-in for the API calls.
 *
 * - A save sends only what was changed.
 * - An amenity switched off and on again is not a change.
 * - A price that cannot be read shows the save bar and an error; nothing is sent.
 * - Nothing can be typed while a save is on its way.
 * - When the hotel is loaded again, unsaved changes stay and every other
 *   field follows the loaded hotel.
 * - Save waits for a photo that is still uploading. Discard drops it for good.
 * - A photo that is still uploading is unsaved work: the page asks before it is left.
 * - Boxes for English text read left to right on the Arabic screen too.
 * - Only a live hotel must keep its descriptions and its address.
 */
// '@/lib/api' refuses to load without a base URL.
process.env.NEXT_PUBLIC_API_URL ||= 'https://api.example.test';

import { useMemo, useState } from 'react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import api from '@/lib/api';
import { HOTEL_AMENITIES } from '@/lib/hotel-constants';
import i18n from '@/lib/i18n';
import type { HotelDetail, HotelDetailsInput } from '@/lib/hotel-types';
import arVendor from '@/locales/ar.vendor.json';
import enVendor from '@/locales/en.vendor.json';
import HotelDetails from './hotel-details';
import type { EditorMode } from './hotel-form';
import { HotelProvider, type HotelCtx, type TT } from './hotel-ui';

jest.mock('next/dynamic', () => ({ // The map, the time wheel and the admin panel are plain boxes here. They show what they were given.
  __esModule: true,
  default: (load: () => unknown) => {
    const source = String(load);
    if (source.includes('location-picker')) {
      return function MapSearch({ placeholder }: { placeholder?: string }) {
        return <input aria-label="map search" placeholder={placeholder} readOnly />;
      };
    }
    if (source.includes('time-picker')) {
      return function Time({ value, onChange }: { value: string; onChange: (value: string) => void }) {
        return <input aria-label="time" value={value} onChange={(e) => onChange(e.target.value)} />;
      };
    }
    return function AdminPanel({ dirty }: { dirty: boolean }) {
      return <div data-testid="admin-panel" data-dirty={String(dirty)} />;
    };
  },
}));

// The editor's own strings, loaded the way the editor loads them.
i18n.addResourceBundle('en', 'translation', { vendor: enVendor }, true, true);
i18n.addResourceBundle('ar', 'translation', { vendor: arVendor }, true, true);
const words = (lang: 'en' | 'ar'): TT => {
  const t = i18n.getFixedT(lang);
  return (key, options) => String(t(`vendor.hotels.${key}`, options ?? {}));
};
const en = words('en');

const photo = (n: number) => `https://cdn.example.com/hotel/${n}.jpg`;

/** A hotel as the admin creates it, with a few things filled in. */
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
    amenities: ['WIFI', 'PARKING', 'POOL'],
    kidsFreeUnderAge: 0,
    freeKidsDontCount: false,
    extraBedPrice: null,
    breakfastPrice: null,
    freeCancelHours: 24,
    areaId: null,
    area: null,
    ...policy,
  },
});

interface Calls {
  update: ReturnType<typeof jest.fn>;
  done: ReturnType<typeof jest.fn>;
  fail: ReturnType<typeof jest.fn>;
  setDirty: ReturnType<typeof jest.fn>;
  /** Puts another copy of the hotel on screen, as a reload does. */
  load: (hotel: HotelDetail) => void;
}

function open(start: HotelDetail, { mode = 'vendor', lang = 'en' }: { mode?: EditorMode; lang?: 'en' | 'ar' } = {}): Calls {
  const calls: Calls = {
    update: jest.fn(),
    done: jest.fn(),
    fail: jest.fn(),
    setDirty: jest.fn(),
    load: () => undefined,
  };
  const tt = words(lang);
  function Screen() {
    const [hotel, setHotel] = useState(start);
    calls.load = (next) => act(() => setHotel(next));
    const ctx = useMemo(
      () =>
        ({
          mode,
          lang,
          tt,
          api: { update: calls.update, areas: async () => [] },
          hotelId: 'hotel-1',
          currency: 'QAR',
          fail: calls.fail,
          done: calls.done,
          reload: () => undefined,
          setHotel,
          setDirty: calls.setDirty,
        }) as unknown as HotelCtx,
      [],
    );
    return (
      <HotelProvider value={ctx}>
        <HotelDetails hotel={hotel} cities={[]} />
      </HotelProvider>
    );
  }
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <Screen />
    </QueryClientProvider>,
  );
  return calls;
}

/** The box of the field with this label. */
const box = (label: string) =>
  within(screen.getByRole('group', { name: (name) => name.startsWith(label) })).getByRole('textbox') as HTMLInputElement;
const type = (label: string, value: string) => fireEvent.change(box(label), { target: { value } });
const saveButton = () => screen.queryByRole('button', { name: en('save') });
const amenity = (code: string) => screen.getByRole('button', { name: HOTEL_AMENITIES.find((a) => a.code === code)!.en });
/** Checks what the last save sent. */
const expectSent = (calls: Calls, body: HotelDetailsInput) => expect(calls.update).toHaveBeenLastCalledWith('hotel-1', body);

describe('saving the details', () => {
  it('shows no save bar until something is changed', () => {
    const calls = open(hotelWith());
    expect(saveButton()).not.toBeInTheDocument();
    expect(calls.setDirty).toHaveBeenLastCalledWith('details', false);
  });

  it('sends only what was changed, then shows the hotel the server answered with', async () => {
    const calls = open(hotelWith());
    calls.update.mockImplementation(async (_id: string, body: HotelDetailsInput) => hotelWith({ ...body } as Partial<HotelDetail>, { amenities: body.amenities }));
    type(en('details.titleEn'), ' Pearl Hotel Doha ');
    fireEvent.click(amenity('GYM'));
    expect(calls.setDirty).toHaveBeenLastCalledWith('details', true);

    fireEvent.click(saveButton()!);
    await waitFor(() => expect(calls.done).toHaveBeenCalledWith('saved'));
    expect(calls.update).toHaveBeenCalledTimes(1);
    // The amenities go in the order of the fixed list, not in the order they were tapped.
    expectSent(calls, { titleEn: 'Pearl Hotel Doha', amenities: ['WIFI', 'PARKING', 'POOL', 'GYM'] });
    await waitFor(() => expect(saveButton()).not.toBeInTheDocument());
    expect(box(en('details.titleEn'))).toHaveValue('Pearl Hotel Doha');
  });

  it('does not count an amenity that was switched off and on again', () => {
    const calls = open(hotelWith());
    fireEvent.click(amenity('WIFI'));
    expect(amenity('WIFI')).toHaveAttribute('aria-pressed', 'false');
    expect(saveButton()).toBeInTheDocument();

    fireEvent.click(amenity('WIFI'));
    expect(amenity('WIFI')).toHaveAttribute('aria-pressed', 'true');
    expect(saveButton()).not.toBeInTheDocument();
    expect(calls.setDirty).toHaveBeenLastCalledWith('details', false);
  });

  it.each(['0', '5.', '1.234'])('a price of "%s" in an empty box shows the save bar and an error, and nothing is sent', (typed) => {
    const calls = open(hotelWith());
    type(en('details.extraBed'), typed);
    expect(saveButton()).toBeInTheDocument();

    fireEvent.click(saveButton()!);
    expect(screen.getByText(en('form.price'))).toBeInTheDocument();
    expect(calls.update).not.toHaveBeenCalled();
    // Discard clears the box and the error.
    fireEvent.click(screen.getByRole('button', { name: en('discard') }));
    expect(box(en('details.extraBed'))).toHaveValue('');
    expect(screen.queryByText(en('form.price'))).not.toBeInTheDocument();
    expect(saveButton()).not.toBeInTheDocument();
  });

  it('lets nothing be changed while the save is on its way', async () => {
    const calls = open(hotelWith());
    let answer!: (hotel: HotelDetail) => void;
    calls.update.mockImplementation(() => new Promise<HotelDetail>((resolve) => (answer = resolve)));
    type(en('details.titleEn'), 'Pearl Hotel Doha');
    fireEvent.click(saveButton()!);

    await waitFor(() => expect(box(en('details.titleEn'))).toBeDisabled());
    expect(box(en('details.descriptionEn'))).toBeDisabled();
    expect(amenity('WIFI')).toBeDisabled();
    expect(screen.getByRole('button', { name: en('discard') })).toBeDisabled();

    await act(async () => answer(hotelWith({ titleEn: 'Pearl Hotel Doha' })));
    await waitFor(() => expect(box(en('details.titleEn'))).toBeEnabled());
    expect(box(en('details.titleEn'))).toHaveValue('Pearl Hotel Doha');
  });

  it('hands a failed save to the editor and keeps what was typed', async () => {
    const calls = open(hotelWith());
    const refused = { response: { status: 409, data: { errorCode: 'HOTEL.NOT_READY' } } };
    calls.update.mockRejectedValue(refused);
    const failed: unknown[] = [];
    calls.fail.mockImplementation((err: unknown) => failed.push(err));
    type(en('details.titleEn'), 'Pearl Hotel Doha');
    fireEvent.click(saveButton()!);
    // The error itself, so the editor can read its status.
    await waitFor(() => expect(failed).toEqual([refused]));
    expect(box(en('details.titleEn'))).toHaveValue('Pearl Hotel Doha');
    expect(saveButton()).toBeEnabled();
  });
});

describe('the hotel is loaded again while the form has unsaved changes', () => {
  it('keeps what the user changed and shows the loaded hotel everywhere else', async () => {
    const calls = open(hotelWith());
    calls.update.mockImplementation(async () => hotelWith());
    type(en('details.descriptionEn'), 'Fifty rooms, a pool and a private beach.');

    // The other side renamed the hotel and switched an amenity off.
    calls.load(hotelWith({ titleEn: 'Pearl Hotel Doha' }, { amenities: ['PARKING', 'POOL'] }));
    expect(box(en('details.titleEn'))).toHaveValue('Pearl Hotel Doha');
    expect(amenity('WIFI')).toHaveAttribute('aria-pressed', 'false');
    expect(box(en('details.descriptionEn'))).toHaveValue('Fifty rooms, a pool and a private beach.');

    // The save sends the user's change only, so the new name and amenities are not undone.
    fireEvent.click(saveButton()!);
    await waitFor(() => expect(calls.update).toHaveBeenCalledTimes(1));
    expectSent(calls, { descriptionEn: 'Fifty rooms, a pool and a private beach.' });
  });

  it('does not send back a field that was touched and left as it was', async () => {
    const calls = open(hotelWith());
    calls.update.mockImplementation(async () => hotelWith());
    type(en('details.address'), 'New address');
    // Touched, not changed: Wi-Fi off and on again, a space after the description.
    fireEvent.click(amenity('WIFI'));
    fireEvent.click(amenity('WIFI'));
    type(en('details.descriptionEn'), 'A quiet hotel by the sea. ');

    // The other side added the gym and wrote a new description.
    calls.load(hotelWith({ descriptionEn: 'Fifty rooms by the sea.' }, { amenities: ['WIFI', 'PARKING', 'POOL', 'GYM'] }));
    expect(amenity('GYM')).toHaveAttribute('aria-pressed', 'true');
    expect(box(en('details.descriptionEn'))).toHaveValue('Fifty rooms by the sea.');

    fireEvent.click(saveButton()!);
    await waitFor(() => expect(calls.update).toHaveBeenCalledTimes(1));
    expectSent(calls, { locationAddress: 'New address' });
  });

  it('keeps a half-typed box as it is when the other side did not change that field', () => {
    const calls = open(hotelWith());
    type(en('details.address'), 'New address');
    type(en('details.titleEn'), 'Pearl Hotel ');
    type(en('details.kidsAge'), '');
    fireEvent.click(saveButton()!);
    const age = screen.getByRole('group', { name: (name) => name.startsWith(en('details.kidsAge')) });
    expect(within(age).getByText(en('form.number', { min: 0, max: 17 }))).toBeInTheDocument();

    // Loaded again with nothing of these changed: the boxes and the message stay.
    calls.load(hotelWith({}, { starRating: 4 }));
    expect(box(en('details.titleEn'))).toHaveValue('Pearl Hotel ');
    expect(box(en('details.kidsAge'))).toHaveValue('');
    expect(within(age).getByText(en('form.number', { min: 0, max: 17 }))).toBeInTheDocument();

    // The other side sets the age: the box shows it and the message about the empty box goes.
    calls.load(hotelWith({}, { starRating: 4, kidsFreeUnderAge: 5 }));
    expect(box(en('details.kidsAge'))).toHaveValue('5');
    expect(within(age).queryByText(en('form.number', { min: 0, max: 17 }))).not.toBeInTheDocument();
    expect(box(en('details.address'))).toHaveValue('New address');
    expect(calls.update).not.toHaveBeenCalled();
  });

  it('follows the loaded hotel when nothing was changed', () => {
    const calls = open(hotelWith());
    calls.load(hotelWith({ titleEn: 'Pearl Hotel Doha' }));
    expect(box(en('details.titleEn'))).toHaveValue('Pearl Hotel Doha');
    expect(saveButton()).not.toBeInTheDocument();
  });
});

describe('photos', () => {
  const uploaded = 'https://cdn.example.com/new/lobby.webp';
  let finish!: () => void;

  beforeEach(() => {
    // jsdom has no object URLs. The uploader only needs a text for the preview.
    URL.createObjectURL = () => 'blob:lobby';
    URL.revokeObjectURL = () => undefined;
    jest.spyOn(api, 'post').mockImplementation(
      () => new Promise((resolve) => (finish = () => resolve({ data: { url: uploaded } }))),
    );
  });

  /** Picks one photo. A GIF skips the compression step, which needs a real canvas. */
  async function pickPhoto() {
    const input = document.querySelector('input[type="file"]') as HTMLInputElement;
    fireEvent.change(input, { target: { files: [new File(['GIF89a'], 'lobby.gif', { type: 'image/gif' })] } });
    await waitFor(() => expect(api.post).toHaveBeenCalled());
  }

  it('waits with the save until the photo is uploaded, then saves it as the cover', async () => {
    const calls = open(hotelWith());
    calls.update.mockImplementation(async () => hotelWith({ titleEn: 'Pearl Hotel Doha', coverImage: uploaded }));
    type(en('details.titleEn'), 'Pearl Hotel Doha');
    await pickPhoto();

    expect(saveButton()).toBeDisabled();
    expect(screen.getByRole('status')).toHaveTextContent(en('form.photosUploading'));
    fireEvent.click(saveButton()!);
    expect(calls.update).not.toHaveBeenCalled();

    await act(async () => finish());
    await waitFor(() => expect(saveButton()).toBeEnabled());
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
    fireEvent.click(saveButton()!);
    await waitFor(() => expect(calls.update).toHaveBeenCalledTimes(1));
    expectSent(calls, { titleEn: 'Pearl Hotel Doha', coverImage: uploaded });
  });

  it('counts a photo that is still uploading as unsaved work, with nothing else changed', async () => {
    const calls = open(hotelWith({ coverImage: photo(1) }), { mode: 'admin' });
    expect(calls.setDirty).toHaveBeenLastCalledWith('details', false);
    await pickPhoto();

    // The page asks before it is left, and the status buttons wait.
    await waitFor(() => expect(calls.setDirty).toHaveBeenLastCalledWith('details', true));
    expect(screen.getByTestId('admin-panel')).toHaveAttribute('data-dirty', 'true');
    expect(saveButton()).toBeDisabled();
    expect(screen.getByRole('status')).toHaveTextContent(en('form.photosUploading'));

    await act(async () => finish());
    await waitFor(() => expect(saveButton()).toBeEnabled());
    expect(calls.setDirty).toHaveBeenLastCalledWith('details', true);
  });

  it('Discard also takes away the tile of an upload that failed', async () => {
    jest.spyOn(api, 'post').mockImplementation(() => Promise.reject(new Error('upload refused')));
    open(hotelWith({ coverImage: photo(1) }));
    await pickPhoto();
    await waitFor(() => expect(screen.getAllByRole('img')).toHaveLength(2));
    await waitFor(() => expect(screen.queryByRole('status')).not.toBeInTheDocument());

    type(en('details.titleEn'), 'Pearl Hotel Doha');
    fireEvent.click(screen.getByRole('button', { name: en('discard') }));
    expect(screen.getAllByRole('img')).toHaveLength(1);
    expect(saveButton()).not.toBeInTheDocument();
  });

  it('Discard during an upload drops the photo, also when the upload finishes later', async () => {
    const calls = open(hotelWith({ coverImage: photo(1) }));
    type(en('details.titleEn'), 'Pearl Hotel Doha');
    await pickPhoto();
    expect(screen.getAllByRole('img')).toHaveLength(2);

    fireEvent.click(screen.getByRole('button', { name: en('discard') }));
    expect(saveButton()).not.toBeInTheDocument();
    expect(screen.getAllByRole('img')).toHaveLength(1);

    await act(async () => finish());
    expect(screen.getAllByRole('img')).toHaveLength(1);
    expect(saveButton()).not.toBeInTheDocument();
    expect(calls.setDirty).toHaveBeenLastCalledWith('details', false);

    // The next change can be saved: nothing is uploading for the new list.
    type(en('details.titleEn'), 'Pearl Hotel Doha');
    expect(saveButton()).toBeEnabled();
  });

  it('keeps a photo that is still uploading when the hotel is loaded again', async () => {
    const calls = open(hotelWith({ coverImage: photo(1) }));
    await pickPhoto();
    calls.load(hotelWith({ coverImage: photo(1), titleEn: 'Pearl Hotel Doha' }));
    expect(screen.getAllByRole('img')).toHaveLength(2);

    await act(async () => finish());
    await waitFor(() => expect(saveButton()).toBeEnabled());
    calls.update.mockImplementation(async () => hotelWith({ coverImage: photo(1), gallery: [uploaded] }));
    fireEvent.click(saveButton()!);
    await waitFor(() => expect(calls.update).toHaveBeenCalledTimes(1));
    expectSent(calls, { gallery: [uploaded] });
  });
});

describe('photos: the hotel is loaded again with other photos during an upload', () => {
  const uploaded = 'https://cdn.example.com/new/lobby.webp';
  let finish!: () => void;

  beforeEach(() => {
    URL.createObjectURL = () => 'blob:lobby';
    URL.revokeObjectURL = () => undefined;
    jest.spyOn(api, 'post').mockImplementation(
      () => new Promise((resolve) => (finish = () => resolve({ data: { url: uploaded } }))),
    );
  });

  it('keeps the list on screen, so the photo that is uploading is not lost', async () => {
    const calls = open(hotelWith({ coverImage: photo(1) }));
    const input = document.querySelector('input[type="file"]') as HTMLInputElement;
    fireEvent.change(input, { target: { files: [new File(['GIF89a'], 'lobby.gif', { type: 'image/gif' })] } });
    await waitFor(() => expect(api.post).toHaveBeenCalled());

    // The other side added a photo meanwhile.
    calls.load(hotelWith({ coverImage: photo(1), gallery: [photo(2)] }));
    expect(screen.getAllByRole('img')).toHaveLength(2);

    await act(async () => finish());
    await waitFor(() => expect(saveButton()).toBeEnabled());
    calls.update.mockImplementation(async () => hotelWith({ coverImage: photo(1), gallery: [uploaded] }));
    fireEvent.click(saveButton()!);
    await waitFor(() => expect(calls.update).toHaveBeenCalledTimes(1));
    // The form keeps its own list during an upload: this save is the list on screen.
    expectSent(calls, { gallery: [uploaded] });
  });
});

describe('texts that may be emptied', () => {
  it('lets a hotel that is not live empty its description and address, as the server does', async () => {
    const calls = open(hotelWith({ status: 'PENDING' }));
    calls.update.mockImplementation(async () => hotelWith({ descriptionEn: '', locationAddress: '' }));
    type(en('details.descriptionEn'), '');
    type(en('details.address'), ' ');
    fireEvent.click(saveButton()!);
    await waitFor(() => expect(calls.update).toHaveBeenCalledTimes(1));
    expectSent(calls, { descriptionEn: '', locationAddress: '' });
  });

  it('stops a live hotel from losing them, with a message at the field', () => {
    const calls = open(hotelWith({ status: 'ACTIVE' }));
    type(en('details.descriptionEn'), '');
    fireEvent.click(saveButton()!);
    const field = screen.getByRole('group', { name: (name) => name.startsWith(en('details.descriptionEn')) });
    expect(within(field).getByText(en('form.required'))).toBeInTheDocument();
    // The message is tied to the field for screen readers.
    expect(field).toHaveAccessibleDescription(en('form.required'));
    expect(calls.update).not.toHaveBeenCalled();
  });
});

describe('small things on the page', () => {
  it('gives the map search a text in the language of the screen', () => {
    open(hotelWith());
    expect(screen.getByLabelText('map search')).toHaveAttribute('placeholder', "Search for the hotel's address");
  });

  it('prints that text in Arabic on the Arabic screen', () => {
    open(hotelWith(), { lang: 'ar' });
    expect(screen.getByLabelText('map search')).toHaveAttribute('placeholder', 'ابحث عن عنوان الفندق');
  });

  it('keeps boxes for English text left to right on the Arabic screen, and Arabic ones right to left', () => {
    const ar = words('ar');
    open(hotelWith(), { lang: 'ar' });
    const arBox = (key: string) =>
      within(screen.getByRole('group', { name: (name) => name.startsWith(ar(key)) })).getByRole('textbox');
    expect(arBox('details.titleEn')).toHaveAttribute('dir', 'ltr');
    expect(arBox('details.descriptionEn')).toHaveAttribute('dir', 'ltr');
    expect(arBox('details.titleAr')).toHaveAttribute('dir', 'rtl');
    expect(arBox('details.descriptionAr')).toHaveAttribute('dir', 'rtl');
    // An address can be in either language: the browser decides by what is typed.
    expect(arBox('details.address')).toHaveAttribute('dir', 'auto');
  });

  it('reads the star rating out with its number', () => {
    open(hotelWith({}, { starRating: 4 }));
    expect(screen.getByRole('img', { name: `${en('details.stars')}: 4` })).toBeInTheDocument();
  });

  it('puts the star picker of an admin under the same lock as the rest of the form', async () => {
    const calls = open(hotelWith(), { mode: 'admin' });
    calls.update.mockImplementation(() => new Promise<HotelDetail>(() => undefined));
    fireEvent.click(screen.getByRole('button', { name: '4' }));
    // The status buttons wait for the save.
    expect(screen.getByTestId('admin-panel')).toHaveAttribute('data-dirty', 'true');
    fireEvent.click(saveButton()!);
    await waitFor(() => expect(screen.getByRole('button', { name: '5' })).toBeDisabled());
    expectSent(calls, { starRating: 4 });
  });
});
