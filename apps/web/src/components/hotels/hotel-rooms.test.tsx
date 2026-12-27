/**
 * The room type list of the hotel editor, drawn with the real texts and a
 * stand-in for the API calls.
 *
 * - Moving a room type: a second tap is not sent while the first move is on its
 *   way, and the next move starts from the order the server answered with.
 * - A refused room type shows the admin's reason and, for the vendor, what to do next.
 * - A room type that is switched on but has no rate on is not called "On sale".
 */
// '@/lib/api' refuses to load without a base URL.
process.env.NEXT_PUBLIC_API_URL ||= 'https://api.example.test';

import { useMemo, useState } from 'react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import i18n from '@/lib/i18n';
import type { HotelDetail, HotelRoomType } from '@/lib/hotel-types';
import arVendor from '@/locales/ar.vendor.json';
import enVendor from '@/locales/en.vendor.json';
import type { EditorMode } from './hotel-form';
import HotelRooms from './hotel-rooms';
import { HotelProvider, type HotelCtx, type TT } from './hotel-ui';

// The editor's own strings, loaded the way the editor loads them.
i18n.addResourceBundle('en', 'translation', { vendor: enVendor }, true, true);
i18n.addResourceBundle('ar', 'translation', { vendor: arVendor }, true, true);
const words = (lang: 'en' | 'ar'): TT => {
  const t = i18n.getFixedT(lang);
  return (key, options) => String(t(`vendor.hotels.${key}`, options ?? {}));
};

const room = (id: string, extra: Partial<HotelRoomType> = {}): HotelRoomType => ({
  id,
  nameEn: `Room ${id.toUpperCase()}`,
  nameAr: `غرفة ${id}`,
  descriptionEn: '',
  descriptionAr: '',
  photos: [],
  bedType: 'KING',
  sizeSqm: null,
  baseAdults: 2,
  maxAdults: 2,
  maxKids: 0,
  maxExtraBeds: 0,
  totalRooms: 5,
  minNights: 1,
  sortOrder: 0,
  status: 'ACTIVE',
  statusReason: null,
  approvedAt: '2026-12-01T00:00:00.000Z',
  rates: { refundable: { pricePerNight: '650.00', isActive: true }, nonRefundable: null },
  ...extra,
});

const hotelWith = (roomTypes: HotelRoomType[]) => ({ id: 'hotel-1', status: 'PENDING', roomTypes }) as unknown as HotelDetail;

type Stub = ReturnType<typeof jest.fn>;
interface Calls {
  orderRooms: Stub;
  roomStatus: Stub;
  removeRoom: Stub;
  done: Stub;
  fail: Stub;
  reload: Stub;
}

/** Draws the list. `setHotel` puts a hotel on screen as the editor does; `reload` does nothing, like a slow reload. */
function open(rooms: HotelRoomType[], { mode = 'vendor', lang = 'en' }: { mode?: EditorMode; lang?: 'en' | 'ar' } = {}): Calls {
  const calls: Calls = {
    orderRooms: jest.fn(),
    roomStatus: jest.fn(),
    removeRoom: jest.fn(),
    done: jest.fn(),
    fail: jest.fn(),
    reload: jest.fn(),
  };
  const tt = words(lang);
  function Screen() {
    const [hotel, setHotel] = useState(() => hotelWith(rooms));
    const ctx = useMemo(
      () =>
        ({
          mode,
          lang,
          tt,
          api: calls,
          hotelId: 'hotel-1',
          currency: 'QAR',
          fail: calls.fail,
          done: calls.done,
          reload: calls.reload,
          setHotel,
          setDirty: () => undefined,
        }) as unknown as HotelCtx,
      [],
    );
    return (
      <HotelProvider value={ctx}>
        <HotelRooms hotel={hotel} />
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

/** The card of one room type. */
const card = (name: string) => screen.getByRole('heading', { name }).closest('section') as HTMLElement;
/** The room type names in the order shown. */
const order = () => screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent);

describe('moving a room type', () => {
  const [a, b, c] = [room('a'), room('b'), room('c')];

  it('does not send a second tap while the first move is on its way, and then moves on from the new order', async () => {
    const calls = open([a, b, c]);
    let answer!: (rooms: HotelRoomType[]) => void;
    calls.orderRooms.mockImplementation(() => new Promise<HotelRoomType[]>((resolve) => (answer = resolve)));
    const down = () => screen.getByRole('button', { name: 'Move Room A down' });

    // Two taps before the screen could draw again.
    fireEvent.click(down());
    fireEvent.click(down());
    await waitFor(() => expect(calls.orderRooms).toHaveBeenCalled());
    await waitFor(() => expect(down()).toBeDisabled());
    expect(calls.orderRooms).toHaveBeenCalledTimes(1);
    expect(calls.orderRooms).toHaveBeenLastCalledWith('hotel-1', ['b', 'a', 'c']);

    // The answer goes on screen at once: the reload of the hotel never comes back in this test.
    await act(async () => answer([b, a, c]));
    expect(order()).toEqual(['Room B', 'Room A', 'Room C']);
    await waitFor(() => expect(calls.done).toHaveBeenCalledWith('rooms.moved'));
    await waitFor(() => expect(down()).toBeEnabled());
    expect(calls.orderRooms).toHaveBeenCalledTimes(1);

    // The next tap starts from the new order, so it cannot send the same list again.
    fireEvent.click(down());
    await waitFor(() => expect(calls.orderRooms).toHaveBeenCalledTimes(2));
    expect(calls.orderRooms).toHaveBeenLastCalledWith('hotel-1', ['b', 'c', 'a']);
    await act(async () => answer([b, c, a]));
    expect(order()).toEqual(['Room B', 'Room C', 'Room A']);
    await waitFor(() => expect(calls.done).toHaveBeenCalledTimes(2));
  });

  it('lets the arrows be used again after a move that failed', async () => {
    const calls = open([a, b, c]);
    calls.orderRooms.mockRejectedValueOnce(new Error('down')).mockResolvedValueOnce([b, a, c]);
    fireEvent.click(screen.getByRole('button', { name: 'Move Room A down' }));
    await waitFor(() => expect(calls.fail).toHaveBeenCalledTimes(1));
    expect(order()).toEqual(['Room A', 'Room B', 'Room C']);

    await waitFor(() => expect(screen.getByRole('button', { name: 'Move Room A down' })).toBeEnabled());
    fireEvent.click(screen.getByRole('button', { name: 'Move Room A down' }));
    await waitFor(() => expect(order()).toEqual(['Room B', 'Room A', 'Room C']));
    expect(calls.orderRooms).toHaveBeenCalledTimes(2);
  });

  it('sends one status change for two quick taps on Pause', async () => {
    const calls = open([a]);
    calls.roomStatus.mockResolvedValue({ ...a, status: 'INACTIVE' });
    const pause = screen.getByRole('button', { name: 'Pause' });
    fireEvent.click(pause);
    fireEvent.click(pause);
    await waitFor(() => expect(calls.done).toHaveBeenCalledWith('rooms.paused'));
    expect(calls.roomStatus).toHaveBeenCalledTimes(1);
    expect(calls.roomStatus).toHaveBeenCalledWith('hotel-1', 'a', { status: 'INACTIVE' });
    // The other actions still load the hotel again.
    expect(calls.reload).toHaveBeenCalledTimes(1);
  });
});

describe('a refused room type', () => {
  const reason = 'The photos are missing. Please add 3 photos of this room.';
  const refused = room('a', { status: 'BLOCKED', statusReason: reason });

  it('shows the vendor the reason and what to do next', () => {
    open([refused]);
    const box = within(card('Room A'));
    expect(box.getByText('Refused')).toBeInTheDocument();
    // The reason stands in its own <bdi>, so its words keep their order in any sentence.
    const shown = box.getByText(reason);
    expect(shown.tagName).toBe('BDI');
    expect(shown.parentElement).toHaveTextContent(`Not approved: ${reason} Change it and save to send it for review again.`);
  });

  it('keeps an English reason in one piece inside the Arabic sentence', () => {
    open([refused], { lang: 'ar' });
    const shown = screen.getByText(reason);
    expect(shown.tagName).toBe('BDI');
    expect(shown.parentElement).toHaveTextContent(`لم تتم الموافقة: ${reason} عدّله ثم احفظ ليعود إلى المراجعة.`);
  });

  it('shows an admin the reason without the next step', () => {
    open([refused], { mode: 'admin' });
    const shown = screen.getByText(reason);
    expect(shown.parentElement).toHaveTextContent(`Not approved: ${reason}`);
    expect(screen.queryByText(/Change it and save/)).not.toBeInTheDocument();
  });

  it('still says it was refused when no reason was stored', () => {
    open([room('a', { status: 'BLOCKED', statusReason: null })]);
    expect(card('Room A').querySelector('bdi')).toBeNull();
    expect(within(card('Room A')).getByText(/^Refused Change it and save/)).toBeInTheDocument();
  });
});

describe('what a room type is called', () => {
  it('says "Not on sale" for a room type that is switched on but has no rate on', () => {
    const off = { pricePerNight: '650.00', isActive: false };
    open([room('a', { rates: { refundable: off, nonRefundable: { ...off, pricePerNight: '540.50' } } })]);
    const box = within(card('Room A'));
    expect(box.getByText('Not on sale')).toHaveClass('text-amber-700');
    expect(box.getByText('No rate is on. Guests cannot book this room type.')).toBeInTheDocument();
    expect(box.queryByText('On sale')).not.toBeInTheDocument();
    expect(box.queryByText('No price on sale yet')).not.toBeInTheDocument();
  });

  it('says "On sale" with the lowest price once a rate is on', () => {
    open([
      room('a', { rates: { refundable: { pricePerNight: '650.00', isActive: true }, nonRefundable: { pricePerNight: '540.50', isActive: true } } }),
      room('b', { rates: { refundable: { pricePerNight: '12500.00', isActive: true }, nonRefundable: null } }),
    ]);
    expect(within(card('Room A')).getByText('On sale')).toBeInTheDocument();
    expect(within(card('Room A')).getByText('From 540.50 QAR per night')).toBeInTheDocument();
    expect(within(card('Room B')).getByText('From 12,500 QAR per night')).toBeInTheDocument();
    expect(screen.queryByText('Not on sale')).not.toBeInTheDocument();
  });

  it('keeps the status of a room type that is not switched on, with or without a rate', () => {
    open([
      room('a', { status: 'PENDING', approvedAt: null, rates: { refundable: null, nonRefundable: null } }),
      room('b', { status: 'INACTIVE', rates: { refundable: { pricePerNight: '650.00', isActive: false }, nonRefundable: null } }),
    ]);
    expect(within(card('Room A')).getByText('Waiting for approval')).toBeInTheDocument();
    expect(within(card('Room A')).getByText('No price on sale yet')).toBeInTheDocument();
    expect(within(card('Room B')).getByText('Paused')).toBeInTheDocument();
    expect(screen.queryByText('Not on sale')).not.toBeInTheDocument();
  });

  it('says "Not on sale" to an admin too', () => {
    open([room('a', { rates: { refundable: null, nonRefundable: null } })], { mode: 'admin' });
    expect(screen.getByText('Not on sale')).toBeInTheDocument();
  });

  it('has the Arabic words for it', () => {
    open([room('a', { rates: { refundable: null, nonRefundable: null } })], { lang: 'ar' });
    expect(screen.getByText('غير معروض للحجز')).toBeInTheDocument();
    expect(screen.getByText('لا يوجد سعر مفعّل. لا يمكن للضيوف حجز هذا النوع.')).toBeInTheDocument();
  });
});
