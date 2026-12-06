/**
 * "More like this" on the activity page: up to four OTHER listings from the
 * listing's landing page, plus "See all" to that page, in both languages.
 */
jest.mock('server-only', () => ({}), { virtual: true });
const fetchActivitiesForLanding = jest.fn();
jest.mock('@/lib/seo-fetch', () => ({
  fetchActivitiesForLanding: (...args: unknown[]) => fetchActivitiesForLanding(...args),
}));
jest.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (k: string, o?: { defaultValue?: string }) => o?.defaultValue ?? k, i18n: { language: 'en' } }),
}));
// @/lib/localize boots the real i18next instance (as in activity-card.test.tsx).
jest.mock('@/lib/localize', () => ({
  localized: (obj: Record<string, unknown> | null, field: string) => (obj ? String(obj[`${field}En`] ?? '') : ''),
  isRtl: () => false,
}));

import { render, screen, within } from '@testing-library/react';
import MoreLikeThis, { MORE_LIKE_THIS_LIMIT } from '../../src/app/activity/[slug]/_components/more-like-this';
import { getLanding } from '@/lib/seo-landings';

const desert = getLanding('desert-safari-qatar')!;
const row = (n: number) => ({
  id: `id-${n}`, slug: `listing-${n}`, titleEn: `Listing ${n}`, titleAr: `قائمة ${n}`,
  pricePerPerson: '150', coverImage: null, bookingType: 'DAILY' as const,
});

async function renderBlock(lang: 'en' | 'ar', currentId = 'id-2') {
  const el = await MoreLikeThis({ landing: desert, currentId, lang });
  return el ? render(el) : null;
}

beforeEach(() => fetchActivitiesForLanding.mockReset());

it('queries the landing page\'s own filter and shows four other listings, never the current one', async () => {
  fetchActivitiesForLanding.mockResolvedValue({ data: [1, 2, 3, 4, 5].map(row), total: 5 });
  await renderBlock('en', 'id-2');

  expect(fetchActivitiesForLanding).toHaveBeenCalledWith(desert.filter, MORE_LIKE_THIS_LIMIT + 1);
  const block = screen.getByTestId('more-like-this');
  expect(within(block).getByRole('heading', { name: 'More like this' })).toBeInTheDocument();
  const titles = within(block).getAllByText(/^Listing \d$/).map((n) => n.textContent);
  expect(titles).toEqual(['Listing 1', 'Listing 3', 'Listing 4', 'Listing 5']);
  const seeAll = within(block).getByRole('link', { name: /^See all/ });
  expect(seeAll).toHaveAttribute('href', '/desert-safari-qatar');
  expect(seeAll).toHaveAccessibleName('See all – Desert Safari in Qatar');
});

it('Arabic: Arabic heading and "See all", link to the /ar landing page', async () => {
  fetchActivitiesForLanding.mockResolvedValue({ data: [1, 3].map(row), total: 2 });
  await renderBlock('ar');
  const block = screen.getByTestId('more-like-this');
  expect(within(block).getByRole('heading', { name: 'تجارب مشابهة' })).toBeInTheDocument();
  const seeAll = within(block).getByRole('link', { name: /^عرض الكل/ });
  expect(seeAll).toHaveAttribute('href', '/ar/desert-safari-qatar');
});

it('renders nothing when the landing page has no other listings', async () => {
  fetchActivitiesForLanding.mockResolvedValue({ data: [row(2)], total: 1 });
  expect(await MoreLikeThis({ landing: desert, currentId: 'id-2', lang: 'en' })).toBeNull();
  fetchActivitiesForLanding.mockResolvedValue({ data: [], total: 0 });
  expect(await MoreLikeThis({ landing: desert, currentId: 'id-2', lang: 'en' })).toBeNull();
});
