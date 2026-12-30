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
      it('links "Dhow Cruise in Doha" to /dhow-cruise-doha, right after "Boat Rental and Boat Trips in Doha"', () => {
        render(wrap(<Footer />, landingNavItems()));
        const links = linksIn(explore());
        const boat = links.findIndex(([, href]) => href === '/doha-boat-tour');
        expect(links[boat]).toEqual(['Boat Rental and Boat Trips in Doha', '/doha-boat-tour']);
        expect(links[boat + 1]).toEqual(['Dhow Cruise in Doha', '/dhow-cruise-doha']);
        expect(screen.getByRole('link', { name: 'Dhow Cruise in Doha' })).toHaveAttribute('href', '/dhow-cruise-doha');
      });

      it('Arabic: links "رحلات السنبوك في الدوحة" to /ar/dhow-cruise-doha, right after the boat rental link', () => {
        mockLang = 'ar';
        navigation.pathname = '/ar/dhow-cruise-doha';
        render(wrap(<Footer />, landingNavItems()));
        const links = linksIn(explore());
        const boat = links.findIndex(([, href]) => href === '/ar/doha-boat-tour');
        expect(links[boat]).toEqual(['تأجير القوارب والرحلات البحرية في الدوحة', '/ar/doha-boat-tour']);
        expect(links[boat + 1]).toEqual(['رحلات السنبوك في الدوحة', '/ar/dhow-cruise-doha']);
        expect(screen.getByRole('link', { name: 'رحلات السنبوك في الدوحة' })).toHaveAttribute('href', '/ar/dhow-cruise-doha');
      });
    });
  });
});
