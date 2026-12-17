/**
 * The "Prices and closed dates" tab of the hotel editor, drawn with the real
 * texts and a stand-in for the API calls. The clock is set to 17 December 2026,
 * noon in Qatar; only the date is set, timers run as usual.
 *
 * - One date: emptying a box that held the date's own value sends null for it.
 *   Several dates: an empty box is not sent.
 * - A failed load says so and offers "Try again"; it never shows an empty
 *   calendar or "No closed dates." instead.
 * - A closed night in the past or too far ahead gets its own message.
 * - Typed prices and a started closed-dates form are reported as unsaved.
 * - Each day is named by its full date, and "today" follows the clock.
 */
// '@/lib/api' refuses to load without a base URL.
process.env.NEXT_PUBLIC_API_URL ||= 'https://api.example.test';

import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import i18n from '@/lib/i18n';
import type { HotelDatePrice, HotelDetail, HotelRoomBlock, HotelRoomType } from '@/lib/hotel-types';
import arVendor from '@/locales/ar.vendor.json';
import enVendor from '@/locales/en.vendor.json';
import HotelPrices from './hotel-prices';
import { HotelProvider, type HotelCtx, type TT } from './hotel-ui';

// The editor's own strings, loaded the way the editor loads them.
i18n.addResourceBundle('en', 'translation', { vendor: enVendor }, true, true);
i18n.addResourceBundle('ar', 'translation', { vendor: arVendor }, true, true);
const words = (lang: 'en' | 'ar'): TT => {
  const t = i18n.getFixedT(lang);
  return (key, options) => String(t(`vendor.hotels.${key}`, options ?? {}));
};

const room = {
  id: 'room-1',
  nameEn: 'Deluxe King',
  nameAr: 'ديلوكس كينغ',
  totalRooms: 10,
  minNights: 1,
  rates: { refundable: { pricePerNight: '12500.00', isActive: true }, nonRefundable: { pricePerNight: '540.50', isActive: true } },
} as unknown as HotelRoomType;
const hotel = { id: 'hotel-1', roomTypes: [room] } as unknown as HotelDetail;

/** 22 December has its own prices and minimum stay. */
const dec22: HotelDatePrice = { date: '2026-12-22', refundablePrice: '720.00', nonRefundablePrice: '600.00', minNights: 3 };
const block = (startDate: string, endDate: string, rooms: number | null): HotelRoomBlock => ({
  id: `block-${startDate}`,
  startDate,
  endDate,
  rooms,
  note: null,
  createdAt: '2026-12-01T00:00:00.000Z',
});

type Stub = ReturnType<typeof jest.fn>;
interface Calls {
  datePrices: Stub;
  blocks: Stub;
  setDatePrices: Stub;
  addBlock: Stub;
  removeBlock: Stub;
  done: Stub;
  fail: Stub;
  /** What the tab told the editor about unsaved input, oldest first. */
  unsaved: boolean[];
  /** Takes the tab off the page. */
  close: () => void;
}

/** Draws the tab. `before` may change the API stand-ins before the first request is made. */
function open({
  rows = [dec22],
  blocks = [],
  lang = 'en',
  before,
}: { rows?: HotelDatePrice[]; blocks?: HotelRoomBlock[]; lang?: 'en' | 'ar'; before?: (calls: Calls) => void } = {}): Calls {
  const calls: Calls = {
    datePrices: jest.fn().mockResolvedValue(rows),
    blocks: jest.fn().mockResolvedValue(blocks),
    setDatePrices: jest.fn().mockResolvedValue([]),
    addBlock: jest.fn().mockResolvedValue(block('2026-12-20', '2026-12-22', null)),
    removeBlock: jest.fn().mockResolvedValue(undefined),
    done: jest.fn(),
    fail: jest.fn(),
    unsaved: [],
    close: () => undefined,
  };
  before?.(calls);
  const ctx = {
    mode: 'vendor',
    lang,
    tt: words(lang),
    api: calls,
    hotelId: 'hotel-1',
    currency: 'QAR',
    fail: calls.fail,
    done: calls.done,
    reload: () => undefined,
    setHotel: () => undefined,
    setDirty: (part: string, dirty: boolean) => {
      if (part === 'prices') calls.unsaved.push(dirty);
    },
  } as unknown as HotelCtx;
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  calls.close = render(
    <QueryClientProvider client={client}>
      <HotelProvider value={ctx}>
        <HotelPrices hotel={hotel} />
      </HotelProvider>
    </QueryClientProvider>,
  ).unmount;
  return calls;
}

/** A label with its box, hint and error. */
function field(label: string): HTMLElement {
  let el: HTMLElement | null = screen.getByText(label);
  while (el && !el.querySelector('input')) el = el.parentElement;
  return el as HTMLElement;
}
/** The box (or date field) under a label. */
const box = (label: string) => field(label).querySelector('input') as HTMLInputElement;
const type = (label: string, value: string) => fireEvent.change(box(label), { target: { value } });
const day = (name: string | RegExp) => screen.findByRole('button', { name });
const tap = async (name: string | RegExp) => fireEvent.click(await day(name));
/** The last thing the tab told the editor about unsaved input. */
const unsaved = (calls: Calls) => calls.unsaved[calls.unsaved.length - 1];

const KEEPS = 'A box you leave empty is not changed.';
const USUAL = 'An empty box means the usual price or minimum for this date.';

beforeEach(() => {
  // Only the date is set: timers, promises and the test tools run as usual.
  jest.useFakeTimers({
    now: new Date('2026-12-17T09:00:00.000Z'),
    doNotFake: [ // every timer in this list stays real
      'hrtime',
      'nextTick',
      'performance',
      'queueMicrotask',
      'requestAnimationFrame',
      'cancelAnimationFrame',
      'requestIdleCallback',
      'cancelIdleCallback',
      'setImmediate',
      'clearImmediate',
      'setInterval',
      'clearInterval',
      'setTimeout',
      'clearTimeout',
    ],
  });
});
afterEach(() => {
  jest.useRealTimers();
});

describe('prices for chosen dates', () => {
  it('one date: starts from its own values, and an emptied box goes back to the usual price', async () => {
    const calls = open();
    await tap('Tuesday, December 22, 2026, 720');
    expect(box('Refundable rate')).toHaveValue('720');
    expect(box('Non-refundable rate')).toHaveValue('600');
    expect(box('Minimum nights')).toHaveValue('3');
    expect(screen.getByText('Usual price: 12,500 QAR')).toBeInTheDocument();
    expect(screen.getByText('Usual price: 540.50 QAR')).toBeInTheDocument();
    expect(screen.getByText(KEEPS)).toBeInTheDocument();
    expect(screen.queryByText(USUAL)).not.toBeInTheDocument();

    type('Refundable rate', '');
    // The box says where its price goes and shows that price; the line about empty boxes would be wrong now.
    expect(box('Refundable rate')).toHaveAttribute('placeholder', '12,500');
    expect(within(field('Refundable rate')).getByText('Back to the usual price')).toBeInTheDocument();
    expect(screen.queryByText('Usual price: 12,500 QAR')).not.toBeInTheDocument();
    expect(screen.queryByText(KEEPS)).not.toBeInTheDocument();
    expect(screen.getByText(USUAL)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Save for these dates' }));
    await waitFor(() => expect(calls.setDatePrices).toHaveBeenCalledTimes(1));
    expect(calls.setDatePrices).toHaveBeenCalledWith('hotel-1', 'room-1', {
      dates: ['2026-12-22'],
      refundablePrice: null,
      nonRefundablePrice: 600,
      minNights: 3,
    });
    await waitFor(() => expect(calls.done).toHaveBeenCalledWith('saved'));
  });

  it('one date: an emptied minimum stay goes back to the usual minimum', async () => {
    const calls = open();
    await tap('Tuesday, December 22, 2026, 720');
    type('Minimum nights', '');
    expect(box('Minimum nights')).toHaveAttribute('placeholder', '1');
    expect(screen.queryByText(KEEPS)).not.toBeInTheDocument();
    expect(screen.getByText(USUAL)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Save for these dates' }));
    await waitFor(() => expect(calls.setDatePrices).toHaveBeenCalledTimes(1));
    expect(calls.setDatePrices).toHaveBeenCalledWith('hotel-1', 'room-1', {
      dates: ['2026-12-22'],
      refundablePrice: 720,
      nonRefundablePrice: 600,
      minNights: null,
    });
  });

  it('one date without own values: an empty box is not sent', async () => {
    const calls = open();
    await tap('Wednesday, December 23, 2026');
    expect(box('Refundable rate')).toHaveValue('');
    expect(box('Refundable rate')).not.toHaveAttribute('placeholder');
    type('Non-refundable rate', '500');
    expect(screen.getByText(KEEPS)).toBeInTheDocument();
    expect(screen.queryByText(USUAL)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Save for these dates' }));
    await waitFor(() => expect(calls.setDatePrices).toHaveBeenCalledTimes(1));
    expect(calls.setDatePrices).toHaveBeenCalledWith('hotel-1', 'room-1', { dates: ['2026-12-23'], nonRefundablePrice: 500 });
  });

  it('several dates: an emptied box still means "not changed"', async () => {
    const calls = open();
    await tap('Tuesday, December 22, 2026, 720');
    await tap('Wednesday, December 23, 2026');
    expect(screen.getByText('Dates selected: 2')).toBeInTheDocument();
    // The boxes keep what the first date had.
    expect(box('Refundable rate')).toHaveValue('720');

    type('Refundable rate', '');
    expect(screen.getByText(KEEPS)).toBeInTheDocument();
    expect(screen.queryByText(USUAL)).not.toBeInTheDocument();
    expect(screen.getByText('Usual price: 12,500 QAR')).toBeInTheDocument();
    expect(box('Refundable rate')).not.toHaveAttribute('placeholder');

    fireEvent.click(screen.getByRole('button', { name: 'Save for these dates' }));
    await waitFor(() => expect(calls.setDatePrices).toHaveBeenCalledTimes(1));
    expect(calls.setDatePrices).toHaveBeenCalledWith('hotel-1', 'room-1', {
      dates: ['2026-12-22', '2026-12-23'],
      nonRefundablePrice: 600,
      minNights: 3,
    });
  });

  it('several dates with every box empty: nothing is sent and the screen says why', async () => {
    const calls = open();
    await tap('Wednesday, December 23, 2026');
    await tap('Thursday, December 24, 2026');
    fireEvent.click(screen.getByRole('button', { name: 'Save for these dates' }));
    expect(await screen.findByText('Fill in at least one box.')).toBeInTheDocument();
    expect(calls.setDatePrices).not.toHaveBeenCalled();
  });
});

describe('when loading fails', () => {
  it('says that the prices could not be loaded and loads them again on "Try again"', async () => {
    const calls = open({ before: (c) => c.datePrices.mockReset().mockRejectedValueOnce(new Error('down')).mockResolvedValue([dec22]) });

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('We could not load this page. Check your connection and try again.');
    // No calendar that looks as if no date had its own price.
    expect(screen.queryByRole('button', { name: /December 22, 2026/ })).not.toBeInTheDocument();
    expect(screen.queryByText(/Tap one or more dates/)).not.toBeInTheDocument();
    // The closed dates did load, so their list is shown as usual.
    expect(await screen.findByText('No closed dates.')).toBeInTheDocument();

    fireEvent.click(within(alert).getByRole('button', { name: 'Try again' }));
    expect(await day('Tuesday, December 22, 2026, 720')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(calls.datePrices).toHaveBeenCalledTimes(2);
  });

  it('never says "No closed dates." when the closed dates could not be loaded', async () => {
    const closed = [block('2026-12-28', '2026-12-28', null)];
    const calls = open({ before: (c) => c.blocks.mockReset().mockRejectedValueOnce(new Error('down')).mockResolvedValue(closed) });

    // The calendar would show closed nights as open, so both places say that loading failed.
    await waitFor(() => expect(screen.getAllByRole('alert')).toHaveLength(2));
    expect(screen.queryByText('No closed dates.')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /December 22, 2026/ })).not.toBeInTheDocument();

    fireEvent.click(within(screen.getAllByRole('alert')[1]).getByRole('button', { name: 'Try again' }));
    expect(await day('Monday, December 28, 2026, All rooms closed')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Open these dates again' })).toBeInTheDocument();
    // Only what failed is asked for again.
    expect(calls.blocks).toHaveBeenCalledTimes(2);
    expect(calls.datePrices).toHaveBeenCalledTimes(1);
  });

  it('does not say "No closed dates." before the list has arrived', async () => {
    let arrive!: (blocks: HotelRoomBlock[]) => void;
    open({ before: (c) => c.blocks.mockReset().mockImplementation(() => new Promise<HotelRoomBlock[]>((resolve) => (arrive = resolve))) });
    await day('Tuesday, December 22, 2026, 720');
    expect(screen.queryByText('No closed dates.')).not.toBeInTheDocument();
    arrive([]);
    expect(await screen.findByText('No closed dates.')).toBeInTheDocument();
  });
});

describe('closed dates', () => {
  const close = () => fireEvent.click(screen.getByRole('button', { name: 'Close these dates' }));

  it('says that a first night in the past must be today or later', async () => {
    const calls = open();
    await day('Tuesday, December 22, 2026, 720');
    type('First closed night', '2026-12-01');
    type('Last closed night', '2026-12-20');
    close();
    expect(screen.getByText('Choose today or a later date.')).toBeInTheDocument();
    expect(screen.queryByText('This field is required.')).not.toBeInTheDocument();
    expect(calls.addBlock).not.toHaveBeenCalled();
  });

  it('says that a last night past the limit is too far ahead', async () => {
    const calls = open();
    await day('Tuesday, December 22, 2026, 720');
    type('First closed night', '2026-12-20');
    // The last day that can be closed is 730 days after 17 December 2026.
    type('Last closed night', '2028-12-17');
    close();
    expect(screen.getByText('These dates are too far ahead.')).toBeInTheDocument();
    expect(screen.queryByText('This field is required.')).not.toBeInTheDocument();
    expect(box('Last closed night')).toHaveClass('border-red-400');
    expect(calls.addBlock).not.toHaveBeenCalled();

    // Changing the date takes the message away again.
    type('Last closed night', '2028-12-16');
    expect(screen.queryByText('These dates are too far ahead.')).not.toBeInTheDocument();
  });

  it('still asks for a date that is missing, and sends a good range', async () => {
    const calls = open();
    await day('Tuesday, December 22, 2026, 720');
    close();
    expect(screen.getAllByText('This field is required.')).toHaveLength(2);

    type('First closed night', '2026-12-20');
    type('Last closed night', '2026-12-22');
    close();
    await waitFor(() => expect(calls.addBlock).toHaveBeenCalledTimes(1));
    expect(calls.addBlock).toHaveBeenCalledWith('hotel-1', 'room-1', { startDate: '2026-12-20', endDate: '2026-12-22', rooms: null });
  });
});

describe('unsaved input', () => {
  it('reports typed prices, and clears the report when the selection is cleared', async () => {
    const calls = open();
    await tap('Tuesday, December 22, 2026, 720');
    // Boxes filled by the screen are not the user's input.
    expect(unsaved(calls)).toBe(false);

    type('Refundable rate', '750');
    await waitFor(() => expect(unsaved(calls)).toBe(true));
    type('Refundable rate', '720');
    await waitFor(() => expect(unsaved(calls)).toBe(false));

    type('Minimum nights', '');
    await waitFor(() => expect(unsaved(calls)).toBe(true));
    fireEvent.click(screen.getByRole('button', { name: 'Clear selection' }));
    await waitFor(() => expect(unsaved(calls)).toBe(false));
  });

  it('clears the report after a save', async () => {
    const calls = open();
    await tap('Wednesday, December 23, 2026');
    type('Refundable rate', '800');
    await waitFor(() => expect(unsaved(calls)).toBe(true));
    fireEvent.click(screen.getByRole('button', { name: 'Save for these dates' }));
    await waitFor(() => expect(calls.done).toHaveBeenCalledWith('saved'));
    await waitFor(() => expect(unsaved(calls)).toBe(false));
  });

  it('reports a started closed-dates form until it is sent or dropped', async () => {
    const calls = open();
    await day('Tuesday, December 22, 2026, 720');
    expect(screen.queryByRole('button', { name: 'Discard' })).not.toBeInTheDocument();

    type('Note (optional)', 'Repairs on floor 3');
    await waitFor(() => expect(unsaved(calls)).toBe(true));
    fireEvent.click(screen.getByRole('button', { name: 'Discard' }));
    await waitFor(() => expect(unsaved(calls)).toBe(false));
    expect(box('Note (optional)')).toHaveValue('');

    type('First closed night', '2026-12-20');
    type('Last closed night', '2026-12-22');
    await waitFor(() => expect(unsaved(calls)).toBe(true));
    fireEvent.click(screen.getByRole('button', { name: 'Close these dates' }));
    await waitFor(() => expect(calls.done).toHaveBeenCalledWith('prices.closedAdded'));
    await waitFor(() => expect(unsaved(calls)).toBe(false));
  });

  it('withdraws the report when the tab is taken off the page', async () => {
    const calls = open();
    await tap('Wednesday, December 23, 2026');
    type('Refundable rate', '800');
    await waitFor(() => expect(unsaved(calls)).toBe(true));
    calls.close();
    expect(unsaved(calls)).toBe(false);
  });
});

describe('the calendar', () => {
  it('names each day by its full date, with what the cell shows', async () => {
    open({ blocks: [block('2026-12-28', '2026-12-28', null), block('2026-12-29', '2026-12-30', 2)] });
    expect(await day('Tuesday, December 22, 2026, 720')).toHaveAttribute('aria-pressed', 'false');
    expect(await day('Monday, December 28, 2026, All rooms closed')).toBeInTheDocument();
    expect(await day('Tuesday, December 29, 2026, Some rooms closed')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Thursday, December 17, 2026' })).toBeEnabled();
    // Yesterday is on the page but cannot be picked.
    expect(screen.getByRole('button', { name: 'Wednesday, December 16, 2026' })).toBeDisabled();
  });

  it('names the days in Arabic on the Arabic screen', async () => {
    open({ lang: 'ar' });
    expect(await day('الثلاثاء، 22 ديسمبر 2026، 720')).toBeInTheDocument();
  });

  it('moves on to the new day when the page stays open past midnight in Qatar', async () => {
    open();
    // 23:00 in Qatar on 17 December.
    jest.setSystemTime(new Date('2026-12-17T20:00:00.000Z'));
    await tap('Friday, December 18, 2026');
    expect(screen.getByRole('button', { name: 'Thursday, December 17, 2026' })).toBeEnabled();
    expect(box('First closed night')).toHaveAttribute('min', '2026-12-17');

    // 00:30 in Qatar on 18 December. The next tap draws the page again.
    jest.setSystemTime(new Date('2026-12-17T21:30:00.000Z'));
    await tap('Saturday, December 19, 2026');
    expect(screen.getByRole('button', { name: 'Thursday, December 17, 2026' })).toBeDisabled();
    expect(box('First closed night')).toHaveAttribute('min', '2026-12-18');
  });
});
