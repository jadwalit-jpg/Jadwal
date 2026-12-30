/**
 * HourRangePicker on a phone and on an Arabic page: the AM/PM marker and the
 * length of the selection follow the page language, every label has Arabic,
 * and "Clear" and the times are 44px to tap. Which times can be picked is not
 * touched; one case pins that the taps still report the same range.
 */
import { render, screen, fireEvent } from '@testing-library/react';

let lang = 'en';
const AR: Record<string, string> = {
  'time.am': 'ص',
  'time.pm': 'م',
  'booking.hoursShort': '{{hours}} ساعة',
  'booking.hourPickerLabel': 'اختيار الوقت',
  'booking.clear': 'مسح',
  'booking.slotBlocked': 'محظور من قِبل المضيف',
};
jest.mock('react-i18next', () => ({ // language-aware stub of the translation hook
  useTranslation: () => ({
    t: (key: string, opts?: { defaultValue?: string } & Record<string, unknown>) => {
      const base = (lang === 'ar' ? AR[key] : undefined) ?? opts?.defaultValue ?? key;
      return opts ? base.replace(/\{\{(\w+)\}\}/g, (_m, k) => String(opts[k] ?? '')) : base;
    },
    i18n: { language: lang },
  }),
}));

import { HourRangePicker, type HourRangePickerProps } from '@/components/hour-range-picker';

/** A page formatter that prints the Latin marker, as an untranslated page would. */
const formatLatin = (hhmm: string) => {
  const [h, m] = hhmm.split(':').map(Number);
  return `${h % 12 === 0 ? 12 : h % 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
};

function setup(over: Partial<HourRangePickerProps> = {}) {
  const onChange = jest.fn();
  const utils = render(
    <HourRangePicker
      slots={[]}
      checkInTime="10:00"
      checkOutTime="14:00"
      durationValue={2}
      guests={1}
      start={null}
      end={null}
      onChange={onChange}
      formatTime={formatLatin}
      {...over}
    />,
  );
  return { onChange, ...utils };
}

beforeEach(() => { lang = 'en'; });

describe('HourRangePicker', () => {
  it('English: times and the summary read as before', () => {
    setup({ start: '10:00', end: '12:00' });
    expect(screen.getByRole('grid', { name: 'Hour range picker' })).toBeInTheDocument();
    expect(screen.getByRole('gridcell', { name: '10:00 AM' })).toHaveTextContent('10:00 AM');
    expect(screen.getByRole('gridcell', { name: '1:30 PM' })).toBeInTheDocument();
    expect(screen.getByText(/10:00 AM — 12:00 PM\s+·\s+2h/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Clear' })).toBeInTheDocument();
  });

  it('Arabic: the marker, the length and the labels are Arabic', () => {
    lang = 'ar';
    setup({ start: '10:00', end: '12:00' });
    expect(screen.getByRole('grid', { name: 'اختيار الوقت' })).toBeInTheDocument();
    expect(screen.getByRole('gridcell', { name: '10:00 ص' })).toHaveTextContent('10:00 ص');
    expect(screen.getByRole('gridcell', { name: '1:30 م' })).toBeInTheDocument();
    expect(screen.getByText(/10:00 ص — 12:00 م\s+·\s+2 ساعة/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'مسح' })).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/\b(AM|PM)\b/);
  });

  it('a formatter that already prints the local marker passes through unchanged', () => {
    lang = 'ar';
    setup({ formatTime: (hhmm) => `${hhmm} م` });
    expect(screen.getByRole('gridcell', { name: '10:00 م' })).toBeInTheDocument();
  });

  it('labels from the page win over the built-in ones', () => {
    setup({
      start: '10:00',
      end: '13:00',
      labels: { clear: 'Reset', ariaLabel: 'Pick your hours', hint: 'Closes at two.' },
    });
    expect(screen.getByRole('grid', { name: 'Pick your hours' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Reset' })).toBeInTheDocument();
    expect(screen.getByText(/·\s+3h/)).toBeInTheDocument();
    expect(screen.getByText('Closes at two.')).toBeInTheDocument();
  });

  it('names a host-locked time for screen readers in the page language', () => {
    lang = 'ar';
    setup({ slots: [{ slotStart: '10:00', slotEnd: '12:00', isBlocked: true }] });
    expect(screen.getByRole('gridcell', { name: '10:00 ص — محظور من قِبل المضيف' })).toBeInTheDocument();
  });

  it('phone tap sizes: Clear and every time are 44px, and the summary can wrap beside Clear', () => {
    setup({ start: '10:00', end: '12:00' });
    const clear = screen.getByRole('button', { name: 'Clear' });
    expect(clear.className).toMatch(/max-sm:min-h-11/);
    expect(clear.className).toMatch(/max-sm:min-w-11/);
    expect(clear.className).toMatch(/shrink-0/);
    expect(clear.parentElement?.className).toMatch(/gap-3/);
    expect(clear.previousElementSibling?.className).toMatch(/min-w-0/);
    for (const cell of screen.getAllByRole('gridcell')) expect(cell.className).toMatch(/max-sm:min-h-11/);
  });

  it('taps report the same range as before', () => {
    const first = setup();
    fireEvent.click(screen.getByRole('gridcell', { name: '10:00 AM' }));
    expect(first.onChange).toHaveBeenCalledWith('10:00', '12:00');
    first.unmount();

    const second = setup({ start: '10:00', end: '12:00' });
    fireEvent.click(screen.getByRole('gridcell', { name: '1:00 PM' }));
    expect(second.onChange).toHaveBeenCalledWith('10:00', '13:00');
    fireEvent.click(screen.getByRole('button', { name: 'Clear' }));
    expect(second.onChange).toHaveBeenLastCalledWith(null, null);
  });
});
