/**
 * The room type form of the hotel editor, drawn with the real texts and a
 * stand-in for the API calls.
 *
 * - While a photo is still uploading the form cannot be saved, and it says why.
 * - Nothing can be changed while a save is on its way.
 * - A photo that is still uploading is unsaved work: Cancel asks first.
 * - Boxes for English text read left to right, Arabic ones right to left.
 *
 * The photo uploader has its own tests. Here two buttons stand in for it: one
 * starts an upload, one finishes it with a new photo.
 */
// '@/lib/api' refuses to load without a base URL.
process.env.NEXT_PUBLIC_API_URL ||= 'https://api.example.test';

import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import i18n from '@/lib/i18n';
import type { HotelRoomType } from '@/lib/hotel-types';
import enVendor from '@/locales/en.vendor.json';
import HotelRoomForm from './hotel-room-form';
import { HotelProvider, type HotelCtx, type TT } from './hotel-ui';

const NEW_PHOTO = 'https://cdn.example.com/rooms/new.webp';

jest.mock('./hotel-photos', () => { // the two buttons that stand in for the uploader
  const { createElement } = jest.requireActual<typeof import('react')>('react');
  type Props = { value: string[]; onChange: (urls: string[]) => void; onBusy?: (busy: boolean) => void };
  const Photos = ({ value, onChange, onBusy }: Props) =>
    createElement(
      'div',
      null,
      createElement('button', { type: 'button', onClick: () => onBusy?.(true) }, 'start upload'),
      createElement(
        'button',
        {
          type: 'button',
          onClick: () => {
            onChange([...value, 'https://cdn.example.com/rooms/new.webp']);
            onBusy?.(false);
          },
        },
        'finish upload',
      ),
    );
  return { __esModule: true, default: Photos };
});

// The editor's own strings, loaded the way the editor loads them.
i18n.addResourceBundle('en', 'translation', { vendor: enVendor }, true, true);
const t = i18n.getFixedT('en');
const tt: TT = (key, options) => String(t(`vendor.hotels.${key}`, options ?? {}));

const saved: HotelRoomType = {
  id: 'room-1',
  nameEn: 'Deluxe King',
  nameAr: 'ديلوكس كينغ',
  descriptionEn: 'A large room.',
  descriptionAr: 'غرفة واسعة.',
  photos: ['https://cdn.example.com/rooms/one.webp'],
  bedType: 'KING',
  sizeSqm: 40,
  baseAdults: 2,
  maxAdults: 2,
  maxKids: 1,
  maxExtraBeds: 0,
  totalRooms: 10,
  minNights: 1,
  sortOrder: 0,
  status: 'ACTIVE',
  statusReason: null,
  approvedAt: '2026-12-01T00:00:00.000Z',
  rates: { refundable: { pricePerNight: '650.00', isActive: true }, nonRefundable: null },
};

type Stub = ReturnType<typeof jest.fn>;
interface Calls {
  editRoom: Stub;
  done: Stub;
  fail: Stub;
  reload: Stub;
  onClose: Stub;
  setDirty: Stub;
}

function open(): Calls {
  // jsdom has no scrolling; the form asks for the top of the page when it opens.
  window.scrollTo = jest.fn();
  const calls: Calls = { editRoom: jest.fn().mockResolvedValue(saved), done: jest.fn(), fail: jest.fn(), reload: jest.fn(), onClose: jest.fn(), setDirty: jest.fn() };
  const ctx = {
    mode: 'vendor',
    lang: 'en',
    tt,
    api: calls,
    hotelId: 'hotel-1',
    currency: 'QAR',
    fail: calls.fail,
    done: calls.done,
    reload: calls.reload,
    setHotel: () => undefined,
    setDirty: calls.setDirty,
  } as unknown as HotelCtx;
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <HotelProvider value={ctx}>
        <HotelRoomForm room={saved} onClose={calls.onClose} />
      </HotelProvider>
    </QueryClientProvider>,
  );
  return calls;
}

const save = () => screen.getByRole('button', { name: 'Save' });
const WAIT = 'Wait until the photos have finished uploading.';

describe('HotelRoomForm', () => {
  it('cannot be saved while a photo is still uploading, and says why', async () => {
    const calls = open();
    expect(save()).toBeEnabled();
    expect(screen.queryByText(WAIT)).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'start upload' }));
    expect(save()).toBeDisabled();
    expect(screen.getByRole('status')).toHaveTextContent(WAIT);
    fireEvent.click(save());
    expect(calls.editRoom).not.toHaveBeenCalled();

    // The upload is done: the new photo is in the form and the form can be saved.
    fireEvent.click(screen.getByRole('button', { name: 'finish upload' }));
    expect(save()).toBeEnabled();
    expect(screen.queryByText(WAIT)).not.toBeInTheDocument();
    fireEvent.click(save());
    await waitFor(() => expect(calls.editRoom).toHaveBeenCalledTimes(1));
    expect(calls.editRoom).toHaveBeenCalledWith('hotel-1', 'room-1', expect.objectContaining({ photos: [...saved.photos, NEW_PHOTO] }));
    await waitFor(() => expect(calls.onClose).toHaveBeenCalledTimes(1));
    expect(calls.done).toHaveBeenCalledWith('saved');
  });

  it('lets nothing be changed while a save is on its way', async () => {
    const calls = open();
    let answer!: (room: HotelRoomType) => void;
    calls.editRoom.mockImplementation(() => new Promise<HotelRoomType>((resolve) => (answer = resolve)));
    const name = screen.getByDisplayValue('Deluxe King');
    expect(name).toBeEnabled();

    fireEvent.change(name, { target: { value: 'Deluxe King Room' } });
    fireEvent.click(save());
    await waitFor(() => expect(calls.editRoom).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(name).toBeDisabled());
    expect(screen.getByDisplayValue('A large room.')).toBeDisabled();
    expect(screen.getByRole('button', { name: 'finish upload' })).toBeDisabled();
    expect(calls.onClose).not.toHaveBeenCalled();

    // The answer closes the form with what was sent, nothing more.
    answer(saved);
    await waitFor(() => expect(calls.onClose).toHaveBeenCalledTimes(1));
    expect(calls.editRoom).toHaveBeenCalledWith('hotel-1', 'room-1', expect.objectContaining({ nameEn: 'Deluxe King Room' }));
  });

  it('counts a photo that is still uploading as unsaved work: Cancel asks first', () => {
    const calls = open();
    const ask = jest.spyOn(window, 'confirm').mockReturnValue(false);
    expect(calls.setDirty).toHaveBeenLastCalledWith('room', false);

    fireEvent.click(screen.getByRole('button', { name: 'start upload' }));
    expect(calls.setDirty).toHaveBeenLastCalledWith('room', true);
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(ask).toHaveBeenCalledWith('You have changes that are not saved. Leave without saving?');
    expect(calls.onClose).not.toHaveBeenCalled();

    // "Leave" closes the form.
    ask.mockReturnValue(true);
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(calls.onClose).toHaveBeenCalledTimes(1);
    ask.mockRestore();
  });

  it('closes without a question when nothing was changed', () => {
    const calls = open();
    const ask = jest.spyOn(window, 'confirm');
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(ask).not.toHaveBeenCalled();
    expect(calls.onClose).toHaveBeenCalledTimes(1);
    ask.mockRestore();
  });

  it('keeps boxes for English text left to right and Arabic ones right to left', () => {
    open();
    expect(screen.getByDisplayValue('Deluxe King')).toHaveAttribute('dir', 'ltr');
    expect(screen.getByDisplayValue('A large room.')).toHaveAttribute('dir', 'ltr');
    expect(screen.getByDisplayValue('ديلوكس كينغ')).toHaveAttribute('dir', 'rtl');
    expect(screen.getByDisplayValue('غرفة واسعة.')).toHaveAttribute('dir', 'rtl');
  });

  it('can be changed again after a save that failed', async () => {
    const calls = open();
    calls.editRoom.mockRejectedValueOnce(new Error('down'));
    const name = screen.getByDisplayValue('Deluxe King');
    fireEvent.change(name, { target: { value: 'Deluxe King Room' } });
    fireEvent.click(save());
    await waitFor(() => expect(calls.fail).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(name).toBeEnabled());
    expect(name).toHaveValue('Deluxe King Room');
    expect(calls.onClose).not.toHaveBeenCalled();
  });
});
