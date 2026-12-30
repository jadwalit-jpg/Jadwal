/**
 * /login messages follow the page language, and the sign-in flow itself is
 * unchanged:
 *   - a failed field check shows the Arabic sentence on an Arabic page;
 *   - the API's EMAIL_NOT_VERIFIED marker still opens the "verify your email"
 *     box instead of the red error;
 *   - the resend cool-down keeps its English wording ("about a minute",
 *     "about 5 minutes") and is a plural key, so Arabic can use its own forms;
 *   - a staff account is still signed out again and told to use its portal.
 */
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import i18n from '@/lib/i18n';

const login = jest.fn();
const checkAuth = jest.fn();
jest.mock('@/context/auth-context', () => ({ useAuth: () => ({ user: null, loading: false, login, checkAuth }) })); // signed out
const api = { post: jest.fn() };
jest.mock('@/lib/api', () => ({ __esModule: true, default: api, API_BASE: '/api' })); // no network

import LoginForm from '@/app/login/login-form';

/** An error shaped like the ones axios throws for an API response. */
function apiError(status: number, data: Record<string, unknown>) {
  return { isAxiosError: true, response: { status, data } };
}

function fillAndSubmit(email: string, password: string) {
  fireEvent.change(document.getElementById('login-email')!, { target: { value: email } });
  fireEvent.change(document.getElementById('login-password')!, { target: { value: password } });
  fireEvent.submit(document.querySelector('form')!);
}

beforeEach(() => {
  login.mockReset(); // fresh call counts
  checkAuth.mockReset(); // fresh call counts
  checkAuth.mockResolvedValue(undefined); // the form awaits it
  api.post.mockReset(); // fresh call counts
});

afterEach(async () => {
  await i18n.changeLanguage('en');
});

describe('<LoginForm /> field checks', () => {
  it('English: the sentence is the one the validator always gave', () => {
    render(<LoginForm />);
    fillAndSubmit('not-an-email', 'Password1');

    expect(screen.getByText('Invalid email address')).toBeInTheDocument();
    expect(login).not.toHaveBeenCalled();
  });

  it('Arabic: the same check is shown in Arabic', async () => {
    await i18n.changeLanguage('ar');
    render(<LoginForm />);
    fillAndSubmit('not-an-email', 'Password1');

    expect(screen.getByText('عنوان البريد الإلكتروني غير صحيح')).toBeInTheDocument();
    expect(screen.queryByText('Invalid email address')).not.toBeInTheDocument();
    expect(login).not.toHaveBeenCalled();
  });
});

describe('<LoginForm /> e-mail field', () => {
  // In a right-to-left field a trailing "@" or "." is drawn before the text
  // until the next letter is typed ("ali@" shows as "@ali").
  it('Arabic: reads left to right and stays on the same side as the password field', async () => {
    await i18n.changeLanguage('ar');
    render(<LoginForm />);
    const field = document.getElementById('login-email')!;

    expect(field).toHaveAttribute('dir', 'ltr');
    expect(field).toHaveClass('rtl:text-right');
  });
});

describe('<LoginForm /> sign-in errors', () => {
  it('no message from the API: "Invalid email or password", in the page language', async () => {
    login.mockRejectedValue(apiError(401, {})); // an answer with no message
    const { unmount } = render(<LoginForm />);
    fillAndSubmit('ali@example.com', 'Password1');
    expect(await screen.findByText('Invalid email or password')).toBeInTheDocument();
    unmount();

    await i18n.changeLanguage('ar');
    render(<LoginForm />);
    fillAndSubmit('ali@example.com', 'Password1');
    expect(await screen.findByText('البريد الإلكتروني أو كلمة المرور غير صحيحة')).toBeInTheDocument();
  });

  it('a staff account is signed out again and sent to its own portal', async () => {
    login.mockResolvedValue({ role: 'VENDOR' }); // not a customer
    api.post.mockResolvedValue({ data: {} }); // the logout call
    render(<LoginForm />);
    fillAndSubmit('host@example.com', 'Password1');

    expect(await screen.findByText('Please use the appropriate portal to sign in.')).toBeInTheDocument();
    expect(api.post).toHaveBeenCalledWith('/auth/logout');
    expect(checkAuth).toHaveBeenCalled();
  });
});

describe('<LoginForm /> unverified email', () => {
  async function openVerifyBox() {
    login.mockRejectedValue(apiError(403, { message: 'EMAIL_NOT_VERIFIED' })); // the API's marker
    render(<LoginForm />);
    fillAndSubmit('ali@example.com', 'Password1');
    return screen.findByRole('button', { name: i18n.t('auth.resendVerification') });
  }

  it('Arabic: the marker opens the verify box and is never printed', async () => {
    await i18n.changeLanguage('ar');
    await openVerifyBox();

    expect(screen.getByText('يرجى التحقق من بريدك الإلكتروني قبل تسجيل الدخول.')).toBeInTheDocument();
    expect(screen.queryByText(/EMAIL_NOT_VERIFIED/)).not.toBeInTheDocument();
  });

  it('resend cool-down of under a minute: "about a minute"', async () => {
    const resend = await openVerifyBox();
    api.post.mockRejectedValue(apiError(429, { retryAfterSec: 45 })); // cool-down active
    fireEvent.click(resend);

    expect(
      await screen.findByText('Too many attempts. Please wait about a minute and try again.'),
    ).toBeInTheDocument();
    expect(api.post).toHaveBeenCalledWith('/auth/resend-verification', { email: 'ali@example.com' });
  });

  it('resend cool-down of several minutes: the number of minutes, rounded up', async () => {
    const resend = await openVerifyBox();
    api.post.mockRejectedValue(apiError(429, { retryAfterSec: 241 })); // 4 min 1 s
    fireEvent.click(resend);

    expect(
      await screen.findByText('Too many attempts. Please wait about 5 minutes and try again.'),
    ).toBeInTheDocument();
  });

  it('any other resend failure keeps the "failed to send" line', async () => {
    const resend = await openVerifyBox();
    api.post.mockRejectedValue(apiError(500, {})); // server error
    fireEvent.click(resend);

    await waitFor(() => expect(screen.getByText('Failed to send. Please try again.')).toBeInTheDocument());
  });
});
