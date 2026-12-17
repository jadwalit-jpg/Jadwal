/**
 * Admin → Countries & Cities → Cities tab → the "Areas" button of a city.
 *
 * On a phone the Actions column of the cities table is off screen until the
 * table is swiped sideways. So each row also has an Areas button in its first
 * cell, under the city name, and that one opens the areas window.
 *
 * jsdom applies no CSS, so both buttons are in the page here: the checks read
 * the classes that show one of them per screen size.
 */
// '@/lib/api' refuses to load without a base URL.
process.env.NEXT_PUBLIC_API_URL ||= 'https://api.example.test';

import { fireEvent, render, screen, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import api from '@/lib/api';
import AdminCountriesCitiesPage from './page';

jest.mock('../_components/admin-layout', () => ({ // The admin frame needs a signed-in admin. Only the table is checked here.
  __esModule: true,
  default: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

jest.mock('next/dynamic', () => ({ // The areas window has its own test. This stand-in says which city it was opened for.
  __esModule: true,
  default: () =>
    function AreasWindow({ city }: { city: { id: string; nameEn: string } }) {
      return <div role="dialog" aria-label={`Areas in ${city.nameEn}`} data-city={city.id} />;
    },
}));

const QATAR = { id: 'qa', nameEn: 'Qatar', nameAr: 'قطر', isoCode: 'QA', currencyCode: 'QAR', vatPercentage: '0', status: 'ACTIVE' };
const CITIES = [
  { id: 'city-doha', nameEn: 'Doha', nameAr: 'الدوحة', country: { id: 'qa', nameEn: 'Qatar' }, _count: { activities: 6 } },
  { id: 'city-wakra', nameEn: 'Al Wakrah', nameAr: 'الوكرة', country: { id: 'qa', nameEn: 'Qatar' }, _count: { activities: 0 } },
];

async function openCities() {
  jest.spyOn(api, 'get').mockImplementation(async (url: string) => {
    if (url === '/admin/settings/countries') return { data: [QATAR] };
    if (url === '/admin/settings/cities') return { data: CITIES };
    throw new Error(`Unexpected request: ${url}`);
  });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <AdminCountriesCitiesPage />
    </QueryClientProvider>,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Cities' }));
  await screen.findByText('Al Wakrah');
}

/** The cells of one city's row. */
const cells = (city: string) => Array.from((screen.getByText(city).closest('tr') as HTMLTableRowElement).cells);

describe('Cities table: Areas button', () => {
  it('has an Areas button in the first cell of each row, which a phone shows without swiping', async () => {
    await openCities();
    for (const city of ['Doha', 'Al Wakrah']) {
      const [first] = cells(city);
      const button = within(first).getByRole('button', { name: `Areas of ${city}` });
      expect(button).toHaveTextContent('Areas');
      // Shown below large screens, with a 44 px target for a finger.
      expect(button).toHaveClass('flex', 'lg:hidden', 'min-h-11', 'min-w-11');
    }
  });

  it('keeps the Areas button of the Actions column for large screens only', async () => {
    await openCities();
    const actions = cells('Doha').at(-1) as HTMLElement;
    expect(within(actions).getByRole('button', { name: 'Areas of Doha' })).toHaveClass('hidden', 'lg:inline-flex');
    // Edit and Delete stay where they were.
    expect(within(actions).getByTitle('Edit')).toBeInTheDocument();
    expect(within(actions).getByTitle('Delete')).toBeInTheDocument();
  });

  it.each([
    ['under the city name', 0],
    ['in the Actions column', -1],
  ])('opens the areas of the city from the button %s', async (_where, cell) => {
    await openCities();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    fireEvent.click(within(cells('Al Wakrah').at(cell) as HTMLElement).getByRole('button', { name: 'Areas of Al Wakrah' }));

    expect(screen.getByRole('dialog', { name: 'Areas in Al Wakrah' })).toHaveAttribute('data-city', 'city-wakra');
  });
});
