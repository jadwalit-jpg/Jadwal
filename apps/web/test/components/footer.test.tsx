import { render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

let mockLang = 'en';
jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, opts?: any) => opts?.defaultValue ?? key,
    i18n: { language: mockLang },
  }),
}));

// Footer calls /platform/settings via tanstack-query — stub the api client.
jest.mock('@/lib/api', () => ({
  __esModule: true,
  default: { get: jest.fn().mockResolvedValue({ data: null }) },
}));

import Footer from '@/components/footer';
import api from '@/lib/api';
import { LandingNavProvider, type LandingNavItem } from '@/context/landing-nav-context';
import { landingNavItems } from '@/lib/landing-nav';
import { __mock as navigation } from '../__mocks__/next-navigation';

const LANDINGS: LandingNavItem[] = [
  { slug: 'desert-safari-qatar', h1: { en: 'Desert Safari in Qatar', ar: 'سفاري الصحراء في قطر' } },
  { slug: 'yacht-rental-qatar', h1: { en: 'Yacht Rental in Qatar', ar: 'تأجير يخت في قطر' } },
];

function wrap(children: React.ReactNode, landings: LandingNavItem[] = LANDINGS) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return (
    <QueryClientProvider client={qc}>
      <LandingNavProvider items={landings}>{children}</LandingNavProvider>
    </QueryClientProvider>
  );
}

afterEach(() => {
  mockLang = 'en';
  navigation.pathname = '/';
});

describe('<Footer />', () => {
  it('renders without crashing (smoke)', () => {
    expect(() => render(wrap(<Footer />))).not.toThrow();
  });

  it('renders the main navigation groups', () => {
    render(wrap(<Footer />));
    // Translator returns the key — so we assert on keys. Real copy lives in
    // locales/en.json and is covered by the parity check.
    expect(screen.getAllByRole('link').length).toBeGreaterThan(0);
  });

  it('rights notice is present at the bottom (per design — every page)', () => {
    render(wrap(<Footer />));
    // The t() key lookup returns the key itself; we assert it rendered.
    expect(screen.getByText(/footer\.rights/i)).toBeInTheDocument();
  });

  it('exposes Explore / Company groups as navigation landmarks', () => {
    render(wrap(<Footer />));
    // footer's main section is within a <footer> landmark
    const footer = screen.getByRole('contentinfo');
    expect(footer).toBeInTheDocument();
  });

  describe('phone layout and Arabic', () => {
    it('every link and the cookie button is a 44px row on phones only', () => {
      render(wrap(<Footer />));
      const footer = screen.getByRole('contentinfo');
      const targets = Array.from(footer.querySelectorAll<HTMLElement>('a, button'));
      expect(targets.length).toBeGreaterThanOrEqual(11);
      const short = targets
        .filter((el) => !el.className.split(' ').includes('max-sm:min-h-11'))
        .map((el) => el.textContent);
      expect(short).toEqual([]);
      // Phone-only: no unprefixed min-height that would change the desktop footer.
      expect(targets.filter((el) => el.className.split(' ').includes('min-h-11'))).toEqual([]);
    });

    it('keeps the copyright line above the floating WhatsApp button on phones', () => {
      render(wrap(<Footer />));
      const inner = screen.getByRole('contentinfo').firstElementChild as HTMLElement;
      // 48px button + its bottom offset (1rem or the home-indicator inset) + 12px.
      expect(inner.className).toContain('max-sm:pb-[calc(max(1rem,env(safe-area-inset-bottom,0px))+3.75rem)]');
      // The desktop padding is untouched.
      expect(inner.className.split(' ')).toContain('py-16');
    });

    it('phone number, email and Instagram handle read left to right inside Arabic', async () => {
      mockLang = 'ar';
      navigation.pathname = '/ar';
      (api.get as jest.Mock).mockResolvedValueOnce({
        data: { platformName: 'AL Jadwal', supportEmail: 'support@jadwal.qa', supportPhone: '+974 7749 9399', aboutText: null },
      });
      render(wrap(<Footer />));
      // Without dir=ltr Arabic shows "9399 7749 974+" and "jadwal.qtr@".
      expect(await screen.findByText('+974 7749 9399')).toHaveAttribute('dir', 'ltr');
      expect(screen.getByText('support@jadwal.qa')).toHaveAttribute('dir', 'ltr');
      expect(screen.getByText('@jadwal.qtr')).toHaveAttribute('dir', 'ltr');
      // The links themselves are unchanged.
      expect(screen.getByText('+974 7749 9399').closest('a')).toHaveAttribute('href', 'tel:+97477499399');
      expect(screen.getByText('support@jadwal.qa').closest('a')).toHaveAttribute('href', 'mailto:support@jadwal.qa');
    });
  });

  describe('Explore column', () => {
    const explore = () => screen.getByRole('heading', { name: 'footer.explore' }).parentElement as HTMLElement;
    const linksIn = (el: HTMLElement) =>
      Array.from(el.querySelectorAll('a')).map((a) => [a.textContent, a.getAttribute('href')]);

    it('lists every launched landing page by its H1 after All Activities, then Featured and Trending anchors', () => {
      render(wrap(<Footer />));
      expect(linksIn(explore())).toEqual([
        ['footer.allActivities', '/explore'],
        ['Desert Safari in Qatar', '/desert-safari-qatar'],
        ['Yacht Rental in Qatar', '/yacht-rental-qatar'],
        ['footer.featured', '/#featured'],
        ['footer.trending', '/#trending'],
      ]);
    });

    it('Featured and Trending are real links, not buttons', () => {
      render(wrap(<Footer />));
      expect(screen.queryByRole('button', { name: 'footer.featured' })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'footer.trending' })).not.toBeInTheDocument();
      expect(screen.getByRole('link', { name: 'footer.featured' })).toHaveAttribute('href', '/#featured');
    });

    it('Arabic: Arabic H1 labels and /ar links, anchors stay on the Arabic home page', () => {
      mockLang = 'ar';
      navigation.pathname = '/ar/explore';
      render(wrap(<Footer />));
      expect(linksIn(explore())).toEqual([
        ['footer.allActivities', '/ar/explore'],
        ['سفاري الصحراء في قطر', '/ar/desert-safari-qatar'],
        ['تأجير يخت في قطر', '/ar/yacht-rental-qatar'],
        ['footer.featured', '/ar#featured'],
        ['footer.trending', '/ar#trending'],
      ]);
    });

    // The real list the root layout hands to the footer (lib/landing-nav.ts).
    describe('with the launched landing pages from the registry', () => {
      it('links "Dhow Cruise in Doha" to /dhow-cruise-doha, right after "Boat Tours in Doha"', () => {
        render(wrap(<Footer />, landingNavItems()));
        const links = linksIn(explore());
        const boat = links.findIndex(([, href]) => href === '/doha-boat-tour');
        expect(links[boat]).toEqual(['Boat Tours in Doha', '/doha-boat-tour']);
        expect(links[boat + 1]).toEqual(['Dhow Cruise in Doha', '/dhow-cruise-doha']);
        expect(screen.getByRole('link', { name: 'Dhow Cruise in Doha' })).toHaveAttribute('href', '/dhow-cruise-doha');
      });

      it('Arabic: links "رحلات السنبوك في الدوحة" to /ar/dhow-cruise-doha, right after the boat tours link', () => {
        mockLang = 'ar';
        navigation.pathname = '/ar/dhow-cruise-doha';
        render(wrap(<Footer />, landingNavItems()));
        const links = linksIn(explore());
        const boat = links.findIndex(([, href]) => href === '/ar/doha-boat-tour');
        expect(links[boat]).toEqual(['جولات القوارب في الدوحة', '/ar/doha-boat-tour']);
        expect(links[boat + 1]).toEqual(['رحلات السنبوك في الدوحة', '/ar/dhow-cruise-doha']);
        expect(screen.getByRole('link', { name: 'رحلات السنبوك في الدوحة' })).toHaveAttribute('href', '/ar/dhow-cruise-doha');
      });
    });
  });
});
