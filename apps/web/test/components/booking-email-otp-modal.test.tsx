/**
 * E-mail code window (on /bookings/[id]) on a phone and on an Arabic page:
 * the code can be typed with an Arabic-numeral keypad, the window scrolls and
 * sits above the navbar, the close button is 44px and named in the page
 * language, and the address inside the Arabic sentence stays left-to-right.
 *
 * The verify and resend requests are unchanged; one case pins the payload.
 */
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';

let lang = 'en';
const TEXT: Record<string, Record<string, string>> = {
  en: { 'common.close': 'Close', 'booking.emailOtp.description': 'We sent a 6-digit code to your inbox.' },
  ar: { 'common.close': 'إغلاق', 'booking.emailOtp.description': 'أرسلنا رمزاً من 6 أرقام إلى بريدك.' },
};
jest.mock('react-i18next', () => ({ // language-aware stub of the translation hook
  useTranslation: () => ({
    t: (key: string, opts?: { defaultValue?: string } & Record<string, unknown>) => {
      const base = TEXT[lang][key] ?? opts?.defaultValue ?? key;
      return opts ? base.replace(/\{\{(\w+)\}\}/g, (_m, k) => String(opts[k] ?? '')) : base;
    },
    i18n: { language: lang },
  }),
}));

const post = jest.fn();
jest.mock('@/lib/api', () => ({ __esModule: true, default: { post: (...args: unknown[]) => post(...args) } })); // no network in a unit test
jest.mock('@/lib/api-error', () => ({ getApiError: (_err: unknown, fallback: string) => fallback })); // the fallback text is enough here

import { BookingEmailOtpModal } from '@/components/booking-email-otp-modal';

function setup(props: Partial<React.ComponentProps<typeof BookingEmailOtpModal>> = {}) {
  const onVerified = jest.fn();
  const onClose = jest.fn();
  const utils = render(
    <BookingEmailOtpModal isOpen onClose={onClose} onVerified={onVerified} bookingId="b-1" {...props} />,
  );
  return { onVerified, onClose, ...utils };
}

// Looked up on every use: the framer-motion stub of the unit tests rebuilds
// the window on each render, so a field kept from before is no longer on the page.
const field = () => screen.getByRole('textbox') as HTMLInputElement;
const type = (value: string) => fireEvent.change(field(), { target: { value } });

beforeEach(() => {
  lang = 'en';
  post.mockReset();
  post.mockResolvedValue({ data: {} });
  jest.useFakeTimers();
});
afterEach(() => {
  jest.runOnlyPendingTimers();
  jest.useRealTimers();
});

describe('BookingEmailOtpModal code field', () => {
  it('a code typed with Arabic numerals appears as 0-9 and is sent as 0-9', async () => {
    const { onVerified } = setup();
    type('١٢٣٤٥٦');
    expect(field().value).toBe('123456');
    await act(async () => { jest.advanceTimersByTime(1); });
    await waitFor(() => expect(onVerified).toHaveBeenCalledTimes(1));
    expect(post).toHaveBeenCalledWith('/bookings/b-1/verify-email-otp', { code: '123456' });
  });

  it('Persian numerals work too; letters are dropped and six digits is the limit', () => {
    setup();
    type('۱۲a');
    expect(field().value).toBe('12');
    type('12٣٤5');
    expect(field().value).toBe('12345');
    expect(post).not.toHaveBeenCalled();
  });

  it('the code reads left to right on an Arabic page', () => {
    lang = 'ar';
    setup();
    expect(field()).toHaveAttribute('dir', 'ltr');
    expect(field()).toHaveAttribute('inputmode', 'numeric');
  });
});

describe('BookingEmailOtpModal window on a phone', () => {
  it('the layer scrolls and sits above the navbar; desktop keeps its layer and centring', () => {
    setup();
    const card = screen.getByRole('dialog');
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

  it('resend is 44px on a phone', () => {
    setup();
    const resend = screen.getAllByRole('button').find((b) => /resend/i.test(b.textContent ?? ''));
    expect(resend).toBeDefined();
    expect(resend).toHaveClass('max-sm:min-h-11');
  });

  it('the address in the description is isolated left-to-right and can wrap', () => {
    lang = 'ar';
    setup({ emailHint: 'a.very.long.address@example.com' });
    const description = document.getElementById('booking-email-otp-description') as HTMLElement;
    expect(description).toHaveClass('user-text');
    expect(description).toHaveTextContent('أرسلنا رمزاً من 6 أرقام إلى بريدك. (a.very.long.address@example.com)');
    const address = description.querySelector('bdi') as HTMLElement;
    expect(address).toHaveAttribute('dir', 'ltr');
    expect(address).toHaveTextContent('a.very.long.address@example.com');
  });

  it('no address, no brackets', () => {
    setup();
    const description = document.getElementById('booking-email-otp-description') as HTMLElement;
    expect(description.textContent).toBe('We sent a 6-digit code to your inbox.');
    expect(description.querySelector('bdi')).toBeNull();
  });
});
