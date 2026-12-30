/**
 * The country picker inside the phone menu: its button and every country row
 * are 44px to tap on a phone. The desktop pill and its list are not touched.
 */
import { render, screen, fireEvent } from '@testing-library/react';

let language = 'en';
jest.mock('react-i18next', () => ({ // language-aware stub of the translation hook
  useTranslation: () => ({
    t: (key: string, opts?: { defaultValue?: string }) => (opts && opts.defaultValue) || key,
    i18n: { get language() { return language; } },
  }),
}));

const COUNTRIES = [
  { id: 'c1', nameEn: 'Qatar', nameAr: 'قطر', isoCode: 'QA', currencyCode: 'QAR' },
  { id: 'c2', nameEn: 'Saudi Arabia', nameAr: 'السعودية', isoCode: 'SA', currencyCode: 'SAR' },
];
const setCountry = jest.fn();
jest.mock('@/context/geo-context', () => ({ // the visitor's country comes from the test
  useGeo: () => ({ country: COUNTRIES[0], setCountry, source: 'manual' }),
}));
jest.mock('@/lib/api', () => ({ __esModule: true, default: { get: jest.fn() } })); // no network in a unit test
jest.mock('@tanstack/react-query', () => ({ // the list of countries comes from the test
  useQuery: () => ({ data: COUNTRIES }),
}));

import { CountryPicker } from '@/components/country-picker';

beforeEach(() => { language = 'en'; });

describe('<CountryPicker variant="mobile" />', () => {
  it('the button and the rows are 44px on a phone, with their padding kept', () => {
    render(<CountryPicker variant="mobile" />);
    const trigger = screen.getByRole('button', { name: 'Qatar' });
    expect(trigger).toHaveClass('max-sm:min-h-11', 'py-3');
    fireEvent.click(trigger);
    const row = screen.getByRole('button', { name: 'Saudi Arabia' });
    expect(row).toHaveClass('max-sm:min-h-11', 'py-2.5');
  });

  it('Arabic: the names are Arabic, and choosing a row still sets the country', () => {
    language = 'ar';
    const onSelect = jest.fn();
    render(<CountryPicker variant="mobile" onSelect={onSelect} />);
    fireEvent.click(screen.getByRole('button', { name: 'قطر' }));
    fireEvent.click(screen.getByRole('button', { name: 'السعودية' }));
    expect(setCountry).toHaveBeenCalledWith(COUNTRIES[1]);
    expect(onSelect).toHaveBeenCalledTimes(1);
  });

  it('the desktop list keeps its row size', () => {
    render(<CountryPicker variant="desktop" />);
    fireEvent.click(screen.getByRole('button', { expanded: false }));
    const row = screen.getByRole('menuitem', { name: 'Saudi Arabia' });
    expect(row.className).not.toMatch(/min-h-11/);
  });
});
