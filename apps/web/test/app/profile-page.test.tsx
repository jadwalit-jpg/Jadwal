/**
 * /profile on a phone and in Arabic.
 *
 * Measured at 320 px in English: the page was 13 px wider than the screen.
 * The name-and-email block of the header card was as wide as its longest
 * line ("customer@… · Member Since December 2026", no wrapping) and stuck out
 * of the card on both sides. In Arabic the page printed "QAR 1500.00", the
 * year in Arabic-Indic digits next to Western ones, the phone number
 * back to front ("67 •••••• 974+") and the field errors in English.
 *
 * Uses the app's real English and Arabic strings, so a test fails when a key
 * is missing from a locale file.
 */
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import i18n from '@/lib/i18n';

const checkAuth = jest.fn();
jest.mock('@/context/auth-context', () => ({ useAuth: () => ({ checkAuth }) })); // signed in
const toast = jest.fn();
jest.mock('@/components/toast', () => ({ useToast: () => ({ toast }) })); // no toast host
jest.mock('@/components/navbar', () => ({ __esModule: true, default: () => null })); // page body only
jest.mock('@/components/footer', () => ({ __esModule: true, default: () => null })); // page body only
// Its own test: test/components/account-data-controls.test.tsx
jest.mock('@/components/account-data-controls', () => ({ AccountDataControls: () => null })); // tested apart
const api = { get: jest.fn(), patch: jest.fn() };
jest.mock('@/lib/api', () => ({ __esModule: true, default: api })); // no network

import ProfilePage from '../../src/app/profile/page';

const PROFILE = {
  id: 'u1',
  fullName: 'Fatima Al-Kuwari',
  email: 'fatima.alkuwari.long.address@example-mail.qa',
  phone: '+97455932567' as string | null,
  emailVerified: true,
  role: 'CUSTOMER',
  createdAt: '2025-03-15T10:00:00.000Z',
  stats: { totalBookings: 12, upcomingCount: 2, completedCount: 9, totalSpent: 1500 },
};

/** Answers the two requests the page makes; `profile: null` makes the first one fail. */
function serve(profile: typeof PROFILE | null, points = { loyaltyPoints: 1250, qarPerPoint: 0.01 }) {
  api.get.mockImplementation((url: string) => {
    if (url === '/users/profile') {
      return profile ? Promise.resolve({ data: profile }) : Promise.reject(new Error('no profile'));
    }
    if (url === '/users/points') return Promise.resolve({ data: points });
    return Promise.reject(new Error(`unexpected request: ${url}`));
  });
}

function renderPage() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <ProfilePage />
    </QueryClientProvider>,
  );
}

/** The header card: the one that holds the name as a heading. */
async function headerCard() {
  const name = await screen.findByRole('heading', { level: 2, name: PROFILE.fullName });
  return { name, block: name.parentElement!.parentElement as HTMLElement };
}

async function useArabic() {
  await act(async () => {
    await i18n.changeLanguage('ar');
  });
}

afterEach(async () => {
  await act(async () => {
    await i18n.changeLanguage('en');
  });
});

describe('header card on a phone', () => {
  it('keeps the name-and-email block inside the card and lets both wrap', async () => {
    serve(PROFILE);
    renderPage();
    const { name, block } = await headerCard();

    // Full width below md (a centred column), so its lines wrap in the card.
    expect(block).toHaveClass('w-full', 'md:w-auto', 'min-w-0');
    // One truncated line from sm up, as before; wrapping below.
    expect(name).toHaveClass('user-text', 'sm:truncate');
    expect(name).not.toHaveClass('truncate');

    const email = within(block).getByText(PROFILE.email);
    expect(email).toHaveAttribute('dir', 'ltr');
    expect(email).toHaveClass('block', 'sm:inline');
    const line = email.parentElement as HTMLElement;
    expect(line).toHaveClass('user-text', 'sm:truncate');
    expect(line).not.toHaveClass('truncate');
    // The words did not change.
    expect(line).toHaveTextContent(`${PROFILE.email} · Member Since March 2025`);
  });

  it('shows the whole email in the contact card', async () => {
    serve(PROFILE);
    renderPage();
    await headerCard();

    const emails = screen.getAllByText(PROFILE.email);
    const inContactCard = emails[emails.length - 1];
    expect(inContactCard.tagName).toBe('P');
    expect(inContactCard).toHaveAttribute('dir', 'ltr');
    expect(inContactCard).toHaveClass('user-text', 'sm:truncate');
    expect(inContactCard).not.toHaveClass('truncate');
  });
});

describe('money, dates and points', () => {
  it('reads as before in English', async () => {
    serve(PROFILE);
    renderPage();

    expect(await screen.findByText('QAR 1,500.00')).toBeInTheDocument();
    expect(await screen.findByText('1,250.00')).toBeInTheDocument();
    expect(screen.getByText('Worth QAR 12.50')).toBeInTheDocument();
    expect(screen.getByText('Wanasa points')).toBeInTheDocument();
    expect(screen.getByText('March 2025')).toBeInTheDocument();
    expect(screen.getByText('12 total')).toBeInTheDocument();
  });

  it('follows the page language in Arabic, with Western digits throughout', async () => {
    await useArabic();
    serve(PROFILE);
    renderPage();

    // Amount first, Arabic currency name after it, as on the listing cards.
    expect(await screen.findByText('1,500.00 ر.ق')).toBeInTheDocument();
    expect(await screen.findByText('1,250.00')).toBeInTheDocument();
    expect(screen.getByText('بقيمة 12.50 ر.ق')).toBeInTheDocument();
    expect(screen.getByText('نقاط وناسة')).toBeInTheDocument();
    expect(screen.getByText('مارس 2025')).toBeInTheDocument();
    expect(screen.getByText('الإجمالي: 12')).toBeInTheDocument();
    expect(screen.getByText('معلومات الاتصال')).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/[\u0660-\u0669]/); // no Arabic-Indic digits
    expect(document.body.textContent).not.toMatch(/QAR/);
  });

  it('rounds the worth of the points as it always did, the same as the booking page', async () => {
    // 10.5 points at 0.01 is 0.105: the page printed 0.10 (toFixed), while
    // toLocaleString alone makes it 0.11.
    serve(PROFILE, { loyaltyPoints: 10.5, qarPerPoint: 0.01 });
    renderPage();

    expect(await screen.findByText('Worth QAR 0.10')).toBeInTheDocument();
    expect(screen.getByText('10.50')).toBeInTheDocument();
  });

  it('invites to earn points when the balance is worth nothing yet', async () => {
    await useArabic();
    serve(PROFILE, { loyaltyPoints: 0, qarPerPoint: 0.01 });
    renderPage();

    expect(await screen.findByText('اكسب نقاطاً مع كل حجز.')).toBeInTheDocument();
    expect(screen.getByText('0.00')).toBeInTheDocument();
  });
});

describe('phone number', () => {
  it('is laid out left to right on the Arabic page, masked or shown', async () => {
    await useArabic();
    serve(PROFILE);
    renderPage();

    const masked = await screen.findByText('+974 •••••• 67');
    expect(masked).toHaveAttribute('dir', 'ltr');

    const reveal = screen.getByRole('button', { name: 'إظهار رقم الهاتف' });
    expect(reveal).toHaveClass('max-sm:size-11'); // 44px to tap
    fireEvent.click(reveal);
    expect(screen.getByText(PROFILE.phone!)).toHaveAttribute('dir', 'ltr');
  });

  it('leaves "not set" in the page direction', async () => {
    await useArabic();
    serve({ ...PROFILE, phone: null });
    renderPage();

    expect(await screen.findByText('غير محدد')).not.toHaveAttribute('dir');
  });
});

describe('editing', () => {
  it('opens a phone keypad field that keeps the "+" in front', async () => {
    serve(PROFILE);
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: 'Edit' }));

    const phone = screen.getByPlaceholderText('+974 XXXX XXXX');
    expect(phone).toHaveAttribute('type', 'tel');
    expect(phone).toHaveAttribute('dir', 'ltr');
    expect(phone).toHaveValue(PROFILE.phone);
    expect(phone).toHaveClass('max-sm:min-h-11');
    expect(screen.getByDisplayValue(PROFILE.fullName)).toHaveClass('max-sm:min-h-11');
  });

  it('explains a rejected name and phone in Arabic and sends nothing', async () => {
    await useArabic();
    serve(PROFILE);
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: 'تعديل' }));

    fireEvent.change(screen.getByDisplayValue(PROFILE.fullName), { target: { value: 'A' } });
    fireEvent.change(screen.getByPlaceholderText('+974 XXXX XXXX'), { target: { value: 'abc' } });
    fireEvent.click(screen.getByRole('button', { name: 'حفظ' }));

    expect(screen.getByText('الاسم قصير جداً')).toBeInTheDocument();
    expect(screen.getByText('رقم الهاتف غير صحيح')).toBeInTheDocument();
    expect(api.patch).not.toHaveBeenCalled();
  });

  it('still saves a changed name', async () => {
    serve(PROFILE);
    api.patch.mockResolvedValue({ data: { fullName: 'Fatima Kuwari', phone: PROFILE.phone } });
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: 'Edit' }));

    fireEvent.change(screen.getByDisplayValue(PROFILE.fullName), { target: { value: 'Fatima Kuwari' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() =>
      expect(api.patch).toHaveBeenCalledWith('/users/profile', { fullName: 'Fatima Kuwari' }),
    );
    expect(await screen.findByRole('heading', { level: 2, name: 'Fatima Kuwari' })).toBeInTheDocument();
    // Back out of edit mode once the save has gone through.
    expect(await screen.findByRole('button', { name: 'Edit' })).toBeInTheDocument();
    expect(toast).toHaveBeenCalledWith('Profile updated successfully', 'success');
  });
});

describe('when the profile cannot be loaded', () => {
  it('links back to the home page of the page language', async () => {
    await useArabic();
    serve(null);
    renderPage();

    const home = await screen.findByRole('link', { name: 'العودة للرئيسية' });
    expect(home).toHaveAttribute('href', '/ar');
    expect(home).toHaveClass('max-sm:min-h-11');
  });

  it('links to / in English', async () => {
    serve(null);
    renderPage();

    expect(await screen.findByRole('link', { name: 'Back to home' })).toHaveAttribute('href', '/');
  });
});
