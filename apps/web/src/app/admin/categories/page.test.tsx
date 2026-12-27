/**
 * Admin → Categories → how many rows the page asks for.
 *
 * The API gives 20 categories unless it is asked for more, and this page has
 * no pager. The Hotels category takes one of the rows, so the page asks for
 * 100, the most the API gives.
 */
// '@/lib/api' refuses to load without a base URL.
process.env.NEXT_PUBLIC_API_URL ||= 'https://api.example.test';

import { render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import api from '@/lib/api';
import AdminCategoriesPage from './page';

jest.mock('../_components/admin-layout', () => ({ // The admin frame needs a signed-in admin. Only the table is checked here.
  __esModule: true,
  default: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

const category = (n: number) => ({
  id: `cat-${n}`,
  nameEn: `Category ${n}`,
  nameAr: `فئة ${n}`,
  slug: `category-${n}`,
  parentId: null,
  image: null,
  commissionPct: null,
  _count: { activities: 0, children: 0 },
});

describe('AdminCategoriesPage', () => {
  it('asks for 100 categories and lists more than the first 20', async () => {
    const rows = Array.from({ length: 25 }, (_, i) => category(i + 1));
    const get = jest.spyOn(api, 'get').mockImplementation(async (url: string) => {
      if (url === '/admin/settings/categories?limit=100') return { data: rows };
      throw new Error(`Unexpected request: ${url}`);
    });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <AdminCategoriesPage />
      </QueryClientProvider>,
    );

    expect(await screen.findByText('Category 25')).toBeInTheDocument();
    expect(screen.getByText('Category 1')).toBeInTheDocument();
    expect(get).toHaveBeenCalledTimes(1);
    expect(get).toHaveBeenCalledWith('/admin/settings/categories?limit=100');
  });
});
