import type { HotelDatePrice, HotelRoomBlock } from '@/lib/hotel-types';
import {
  BLANK_BLOCK,
  DATE_TOO_FAR,
  addDays,
  blockStarted,
  cellState,
  closedRooms,
  datePriceForm,
  datePriceTyped,
  datePriceValues,
  isClearedBox,
  monthCells,
  monthRange,
  nightsBetween,
  qatarToday,
  shortPrice,
  toggleDates,
  validateBlock,
  type BlockForm,
} from './hotel-calendar';

const block = (startDate: string, endDate: string, rooms: number | null): HotelRoomBlock => ({
  id: `${startDate}-${rooms}`,
  startDate,
  endDate,
  rooms,
  note: null,
  createdAt: '2026-12-01T00:00:00.000Z',
});

describe('dates', () => {
  test('qatarToday is the date in Qatar, three hours ahead of UTC', () => {
    expect(qatarToday(new Date('2026-12-17T20:59:59Z'))).toBe('2026-12-17');
    expect(qatarToday(new Date('2026-12-17T21:00:00Z'))).toBe('2026-12-18');
    expect(qatarToday(new Date('2026-12-31T22:30:00Z'))).toBe('2027-01-01');
  });

  test('addDays crosses months and years', () => {
    expect(addDays('2026-12-30', 3)).toBe('2027-01-02');
    expect(addDays('2028-02-28', 1)).toBe('2028-02-29');
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28');
  });

  test('nightsBetween counts both ends', () => {
    expect(nightsBetween('2026-12-17', '2026-12-17')).toBe(1);
    expect(nightsBetween('2026-12-17', '2026-12-20')).toBe(4);
  });

  test('monthCells starts on Sunday with blanks before day 1', () => {
    // 1 December 2026 is a Tuesday.
    const cells = monthCells(2026, 11);
    expect(cells.slice(0, 3)).toEqual([null, null, '2026-12-01']);
    expect(cells).toHaveLength(2 + 31);
    expect(cells[cells.length - 1]).toBe('2026-12-31');
    // 1 February 2026 is a Sunday: no blanks, 28 days.
    expect(monthCells(2026, 1)).toHaveLength(28);
    expect(monthCells(2026, 1)[0]).toBe('2026-02-01');
  });

  test('monthRange is cut to the days that can still be edited', () => {
    expect(monthRange(2026, 11, '2026-12-17', '2028-12-16')).toEqual({ from: '2026-12-17', to: '2026-12-31' });
    expect(monthRange(2027, 0, '2026-12-17', '2028-12-16')).toEqual({ from: '2027-01-01', to: '2027-01-31' });
    expect(monthRange(2028, 11, '2026-12-17', '2028-12-16')).toEqual({ from: '2028-12-01', to: '2028-12-16' });
    expect(monthRange(2026, 10, '2026-12-17', '2028-12-16')).toBeNull();
    expect(monthRange(2029, 0, '2026-12-17', '2028-12-16')).toBeNull();
  });
});

describe('closed rooms and cells', () => {
  const blocks = [block('2026-12-20', '2026-12-22', 2), block('2026-12-22', '2026-12-24', 3), block('2026-12-28', '2026-12-28', null)];

  test('closedRooms adds up the blocks of a night, up to all rooms', () => {
    expect(closedRooms(blocks, '2026-12-19', 10)).toBe(0);
    expect(closedRooms(blocks, '2026-12-20', 10)).toBe(2);
    expect(closedRooms(blocks, '2026-12-22', 10)).toBe(5);
    expect(closedRooms(blocks, '2026-12-22', 4)).toBe(4);
    expect(closedRooms(blocks, '2026-12-28', 10)).toBe(10);
  });

  test('shortPrice fits a cell', () => {
    expect(shortPrice('450.00')).toBe('450');
    expect(shortPrice('1250.50')).toBe('1251');
    expect(shortPrice('12500.00')).toBe('12.5k');
    expect(shortPrice('100000.00')).toBe('100k');
  });

  const prices = new Map<string, HotelDatePrice>([
    ['2026-12-20', { date: '2026-12-20', refundablePrice: '600.00', nonRefundablePrice: null, minNights: null }],
    ['2026-12-21', { date: '2026-12-21', refundablePrice: null, nonRefundablePrice: '520.00', minNights: 2 }],
    ['2026-12-25', { date: '2026-12-25', refundablePrice: null, nonRefundablePrice: null, minNights: 3 }],
  ]);
  const ctx = { today: '2026-12-17', last: '2028-12-16', selected: new Set(['2026-12-20']), prices, blocks, totalRooms: 10 };

  test('a day before today or past the last day is off', () => {
    expect(cellState('2026-12-16', ctx)).toEqual({ disabled: true, selected: false, closed: null, own: false, label: '' });
    expect(cellState('2028-12-17', ctx).disabled).toBe(true);
    expect(cellState('2026-12-17', ctx).disabled).toBe(false);
    expect(cellState('2028-12-16', ctx).disabled).toBe(false);
  });

  test('a day with its own price shows it', () => {
    expect(cellState('2026-12-20', ctx)).toEqual({ disabled: false, selected: true, closed: 'some', own: true, label: '600' });
    expect(cellState('2026-12-21', ctx)).toMatchObject({ selected: false, own: true, label: '520' });
  });

  test('a day with only its own minimum stay shows the nights', () => {
    expect(cellState('2026-12-25', ctx)).toMatchObject({ own: true, label: '≥3', closed: null });
  });

  test('a plain day is empty, a fully closed day says so', () => {
    expect(cellState('2026-12-18', ctx)).toEqual({ disabled: false, selected: false, closed: null, own: false, label: '' });
    expect(cellState('2026-12-28', ctx).closed).toBe('all');
    expect(cellState('2026-12-22', { ...ctx, totalRooms: 5 }).closed).toBe('all');
  });
});

describe('selection', () => {
  test('a tap adds a date, a second tap removes it', () => {
    const one = toggleDates(new Set(), ['2026-12-20']);
    expect([...one!]).toEqual(['2026-12-20']);
    expect([...toggleDates(one!, ['2026-12-20'])!]).toEqual([]);
  });

  test('a weekday column is added as a whole, and removed only when all of it was selected', () => {
    const fridays = ['2026-12-18', '2026-12-25'];
    const some = toggleDates(new Set(['2026-12-18']), fridays);
    expect([...some!].sort()).toEqual(fridays);
    expect([...toggleDates(some!, fridays)!]).toEqual([]);
    expect([...toggleDates(new Set(['2026-12-20']), [])!]).toEqual(['2026-12-20']);
  });

  test('more than 200 dates is refused', () => {
    const many = new Set(Array.from({ length: 200 }, (_, i) => addDays('2027-01-01', i)));
    expect(toggleDates(many, ['2026-12-20'])).toBeNull();
    expect(toggleDates(many, [addDays('2027-01-01', 5)])!.size).toBe(199);
  });
});

describe('date prices', () => {
  test('the boxes start with the values of the one selected date', () => {
    expect(datePriceForm()).toEqual({ refundable: '', nonRefundable: '', minNights: '' });
    expect(datePriceForm({ date: '2026-12-20', refundablePrice: '600.00', nonRefundablePrice: null, minNights: 2 })).toEqual({
      refundable: '600',
      nonRefundable: '',
      minNights: '2',
    });
  });

  test('only filled boxes are sent', () => {
    expect(datePriceValues({ refundable: '600', nonRefundable: '', minNights: '' })).toEqual({ values: { refundablePrice: 600 }, errors: {} });
    expect(datePriceValues({ refundable: '', nonRefundable: '520.5', minNights: '3' })).toEqual({
      values: { nonRefundablePrice: 520.5, minNights: 3 },
      errors: {},
    });
  });

  test('all boxes empty is an error of its own', () => {
    expect(datePriceValues({ refundable: '', nonRefundable: ' ', minNights: '' }).errors).toEqual({ form: ['nothingToSet'] });
  });

  test('a bad price or minimum stay is named', () => {
    const { errors } = datePriceValues({ refundable: '0', nonRefundable: '1.234', minNights: '31' });
    expect(errors).toEqual({ refundable: ['price'], nonRefundable: ['price'], minNights: ['number', { min: 1, max: 30 }] });
    expect(datePriceValues({ refundable: '', nonRefundable: '', minNights: '0' }).errors.minNights).toEqual(['number', { min: 1, max: 30 }]);
  });

  // One date is selected: `own` is what its boxes started with (720, 600, 3 nights).
  const own = datePriceForm({ date: '2026-12-22', refundablePrice: '720.00', nonRefundablePrice: '600.00', minNights: 3 });

  test('one date: an emptied box that held the date\'s own value sends null, the others stay as they are', () => {
    expect(datePriceValues({ ...own, refundable: '' }, own)).toEqual({
      values: { refundablePrice: null, nonRefundablePrice: 600, minNights: 3 },
      errors: {},
    });
    expect(datePriceValues({ ...own, minNights: ' ' }, own).values).toEqual({ refundablePrice: 720, nonRefundablePrice: 600, minNights: null });
  });

  test('one date: emptying every box puts the whole date back to the usual values', () => {
    expect(datePriceValues(datePriceForm(), own)).toEqual({
      values: { refundablePrice: null, nonRefundablePrice: null, minNights: null },
      errors: {},
    });
  });

  test('one date: a box that started empty and stays empty is not sent', () => {
    const start = datePriceForm({ date: '2026-12-20', refundablePrice: '700.00', nonRefundablePrice: null, minNights: null });
    expect(datePriceValues({ ...start, refundable: '750' }, start).values).toEqual({ refundablePrice: 750 });
    expect(datePriceValues({ ...start, refundable: '' }, start).values).toEqual({ refundablePrice: null });
    // A date with no own values: nothing was typed, so there is nothing to send.
    expect(datePriceValues(datePriceForm(), datePriceForm()).errors).toEqual({ form: ['nothingToSet'] });
  });

  test('several dates: an empty box still means "not changed", whatever the boxes held before', () => {
    // No `own`: the boxes may still hold what the first date had when more dates were added.
    expect(datePriceValues({ ...own, refundable: '' })).toEqual({ values: { nonRefundablePrice: 600, minNights: 3 }, errors: {} });
    expect(datePriceValues(datePriceForm()).errors).toEqual({ form: ['nothingToSet'] });
  });

  test('one date: a bad value next to an emptied box is still an error', () => {
    const { values, errors } = datePriceValues({ refundable: '0', nonRefundable: '', minNights: '31' }, own);
    expect(errors).toEqual({ refundable: ['price'], minNights: ['number', { min: 1, max: 30 }] });
    expect(values).toEqual({ nonRefundablePrice: null });
  });

  test('isClearedBox names the boxes that go back to the usual value', () => {
    const form = { ...own, refundable: '', minNights: '4' };
    expect(isClearedBox(form, own, 'refundable')).toBe(true);
    expect(isClearedBox(form, own, 'nonRefundable')).toBe(false);
    expect(isClearedBox(form, own, 'minNights')).toBe(false);
    // Several dates selected: no box is ever "cleared".
    expect(isClearedBox(form, undefined, 'refundable')).toBe(false);
    // The date had no own value for the box.
    expect(isClearedBox(datePriceForm(), datePriceForm(), 'refundable')).toBe(false);
  });

  test('datePriceTyped is true only while the boxes differ from what the screen put into them', () => {
    expect(datePriceTyped(own, own)).toBe(false);
    expect(datePriceTyped({ ...own }, own)).toBe(false);
    expect(datePriceTyped({ ...own, nonRefundable: '610' }, own)).toBe(true);
    expect(datePriceTyped({ ...own, minNights: '' }, own)).toBe(true);
    expect(datePriceTyped(datePriceForm(), datePriceForm())).toBe(false);
  });
});

describe('validateBlock', () => {
  const today = '2026-12-17';
  const last = '2028-12-16';
  const form = (patch: Partial<BlockForm>): BlockForm => ({
    startDate: '2026-12-20',
    endDate: '2026-12-22',
    allRooms: true,
    rooms: '',
    note: '',
    ...patch,
  });

  test('a good block passes, for all rooms or for some', () => {
    expect(validateBlock(form({}), 10, today, last)).toEqual({});
    expect(validateBlock(form({ startDate: today, endDate: today }), 10, today, last)).toEqual({});
    expect(validateBlock(form({ allRooms: false, rooms: '10' }), 10, today, last)).toEqual({});
  });

  test('both dates are needed', () => {
    expect(validateBlock(form({ startDate: '', endDate: '' }), 10, today, last)).toEqual({ startDate: ['required'], endDate: ['required'] });
    expect(validateBlock(form({ endDate: '' }), 10, today, last)).toEqual({ endDate: ['required'] });
  });

  test('a first night in the past says so, not "required"', () => {
    expect(validateBlock(form({ startDate: '2026-12-16' }), 10, today, last)).toEqual({ startDate: ['datePast'] });
    expect(validateBlock(form({ startDate: '2026-12-01', endDate: '2026-12-05' }), 10, today, last).startDate).toEqual(['datePast']);
    expect(validateBlock(form({ startDate: today }), 10, today, last)).toEqual({});
  });

  test('a last night past the last day that can be closed says so, not "required"', () => {
    expect(validateBlock(form({ endDate: '2028-12-17' }), 10, today, last)).toEqual({ endDate: [DATE_TOO_FAR] });
    expect(validateBlock(form({ startDate: last, endDate: last }), 10, today, last)).toEqual({});
  });

  test('the last night cannot be before the first, and a block has a longest length', () => {
    expect(validateBlock(form({ endDate: '2026-12-19' }), 10, today, last).endDate).toEqual(['dateOrder']);
    expect(validateBlock(form({ endDate: addDays('2026-12-20', 365) }), 10, today, last)).toEqual({});
    expect(validateBlock(form({ endDate: addDays('2026-12-20', 366) }), 10, today, last).endDate).toEqual(['blockTooLong', { max: 366 }]);
  });

  test('"some rooms" needs a number from 1 to the rooms of the type', () => {
    for (const rooms of ['', '0', '11', '2.5']) {
      expect(validateBlock(form({ allRooms: false, rooms }), 10, today, last).rooms).toEqual(['number', { min: 1, max: 10 }]);
    }
  });

  test('blockStarted is true once the form holds something a save would send', () => {
    expect(blockStarted(BLANK_BLOCK)).toBe(false);
    expect(blockStarted({ ...BLANK_BLOCK, startDate: '2026-12-20' })).toBe(true);
    expect(blockStarted({ ...BLANK_BLOCK, endDate: '2026-12-20' })).toBe(true);
    expect(blockStarted({ ...BLANK_BLOCK, note: 'Repairs' })).toBe(true);
    expect(blockStarted({ ...BLANK_BLOCK, note: '  ' })).toBe(false);
    expect(blockStarted({ ...BLANK_BLOCK, allRooms: false, rooms: '2' })).toBe(true);
    // Only the choice "Some rooms", or a number left behind after going back to "All rooms": nothing to lose.
    expect(blockStarted({ ...BLANK_BLOCK, allRooms: false })).toBe(false);
    expect(blockStarted({ ...BLANK_BLOCK, allRooms: true, rooms: '2' })).toBe(false);
  });
});
