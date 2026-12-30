/**
 * BookingCalendar on a phone and on an Arabic page: day names that fit a
 * 320px column, month buttons that can be tapped and have a name, a legend
 * with no English left in it, and the special-price label without a Latin
 * "k". The selection rules are covered by booking-calendar.test.tsx and
 * booking-calendar-selection.test.ts and are not touched here.
 */
import { render, screen } from '@testing-library/react';

let lang = 'en';
const AR: Record<string, string> = {
  'calendar.previousMonth': 'الشهر السابق',
  'calendar.nextMonth': 'الشهر التالي',
  'calendar.inRange': 'ضمن الفترة',
  'calendar.selected': 'محدد',
  'calendar.fullyBooked': 'محجوز بالكامل',
};
const EN: Record<string, string> = {
  'calendar.selected': 'Selected',
  'calendar.fullyBooked': 'Fully booked',
};
jest.mock('react-i18next', () => ({ // language-aware stub of the translation hook
  useTranslation: () => ({
    t: (key: string, def?: string | { defaultValue?: string }) =>
      (lang === 'ar' ? AR[key] : EN[key]) ?? (typeof def === 'string' ? def : def?.defaultValue) ?? key,
    i18n: { language: lang },
  }),
}));

import BookingCalendar, { type CalendarDay } from '@/components/booking-calendar';

function day(date: string, over: Partial<CalendarDay> = {}): CalendarDay {
  return {
    date,
    dayOfWeek: 'MON',
    price: 900,
    isActiveDay: true,
    isPast: false,
    capacity: 1,
    booked: 0,
    available: 1,
    isFullyBooked: false,
    ...over,
  };
}

const DAYS: CalendarDay[] = [
  day('2031-03-03'),
  day('2031-03-04', { price: 2600, isSpecialPrice: true }),
  day('2031-03-05', { price: 12500, isSpecialPrice: true }),
];

function renderCalendar() {
  return render(
    <BookingCalendar
      month="2031-03"
      daysLeft={DAYS}
      daysRight={[]}
      onMonthChange={jest.fn()}
      checkIn={null}
      checkOut={null}
      onDateSelect={jest.fn()}
      currency="QAR"
      showPrices={false}
    />,
  );
}

const ARABIC_FULL = ['الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];
const ARABIC_NARROW = ['ح', 'ن', 'ث', 'ر', 'خ', 'ج', 'س'];

beforeEach(() => { lang = 'en'; });

describe('BookingCalendar weekday headers', () => {
  it('English: Sun..Sat at every width, one plain label per column', () => {
    const { container } = renderCalendar();
    for (const name of ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']) {
      expect(screen.getAllByText(name)).toHaveLength(2); // two months
    }
    expect(container.querySelector('.max-sm\\:sr-only')).toBeNull();
  });

  it('Arabic: one letter on a phone, the full name from sm up and for screen readers', () => {
    lang = 'ar';
    renderCalendar();
    ARABIC_NARROW.forEach((letter, i) => {
      const phone = screen.getAllByText(letter, { selector: 'span' })[0];
      expect(phone).toHaveClass('sm:hidden');
      expect(phone).toHaveAttribute('aria-hidden', 'true');
      const full = phone.nextElementSibling as HTMLElement;
      expect(full).toHaveTextContent(ARABIC_FULL[i]);
      expect(full).toHaveClass('max-sm:sr-only');
      // The column still cannot push its neighbour.
      expect(phone.parentElement?.className).toMatch(/min-w-0/);
    });
  });
});

describe('BookingCalendar month buttons and legend', () => {
  it('English: named buttons, 44px on a phone, same padding from sm up', () => {
    renderCalendar();
    for (const name of ['Previous month', 'Next month']) {
      const button = screen.getByRole('button', { name });
      expect(button).toHaveClass('max-sm:size-11', 'p-2');
      expect(button.querySelector('svg')).toHaveClass('rtl:rotate-180');
    }
    expect(screen.getByText('In range')).toBeInTheDocument();
  });

  it('Arabic: the names and the whole legend are Arabic', () => {
    lang = 'ar';
    renderCalendar();
    expect(screen.getByRole('button', { name: 'الشهر السابق' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'الشهر التالي' })).toBeInTheDocument();
    expect(screen.getByText('ضمن الفترة')).toBeInTheDocument();
    expect(screen.queryByText(/In range/)).not.toBeInTheDocument();
  });

  it('gives the day cells more width on a phone and keeps the card padding from sm up', () => {
    const { container } = renderCalendar();
    expect(container.firstElementChild).toHaveClass('px-2', 'py-4', 'sm:p-6');
  });
});

describe('BookingCalendar special-price label', () => {
  it('English keeps the short form', () => {
    renderCalendar();
    expect(screen.getByRole('button', { name: /^4\s*2\.6k$/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^5\s*12\.5k$/ })).toBeInTheDocument();
  });

  it('Arabic prints the whole number up to 9,999 and never changes the amount', () => {
    lang = 'ar';
    renderCalendar();
    expect(screen.getByRole('button', { name: /^4\s*2600$/ })).toBeInTheDocument();
    // Five digits do not fit the cell: the short form stays.
    expect(screen.getByRole('button', { name: /^5\s*12\.5k$/ })).toBeInTheDocument();
    // A day at the normal price shows no price when the page hides prices.
    expect(screen.getByRole('button', { name: '3' })).toBeInTheDocument();
  });
});
