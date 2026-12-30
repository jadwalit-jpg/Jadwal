/**
 * /register on a phone and in Arabic.
 *
 *   - Field checks and the "password is too weak" reason were English on the
 *     Arabic form (the strength library only writes English), and the sample
 *     name in the first field was "John Doe".
 *   - After sign-up the address the link went to had no place to break, so a
 *     long one was cut off by the card on a narrow screen.
 *   - The phone field showed "+974 1234 5678" back to front in Arabic, and the
 *     e-mail field drew a trailing "@" or "." on the wrong side while typing.
 *   - The password rules moved under the field on phones; hidden from 640px up,
 *     that line must not change the spacing of the desktop form.
 *
 * English wording is unchanged. Uses the app's real English and Arabic strings.
 */
import { fireEvent, render, screen } from '@testing-library/react';
import i18n from '@/lib/i18n';

jest.mock('@/context/auth-context', () => ({ useAuth: () => ({ user: null, loading: false }) })); // signed out
const api = { post: jest.fn() };
jest.mock('@/lib/api', () => ({ __esModule: true, default: api, API_BASE: '/api' })); // no network
const evaluatePassword = jest.fn();
jest.mock('@/lib/password-strength', () => ({ evaluatePassword: (...args: unknown[]) => evaluatePassword(...args) })); // no zxcvbn download

import RegisterForm from '@/app/register/register-form';

const LIBRARY_REASON = 'This is a top-10 common password';
const WEAK = { score: 0, ok: false, warning: LIBRARY_REASON, suggestions: [] };
const STRONG = { score: 4, ok: true, warning: '', suggestions: [] };
const LONG_EMAIL = 'a.very.long.first.name.and.family.name.2026@a-long-company-domain.example.com';

/** An error shaped like the ones axios throws for an API response. */
function apiError(status: number, data: Record<string, unknown>) {
  return { isAxiosError: true, response: { status, data } };
}

function fill(fields: { name?: string; email?: string; password?: string; confirm?: string; phone?: string }) {
  const set = (id: string, value: string | undefined) => {
    if (value !== undefined) fireEvent.change(document.getElementById(id)!, { target: { value } });
  };
  set('register-full-name', fields.name);
  set('register-email', fields.email);
  set('register-password', fields.password);
  set('register-confirm-password', fields.confirm);
  set('register-phone', fields.phone);
}

/** The form's own submit (the button stays disabled until the consent box is ticked). */
function submit() {
  fireEvent.submit(document.querySelector('form')!);
}

beforeEach(() => {
  api.post.mockReset(); // fresh call counts
  evaluatePassword.mockReset(); // fresh call counts
  evaluatePassword.mockResolvedValue(STRONG); // accepted unless a test says otherwise
});

afterEach(async () => {
  await i18n.changeLanguage('en');
});

describe('<RegisterForm /> in Arabic', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('ar');
  });

  it('the sample name is Arabic and the phone field reads left to right', () => {
    render(<RegisterForm />);

    expect(document.getElementById('register-full-name')).toHaveAttribute('placeholder', 'محمد أحمد');
    expect(document.getElementById('register-phone')).toHaveAttribute('dir', 'ltr');
  });

  it('the e-mail field reads left to right and stays on the same side as the other fields', () => {
    render(<RegisterForm />);
    const field = document.getElementById('register-email')!;

    expect(field).toHaveAttribute('dir', 'ltr');
    expect(field).toHaveClass('rtl:text-right');
  });

  it('field checks are shown in Arabic', () => {
    render(<RegisterForm />);

    fill({ name: 'Ali 2' });
    submit();
    expect(screen.getByText('لا يمكن أن يحتوي الاسم على أرقام')).toBeInTheDocument();

    fill({ name: 'Ali Ahmed', email: 'not-an-email' });
    submit();
    expect(screen.getByText('عنوان البريد الإلكتروني غير صحيح')).toBeInTheDocument();

    fill({ email: 'ali@example.com', password: 'short' });
    submit();
    expect(screen.getByText('يجب ألا تقل كلمة المرور عن 8 أحرف')).toBeInTheDocument();
    expect(api.post).not.toHaveBeenCalled();
  });

  it('a weak password gets the Arabic sentence, not the library\'s English reason', async () => {
    evaluatePassword.mockResolvedValue(WEAK); // the library rejects it
    render(<RegisterForm />);
    fill({ name: 'Ali Ahmed', email: 'ali@example.com', password: 'Password1', confirm: 'Password1' });
    submit();

    expect(
      await screen.findByText('كلمة المرور ضعيفة جداً. استخدم كلمة مرور أطول وأقل شيوعاً.'),
    ).toBeInTheDocument();
    // Not in the error box and not under the strength bar either.
    expect(await screen.findByText('ضعيفة جداً')).toBeInTheDocument();
    expect(screen.queryByText(LIBRARY_REASON)).not.toBeInTheDocument();
    expect(api.post).not.toHaveBeenCalled();
  });

  it('a phone number that is not valid is reported in Arabic', async () => {
    render(<RegisterForm />);
    fill({ name: 'Ali Ahmed', email: 'ali@example.com', password: 'Password1', confirm: 'Password1', phone: '12' });
    submit();

    expect(await screen.findByText('رقم الهاتف غير صحيح')).toBeInTheDocument();
  });
});

describe('<RegisterForm /> in English', () => {
  it('keeps the sample name and the validator\'s sentences', () => {
    render(<RegisterForm />);
    expect(document.getElementById('register-full-name')).toHaveAttribute('placeholder', 'John Doe');

    fill({ name: 'Ali 2' });
    submit();
    expect(screen.getByText('Name cannot contain numbers')).toBeInTheDocument();
  });

  it('a weak password still shows the library\'s own reason', async () => {
    evaluatePassword.mockResolvedValue(WEAK); // the library rejects it
    render(<RegisterForm />);
    fill({ name: 'Ali Ahmed', email: 'ali@example.com', password: 'Password1', confirm: 'Password1' });
    submit();

    // Once in the error box and once under the strength bar.
    expect((await screen.findAllByText(LIBRARY_REASON)).length).toBeGreaterThanOrEqual(1);
    expect(api.post).not.toHaveBeenCalled();
  });
});

describe('<RegisterForm /> password rules under the field', () => {
  it('hidden from 640px up, the line adds no gap under the field', async () => {
    render(<RegisterForm />);
    const field = document.getElementById('register-password')!;
    const hint = document.getElementById(field.getAttribute('aria-describedby')!)!;
    const group = field.parentElement!;

    expect(hint).toHaveClass('sm:hidden');
    // A hidden line is still the last child, and the group's spacing gives a
    // bottom margin to every child but the last. The field drops that margin
    // from 640px up while it is second to last: while only the hint follows it.
    expect(field).toHaveClass('sm:nth-last-2:mb-0');
    expect(field.nextElementSibling).toBe(hint);
    expect(group.lastElementChild).toBe(hint);

    // With the strength bar shown the field is third from last, so it keeps the
    // margin it always had above the bar.
    fill({ password: 'Password1' });
    await screen.findByText('Strong');
    expect(group.lastElementChild).not.toBe(hint);
    expect(group.children[group.children.length - 3]).toBe(field);
  });
});

describe('<RegisterForm /> after sign-up', () => {
  async function signUp() {
    api.post.mockResolvedValue({ data: {} }); // the account is created
    render(<RegisterForm />);
    fill({ name: 'Ali Ahmed', email: LONG_EMAIL, password: 'Password1', confirm: 'Password1' });
    fireEvent.click(screen.getByRole('checkbox'));
    submit();
    return screen.findByText(LONG_EMAIL);
  }

  it('sends the same request as before', async () => {
    await signUp();

    expect(api.post).toHaveBeenCalledWith('/auth/register', {
      fullName: 'Ali Ahmed',
      email: LONG_EMAIL,
      password: 'Password1',
      phone: undefined,
      termsAccepted: true,
      website: undefined,
    });
  });

  it('a long address can break and stays left to right', async () => {
    const address = await signUp();

    expect(address).toHaveClass('user-text');
    expect(address).toHaveAttribute('dir', 'ltr');
  });

  it('resend: the confirmation keeps its English wording', async () => {
    await signUp();
    api.post.mockResolvedValue({ data: {} }); // the link is sent again
    fireEvent.click(screen.getByRole('button', { name: 'Resend verification email' }));

    expect(await screen.findByText('A new verification link has been sent.')).toBeInTheDocument();
    expect(api.post).toHaveBeenLastCalledWith('/auth/resend-verification', { email: LONG_EMAIL });
  });

  it('resend cool-down: "about a minute", then the number of minutes rounded up', async () => {
    await signUp();
    const resend = screen.getByRole('button', { name: 'Resend verification email' });

    api.post.mockRejectedValue(apiError(429, { retryAfterSec: 60 })); // cool-down active
    fireEvent.click(resend);
    expect(
      await screen.findByText('Too many attempts. Please wait about a minute and try again.'),
    ).toBeInTheDocument();

    api.post.mockRejectedValue(apiError(429, { retryAfterSec: 121 })); // 2 min 1 s
    fireEvent.click(resend);
    expect(
      await screen.findByText('Too many attempts. Please wait about 3 minutes and try again.'),
    ).toBeInTheDocument();
  });

  it('resend failure: the same sentence as before', async () => {
    await signUp();
    api.post.mockRejectedValue(apiError(500, {})); // server error
    fireEvent.click(screen.getByRole('button', { name: 'Resend verification email' }));

    expect(await screen.findByText('Something went wrong. Please try again.')).toBeInTheDocument();
  });
});
