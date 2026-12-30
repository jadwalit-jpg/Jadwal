/**
 * Phone pop-up on a 320px screen and on an Arabic page: the window scrolls
 * and fits, the number row cannot stick out, the country list is not cut off
 * and is in Arabic, "+974" reads left to right, Arabic-numeral keypads work,
 * and the length error keeps its wording, in the page language.
 *
 * What is sent to the parent is unchanged: an E.164 number in 0-9.
 * The texts come from the real locale files.
 */
import { render, screen, fireEvent } from '@testing-library/react';

type Bundle = Record<string, unknown>;
const bundles: Record<string, Bundle> = {
  en: jest.requireActual('@/locales/en.json'),
  ar: jest.requireActual('@/locales/ar.json'),
};
const lookup = (bundle: Bundle, key: string): unknown =>
  key.split('.').reduce<unknown>(
    (node, part) => (node && typeof node === 'object' ? (node as Bundle)[part] : undefined),
    bundle,
  );

let lang = 'en';
jest.mock('react-i18next', () => ({ // reads the real locale files
  useTranslation: () => ({
    t: (key: string, opts?: string | ({ defaultValue?: string } & Record<string, unknown>)) => {
      const found = lookup(bundles[lang], key);
      const fallback = typeof opts === 'string' ? opts : opts?.defaultValue;
      const base = typeof found === 'string' ? found : fallback ?? key;
      return opts && typeof opts === 'object'
        ? base.replace(/\{\{(\w+)\}\}/g, (_m, k) => String(opts[k] ?? ''))
        : base;
    },
    i18n: { language: lang },
  }),
}));
jest.mock('@/lib/track', () => ({ trackEvent: jest.fn() })); // no analytics in a unit test

import { BookingPhoneModal } from '../../src/components/booking-phone-modal';

function setup(props: Partial<React.ComponentProps<typeof BookingPhoneModal>> = {}) {
  const onSubmit = jest.fn();
  const onClose = jest.fn();
  const utils = render(<BookingPhoneModal isOpen onClose={onClose} onSubmit={onSubmit} {...props} />);
  return { onSubmit, onClose, ...utils };
}

// Looked up on every use: the framer-motion stub of the unit tests rebuilds
// the window on each render, so a field kept from before is no longer on the page.
const field = () => screen.getByPlaceholderText('55123456') as HTMLInputElement;
const type = (value: string) => fireEvent.change(field(), { target: { value } });

beforeEach(() => { lang = 'en'; });

describe('BookingPhoneModal number field', () => {
  it('accepts a number typed with Arabic numerals and sends it as 0-9', () => {
    const { onSubmit } = setup();
    type('٥٥١٢٣٤٥٦');
    expect(field().value).toBe('55123456');
    fireEvent.click(screen.getByRole('button', { name: 'Save & Continue' }));
    expect(onSubmit).toHaveBeenCalledWith('+97455123456');
  });

  it('accepts Persian numerals and still drops letters and signs', () => {
    setup();
    type('۵۵a1-2+3');
    expect(field().value).toBe('55123');
  });

  it('can shrink inside the row, and the country button cannot be squeezed', () => {
    setup();
    expect(field().className).toMatch(/(^|\s)min-w-0(\s|$)/);
    expect(field().className).toMatch(/(^|\s)flex-1(\s|$)/);
    const row = field().parentElement as HTMLElement;
    expect(row).toHaveAttribute('dir', 'ltr');
    expect(row.firstElementChild).toHaveClass('shrink-0');
  });
});

describe('BookingPhoneModal length error', () => {
  it('English: a Qatar number of the wrong length gets the same sentence as before, and is not sent', () => {
    const { onSubmit } = setup();
    type('1234');
    fireEvent.click(screen.getByRole('button', { name: 'Save & Continue' }));
    expect(onSubmit).not.toHaveBeenCalled();
    expect(screen.getByRole('alert').textContent).toBe('Phone number is too short or too long');
  });

  it('Arabic: the same message in Arabic', () => {
    lang = 'ar';
    const { onSubmit } = setup();
    type('1234');
    fireEvent.click(screen.getByRole('button', { name: String(lookup(bundles.ar, 'phone.saveAndContinue')) }));
    expect(onSubmit).not.toHaveBeenCalled();
    const alert = screen.getByRole('alert');
    expect(alert.textContent).toBe('رقم الهاتف قصير جداً أو طويل جداً');
    expect(alert.textContent).not.toMatch(/[A-Za-z]/); // no English
  });

  it('a country without a fixed length gets the same message', () => {
    const { onSubmit } = setup({ detectedCountryIso: 'EG' });
    type('123');
    fireEvent.click(screen.getByRole('button', { name: 'Save & Continue' }));
    expect(onSubmit).not.toHaveBeenCalled();
    expect(screen.getByRole('alert')).toHaveTextContent('Phone number is too short or too long');
  });

  it('a valid number of another country is sent with its code', () => {
    const { onSubmit } = setup({ detectedCountryIso: 'EG' });
    type('1001234567');
    fireEvent.click(screen.getByRole('button', { name: 'Save & Continue' }));
    expect(onSubmit).toHaveBeenCalledWith('+201001234567');
  });
});

describe('BookingPhoneModal country list', () => {
  const open = () => fireEvent.click(screen.getByRole('button', { name: /\+974/ }));

  it('English: the names as before, every row 44px on a phone', () => {
    setup();
    open();
    for (const name of ['Qatar', 'Saudi Arabia', 'UAE', 'UK', 'USA', 'Sri Lanka', 'Nepal']) {
      const row = screen.getByText(name).closest('button') as HTMLElement;
      expect(row.className).toMatch(/max-sm:min-h-11/);
    }
  });

  it('Arabic: Arabic names, right-to-left list, codes left-to-right', () => {
    lang = 'ar';
    setup();
    open();
    const qatar = screen.getByText('قطر').closest('button') as HTMLElement;
    const list = qatar.parentElement as HTMLElement;
    expect(list).toHaveAttribute('dir', 'rtl');
    expect(list.querySelectorAll('button')).toHaveLength(16);
    for (const row of Array.from(list.querySelectorAll('button'))) {
      expect(row.children[1].textContent).toMatch(/[\u0600-\u06FF]/);
      expect(row.children[2]).toHaveAttribute('dir', 'ltr');
      expect(row.children[2].textContent).toMatch(/^\+\d+$/);
    }
  });

  it('is not clipped by the window: the list can hang below the Save button', () => {
    setup();
    open();
    const list = screen.getByText('Nepal').closest('button')?.parentElement as HTMLElement;
    expect(list.className).toMatch(/overflow-y-auto/);
    for (let el: HTMLElement | null = list.parentElement; el; el = el.parentElement) {
      expect(el.className ?? '').not.toMatch(/overflow-hidden/);
    }
  });

  it('choosing a country still sets the code that is sent', () => {
    const { onSubmit } = setup();
    open();
    fireEvent.click(screen.getByText('Saudi Arabia'));
    type('512345678');
    fireEvent.click(screen.getByRole('button', { name: 'Save & Continue' }));
    expect(onSubmit).toHaveBeenCalledWith('+966512345678');
  });
});

describe('BookingPhoneModal window on a phone', () => {
  it('the layer scrolls and sits above the navbar; desktop keeps its layer and centring', () => {
    setup();
    const card = field().closest('.max-w-md') as HTMLElement;
    const layer = card.parentElement as HTMLElement;
    expect(layer).toHaveClass('fixed', 'inset-0', 'overflow-y-auto', 'max-h-dvh', 'items-start', 'p-4', 'z-100', 'sm:z-50');
    expect(card).toHaveClass('w-full', 'sm:my-auto');
    expect(card.className).not.toMatch(/mx-4/);
  });

  it('close button: 44px on a phone, named in the page language', () => {
    const first = setup();
    const close = screen.getByRole('button', { name: 'Close' });
    expect(close).toHaveClass('max-sm:size-11', 'shrink-0');
    fireEvent.click(close);
    expect(first.onClose).toHaveBeenCalledTimes(1);
    first.unmount();

    lang = 'ar';
    setup();
    expect(screen.getByRole('button', { name: 'إغلاق' })).toBeInTheDocument();
  });

  it('skip link is 44px on a phone', () => {
    setup({ allowSkip: true });
    expect(screen.getByRole('button', { name: String(lookup(bundles.en, 'phone.skipForNow')) })).toHaveClass('max-sm:min-h-11');
  });
});
