/**
 * Landing pages (/[landingSlug]): the optional details block (paragraph,
 * comparison table, labelled lines, links) renders under the cards and above
 * the FAQ, in English and Arabic. A page without `details` renders as before.
 */
jest.mock('server-only', () => ({}), { virtual: true });
const fetchActivitiesForLanding = jest.fn();
jest.mock('@/lib/seo-fetch', () => ({
  fetchActivitiesForLanding: (...args: unknown[]) => fetchActivitiesForLanding(...args),
}));
let mockLang: 'en' | 'ar' = 'en';
jest.mock('@/lib/lang-cookie.server', () => ({ readLangServer: async () => mockLang }));
jest.mock('@/components/navbar', () => ({ __esModule: true, default: () => null }));
jest.mock('@/components/footer', () => ({ __esModule: true, default: () => null }));
jest.mock('@/components/ui', () => ({
  ActivityCard: ({ activity }: { activity: { titleEn: string } }) => <div data-testid="card">{activity.titleEn}</div>,
}));

import { render, screen, within } from '@testing-library/react';
import LandingPage from '../../src/app/[landingSlug]/page';
import { LandingDetailsBlock } from '../../src/app/[landingSlug]/_components/landing-details';
import { getLanding, type LandingLang } from '@/lib/seo-landings';

const PAGES = ['desert-safari-qatar', 'doha-boat-tour', 'water-activities-qatar'];
const listing = (n: number) => ({
  id: `id-${n}`, slug: `listing-${n}`, titleEn: `Listing ${n}`, titleAr: `قائمة ${n}`,
  pricePerPerson: '150', coverImage: null, bookingType: 'DAILY' as const,
});

async function renderPage(landingSlug: string, lang: LandingLang) {
  mockLang = lang;
  const { container } = render(await LandingPage({ params: Promise.resolve({ landingSlug }) }));
  return container;
}

/** True when `a` comes before `b` in the document. */
const before = (a: Element, b: Element) => Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);

beforeEach(() => {
  mockLang = 'en';
  fetchActivitiesForLanding.mockReset().mockResolvedValue({ data: [1, 2].map(listing), total: 2 });
});

describe('the details block on a landing page', () => {
  it.each(PAGES.flatMap((slug) => (['en', 'ar'] as const).map((lang) => [slug, lang] as const)))(
    '%s (%s): sits under the cards and above the FAQ, with every part of the registry entry',
    async (slug, lang) => {
      const container = await renderPage(slug, lang);
      const details = getLanding(slug)!.details![lang]!;
      const block = screen.getByTestId('landing-details');
      const cards = screen.getAllByTestId('card');
      const faqHeading = screen.getByRole('heading', { name: lang === 'ar' ? 'الأسئلة الشائعة' : 'Frequently asked questions' });

      expect(before(cards[cards.length - 1], block)).toBe(true);
      expect(before(block, faqHeading)).toBe(true);

      if (details.about) {
        expect(within(block).getByRole('heading', { name: details.about.heading })).toBeInTheDocument();
        expect(within(block).getByText(details.about.text)).toBeInTheDocument();
      }

      const table = within(block).getByRole('table');
      expect(within(block).getByRole('heading', { name: details.table!.heading })).toBeInTheDocument();
      expect(within(table).getAllByRole('columnheader').map((th) => th.textContent)).toEqual(details.table!.head);
      const rows = within(table).getAllByRole('row').slice(1);
      expect(rows).toHaveLength(details.table!.rows.length);
      rows.forEach((tr, r) => {
        expect(within(tr).getByRole('rowheader')).toHaveTextContent(details.table!.rows[r][0]);
        const cells = within(tr).getAllByRole('cell');
        expect(cells.map((td) => td.textContent)).toEqual(details.table!.rows[r].slice(1));
        // On a phone the column name is shown next to each value (CSS reads data-label).
        expect(cells.map((td) => td.getAttribute('data-label'))).toEqual(details.table!.head.slice(1));
      });
      expect(within(block).getByText(details.table!.note!)).toBeInTheDocument();

      for (const line of details.lines!) {
        expect(within(block).getByText(line.label)).toBeInTheDocument();
        expect(within(block).getByText(line.text)).toBeInTheDocument();
      }

      expect(within(block).getByRole('heading', { name: details.links!.heading })).toBeInTheDocument();
      for (const item of details.links!.groups.flatMap((g) => g.items)) {
        // Arabic pages link to the Arabic address of the page or guide.
        expect(within(block).getByRole('link', { name: item.label })).toHaveAttribute(
          'href',
          lang === 'ar' ? `/ar${item.href}` : item.href,
        );
      }
      // The block adds no structured data of its own; the page has one FAQPage
      // block, with exactly the questions shown on it.
      const faqJson = [...container.querySelectorAll('script[type="application/ld+json"]')]
        .map((s) => JSON.parse(s.textContent ?? '{}'))
        .filter((d) => d['@type'] === 'FAQPage');
      expect(faqJson).toHaveLength(1);
      const shown = [...container.querySelectorAll('details > summary')].map((s) => s.textContent?.replace(/\+$/, ''));
      expect(faqJson[0].mainEntity.map((q: { name: string }) => q.name)).toEqual(shown);
      expect(faqJson[0].mainEntity.map((q: { acceptedAnswer: { text: string } }) => q.acceptedAnswer.text)).toEqual(
        [...container.querySelectorAll('details > p')].map((p) => p.textContent),
      );
      expect(shown).toHaveLength(getLanding(slug)!.faq![lang]!.length);
    },
  );

  it('still shows when the page has no listings to show', async () => {
    fetchActivitiesForLanding.mockResolvedValue({ data: [], total: 0 });
    await renderPage('doha-boat-tour', 'en');
    expect(screen.getByText(/No listings available right now/)).toBeInTheDocument();
    expect(screen.getByTestId('landing-details')).toBeInTheDocument();
  });

  it.each(['yacht-rental-qatar', 'caravan-rental-qatar', 'resorts-chalets-qatar', 'dhow-cruise-doha', 'jet-ski-qatar'])(
    '%s has no details, so the page renders none',
    async (slug) => {
      for (const lang of ['en', 'ar'] as const) {
        const { unmount } = render(await (mockLang = lang, LandingPage({ params: Promise.resolve({ landingSlug: slug }) })));
        expect(screen.queryByTestId('landing-details')).toBeNull();
        expect(screen.queryByRole('table')).toBeNull();
        unmount();
      }
    },
  );
});

describe('LandingDetailsBlock', () => {
  it('renders nothing for an empty entry', () => {
    const { container } = render(<LandingDetailsBlock details={{}} lang="en" />);
    expect(container).toBeEmptyDOMElement();
  });

  it('renders nothing for a table without rows and a links block without links', () => {
    const { container } = render(
      <LandingDetailsBlock
        lang="en"
        details={{
          table: { heading: 'Compare', head: ['Trip', 'Price'], rows: [] },
          links: { heading: 'More', groups: [{ label: 'Guides', items: [] }] },
        }}
      />,
    );
    expect(container).toBeEmptyDOMElement();
  });

  it('names the table after its heading, and a labelled link list after its label', () => {
    render(
      <LandingDetailsBlock
        lang="en"
        details={{
          table: { heading: 'Compare the trips', head: ['Trip', 'Price'], rows: [['Camp', 'QAR 150']] },
          links: { heading: 'More', groups: [{ label: 'Guides', items: [{ label: 'A guide', href: '/blog/things-to-do-in-qatar' }] }] },
        }}
      />,
    );
    expect(screen.getByRole('table', { name: 'Compare the trips' })).toBeInTheDocument();
    expect(screen.getByRole('list', { name: 'Guides' })).toBeInTheDocument();
  });

  it('renders only the parts that are given', () => {
    render(<LandingDetailsBlock details={{ lines: [{ label: 'What to bring', text: 'A hat.' }] }} lang="en" />);
    const block = screen.getByTestId('landing-details');
    expect(within(block).getByText('What to bring')).toBeInTheDocument();
    expect(within(block).queryByRole('table')).toBeNull();
    expect(within(block).queryByRole('heading')).toBeNull();
    expect(within(block).queryByRole('link')).toBeNull();
  });

  it('a link group can carry a label and an intro, and an Arabic link gets the /ar address', () => {
    render(
      <LandingDetailsBlock
        lang="ar"
        details={{
          links: {
            heading: 'المزيد',
            intro: 'صفحات أخرى:',
            groups: [{ label: 'الأدلة', items: [{ label: 'دليل', href: '/blog/things-to-do-in-qatar' }] }],
          },
        }}
      />,
    );
    expect(screen.getByText('الأدلة')).toBeInTheDocument();
    expect(screen.getByText('صفحات أخرى:')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'دليل' })).toHaveAttribute('href', '/ar/blog/things-to-do-in-qatar');
  });
});
