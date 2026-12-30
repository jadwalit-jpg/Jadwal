/**
 * /reset-password, /verify-email, /account/change-password and
 * /forgot-password in Arabic and on a phone.
 *
 * Their error sentences were written in English in the code, so an Arabic page
 * showed English under an Arabic heading; the show/hide button of the reset
 * form had no accessible name and was a 16px target; the password rules sat in
 * a placeholder that no longer fits once phone fields are 16px; and the e-mail
 * field of the forgot form drew a trailing "@" or "." on the wrong side.
 *
 * English wording is unchanged. Uses the app's real English and Arabic strings.
 */
import { fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import i18n from '@/lib/i18n';
import * as navigation from 'next/navigation';

const auth = { user: { id: 'u1' }, loading: false, checkAuth: jest.fn() };
jest.mock('@/context/auth-context', () => ({ useAuth: () => auth })); // signed in
const toast = jest.fn();
jest.mock('@/components/toast', () => ({ useToast: () => ({ toast }) })); // no toast host
jest.mock('@/components/navbar', () => ({ __esModule: true, default: () => null })); // page body only
const api = { get: jest.fn(), post: jest.fn() };
jest.mock('@/lib/api', () => ({ __esModule: true, default: api })); // no network

import ResetPasswordPage from '@/app/reset-password/page';
import VerifyEmailPage from '@/app/verify-email/page';
import ChangePasswordPage from '@/app/account/change-password/page';
import ForgotPasswordPage from '@/app/forgot-password/page';

const TOKEN = 'a'.repeat(64);

/** An error shaped like the ones axios throws for an API response. */
function apiError(status: number, data: Record<string, unknown>) {
  return { isAxiosError: true, response: { status, data } };
}

function withQuery(query: string) {
  jest.spyOn(navigation, 'useSearchParams').mockReturnValue(new URLSearchParams(query) as never); // the link's query string
}

function renderWithClient(ui: React.ReactElement) {
  const client = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
  return render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>);
}

function type(id: string, value: string) {
  fireEvent.change(document.getElementById(id)!, { target: { value } });
}

beforeEach(() => {
  toast.mockReset(); // fresh call counts
  api.get.mockReset(); // fresh call counts
  api.post.mockReset(); // fresh call counts
  auth.checkAuth.mockReset(); // fresh call counts
});

afterEach(async () => {
  jest.restoreAllMocks(); // the plain useSearchParams again
  await i18n.changeLanguage('en');
});

describe('/reset-password', () => {
  beforeEach(() => withQuery(`token=${TOKEN}`));

  it('the show/hide button has a name and switches the field', () => {
    renderWithClient(<ResetPasswordPage />);
    const field = document.getElementById('reset-password')!;

    expect(field).toHaveAttribute('type', 'password');
    fireEvent.click(screen.getByRole('button', { name: 'Show password' }));
    expect(field).toHaveAttribute('type', 'text');
    expect(screen.getByRole('button', { name: 'Hide password' })).toBeInTheDocument();
  });

  it('the show/hide button is as tall as the field and 44px wide', () => {
    renderWithClient(<ResetPasswordPage />);
    const button = screen.getByRole('button', { name: 'Show password' });

    expect(button).toHaveClass('inset-y-0', 'w-11');
  });

  it('English: the password rules keep their wording and also sit under the field', () => {
    renderWithClient(<ResetPasswordPage />);
    const field = document.getElementById('reset-password')!;

    expect(field).toHaveAttribute('placeholder', 'A-Z, a-z, 0-9, min 8 chars');
    const hint = document.getElementById(field.getAttribute('aria-describedby')!)!;
    expect(hint).toHaveTextContent('A-Z, a-z, 0-9, min 8 chars');
    // Under the field on phones only; inside it (the placeholder) from 640px up.
    expect(hint).toHaveClass('sm:hidden');
    expect(field).toHaveClass('max-sm:placeholder:text-transparent');
  });

  it('Arabic: a password that fails the check is reported in Arabic', async () => {
    await i18n.changeLanguage('ar');
    renderWithClient(<ResetPasswordPage />);
    type('reset-password', 'short');
    type('reset-password-confirm', 'short');
    fireEvent.submit(document.querySelector('form')!);

    expect(toast).toHaveBeenCalledWith('يجب ألا تقل كلمة المرور عن 8 أحرف', 'error');
    expect(api.post).not.toHaveBeenCalled();
  });

  it('a failed reset with no message from the API: the same sentence, in the page language', async () => {
    api.post.mockRejectedValue(apiError(500, {})); // no message
    const { unmount } = renderWithClient(<ResetPasswordPage />);
    type('reset-password', 'Password1');
    type('reset-password-confirm', 'Password1');
    fireEvent.submit(document.querySelector('form')!);

    expect(await screen.findByText('Reset failed. The link may have expired.')).toBeInTheDocument();
    expect(api.post).toHaveBeenCalledWith('/auth/reset-password', { token: TOKEN, newPassword: 'Password1' });
    unmount();

    await i18n.changeLanguage('ar');
    renderWithClient(<ResetPasswordPage />);
    type('reset-password', 'Password1');
    type('reset-password-confirm', 'Password1');
    fireEvent.submit(document.querySelector('form')!);

    expect(await screen.findByText('فشلت إعادة التعيين. ربما انتهت صلاحية الرابط.')).toBeInTheDocument();
  });
});

describe('/verify-email', () => {
  it('no token in the link: the reason is in the page language', async () => {
    const { unmount } = render(<VerifyEmailPage />);
    expect(await screen.findByText('No verification token found in the link.')).toBeInTheDocument();
    unmount();

    await i18n.changeLanguage('ar');
    render(<VerifyEmailPage />);
    expect(await screen.findByText('لم يتم العثور على رمز التحقق في الرابط.')).toBeInTheDocument();
    expect(api.get).not.toHaveBeenCalled();
  });

  it('a refused token with no message from the API: Arabic on an Arabic page', async () => {
    withQuery('token=abc');
    api.get.mockRejectedValue(apiError(400, {})); // no message
    await i18n.changeLanguage('ar');
    render(<VerifyEmailPage />);

    expect(await screen.findByText('فشل التحقق. ربما انتهت صلاحية الرابط.')).toBeInTheDocument();
    expect(api.get).toHaveBeenCalledWith('/auth/verify-email?token=abc');
  });
});

describe('/account/change-password', () => {
  it('Arabic: the page, the show/hide names and the field check are Arabic', async () => {
    await i18n.changeLanguage('ar');
    render(<ChangePasswordPage />);

    expect(screen.getByRole('heading', { name: 'تغيير كلمة المرور' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'إظهار كلمة المرور الحالية' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'إظهار كلمة المرور الجديدة' })).toBeInTheDocument();

    type('cp-current', 'OldPassword1');
    type('cp-new', 'alllowercase1');
    type('cp-confirm', 'alllowercase1');
    fireEvent.submit(document.querySelector('form')!);

    expect(
      await screen.findByText('يجب أن تحتوي كلمة المرور على حرف كبير واحد على الأقل'),
    ).toBeInTheDocument();
    expect(api.post).not.toHaveBeenCalled();
  });

  it('English: the request is the same as before', async () => {
    api.post.mockResolvedValue({ data: {} }); // the password is changed
    render(<ChangePasswordPage />);
    type('cp-current', 'OldPassword1');
    type('cp-new', 'NewPassword1');
    type('cp-confirm', 'NewPassword1');
    fireEvent.submit(document.querySelector('form')!);

    await screen.findByRole('button', { name: 'Change password' });
    expect(api.post).toHaveBeenCalledWith('/auth/change-password', {
      currentPassword: 'OldPassword1',
      newPassword: 'NewPassword1',
    });
  });

  it('both show/hide buttons are as tall as their field and 44px wide', () => {
    render(<ChangePasswordPage />);

    for (const name of ['Show current password', 'Show new password']) {
      expect(screen.getByRole('button', { name })).toHaveClass('inset-y-0', 'w-11');
    }
  });
});

describe('/forgot-password', () => {
  it('Arabic: the e-mail field reads left to right and the request is the same as before', async () => {
    api.post.mockResolvedValue({ data: {} }); // the link is sent
    await i18n.changeLanguage('ar');
    renderWithClient(<ForgotPasswordPage />);
    const field = document.getElementById('forgot-email')!;

    expect(field).toHaveAttribute('dir', 'ltr');
    // Still on the same side as the label above it.
    expect(field).toHaveClass('rtl:text-right');

    type('forgot-email', 'Ali@Example.com');
    fireEvent.submit(document.querySelector('form')!);

    expect(await screen.findByRole('heading', { name: 'تحقق من بريدك' })).toBeInTheDocument();
    expect(api.post).toHaveBeenCalledWith('/auth/forgot-password', { email: 'ali@example.com' });
  });
});
