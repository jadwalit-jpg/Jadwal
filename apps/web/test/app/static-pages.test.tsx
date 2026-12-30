/**
 * /about, /contact, /terms and /privacy on a phone and in Arabic.
 *
 * In Arabic the phone numbers read back to front ("9399 7749 974+"), the
 * Instagram handle as "jadwal.qtr@", and the "last updated" line carried a raw
 * 2026-05-22. On a narrow phone the contact cards cut the email address off
 * with "…".
 *
 * Uses the app's real English and Arabic strings.
 */
import { act, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import i18n from '@/lib/i18n';

jest.mock('@/components/navbar', () => ({ __esModule: true, default: () => null })); // page body only
jest.mock('@/components/footer', () => ({ __esModule: true, default: () => null })); // page body only
const api = { get: jest.fn() };
jest.mock('@/lib/api', () => ({ __esModule: true, default: api })); // no network

import AboutPage from '../../src/app/about/page';
import ContactPage from '../../src/app/contact/page';
import TermsPage from '../../src/app/terms/page';
import PrivacyPage from '../../src/app/privacy/page';

const PLATFORM = {
  platformName: 'AL Jadwal',
  supportEmail: 'customer.support.team@jadwal-experiences.qa',
  supportPhone: '+974 7749 9399',
  aboutText: null,
};

function renderPage(page: React.ReactElement) {
  api.get.mockResolvedValue({ data: PLATFORM });
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={qc}>{page}</QueryClientProvider>);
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

describe('/contact', () => {
  it('email, phone, WhatsApp and Instagram values wrap on phones and read left to right', async () => {
    await useArabic();
    renderPage(<ContactPage />);
    const email = await screen.findByText(PLATFORM.supportEmail);
    const values = [email, ...screen.getAllByText('+974 7749 9399'), screen.getByText('@jadwal.qtr')];
    expect(values).toHaveLength(4);
    for (const value of values) {
      expect(value).toHaveAttribute('dir', 'ltr');
      // Wraps below sm; one cut line from sm up, as before.
      expect(value).toHaveClass('user-text', 'sm:truncate', 'rtl:text-right');
      expect(value).not.toHaveClass('truncate');
    }
    // The links are unchanged.
    expect(email.closest('a')).toHaveAttribute('href', `mailto:${PLATFORM.supportEmail}`);
    expect(values[1].closest('a')).toHaveAttribute('href', 'tel:+97477499399');
    // The Arabic address is plain Arabic text: no direction override.
    expect(screen.getByText(/الدوحة، قطر/)).not.toHaveAttribute('dir');
  });
});

describe('/about', () => {
  it('a long support address wraps inside the card; the phone number reads left to right', async () => {
    await useArabic();
    renderPage(<AboutPage />);
    const email = await screen.findByText(PLATFORM.supportEmail);
    expect(email).toHaveClass('user-text');
    expect(email).toHaveAttribute('dir', 'ltr');
    const link = email.closest('a') as HTMLElement;
    expect(link).toHaveClass('min-w-0', 'max-w-full', 'max-sm:min-h-11');
    expect(link).toHaveAttribute('href', `mailto:${PLATFORM.supportEmail}`);
    const phone = screen.getByText('+974 7749 9399');
    expect(phone).toHaveAttribute('dir', 'ltr');
    expect(phone.closest('a')).toHaveAttribute('href', 'tel:+97477499399');
  });
});

describe('"last updated" line', () => {
  it('English keeps the date as it was', () => {
    const terms = renderPage(<TermsPage />);
    expect(screen.getByText(/^Last updated:/)).toHaveTextContent('Last updated: 2026-05-22');
    terms.unmount();
    renderPage(<PrivacyPage />);
    expect(screen.getByText(/^Last updated:/)).toHaveTextContent('Last updated: 2026-06-28');
  });

  it('Arabic writes the month out, with Western digits', async () => {
    await useArabic();
    const terms = renderPage(<TermsPage />);
    expect(screen.getByText(/^آخر تحديث:/)).toHaveTextContent('آخر تحديث: 22 مايو 2026');
    terms.unmount();
    renderPage(<PrivacyPage />);
    expect(screen.getByText(/^آخر تحديث:/)).toHaveTextContent('آخر تحديث: 28 يونيو 2026');
  });
});
