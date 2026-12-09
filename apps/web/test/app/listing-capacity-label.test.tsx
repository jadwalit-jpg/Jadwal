/**
 * The listing wizard's capacity field (Ali, 7 Dec 2026): one label in every
 * form, matching what the server does with `capacity` — the total places per
 * time slot or date across ALL bookings (createBooking, the hourly slot API and
 * the calendar all count it that way). The edit forms used to say "Max Guests
 * per Booking" / "Leave empty for unlimited", which was wrong twice: it is not
 * per booking, and an empty box never meant unlimited (the server requires a
 * capacity for listings without units).
 *
 * Renders the vendor create, vendor edit and admin edit forms with the real
 * English and Arabic strings and walks each to the Pricing step.
 */
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import * as React from 'react';
import enVendor from '../../src/locales/en.vendor.json';
import arVendor from '../../src/locales/ar.vendor.json';

let mockLang: 'en' | 'ar' = 'en';
const LOCALES: Record<string, unknown> = { en: { vendor: enVendor }, ar: { vendor: arVendor } };

function lookup(key: string): string | undefined {
  let node: unknown = LOCALES[mockLang];
  for (const part of key.split('.')) {
    if (!node || typeof node !== 'object') return undefined;
    node = (node as Record<string, unknown>)[part];
  }
  return typeof node === 'string' ? node : undefined;
}

jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, opts?: string | Record<string, unknown>) => {
      const o = typeof opts === 'string' ? { defaultValue: opts } : (opts ?? {});
      const raw = lookup(key) ?? (o.defaultValue as string | undefined) ?? key;
      return raw.replace(/\{\{(\w+)\}\}/g, (_, k) => String(o[k] ?? ''));
    },
    i18n: { language: mockLang },
  }),
  initReactI18next: { type: '3rdParty', init: () => {} },
}));
jest.mock('@/lib/api-error', () => ({ getApiError: (_e: unknown, fallback: string) => fallback }));

const mockParams: Record<string, string> = {};
jest.mock('next/navigation', () => ({
  useParams: () => mockParams,
  useRouter: () => ({ push: jest.fn(), replace: jest.fn(), back: jest.fn() }),
  usePathname: () => '/',
  useSearchParams: () => new URLSearchParams(),
}));
// Time pickers, map and uploader load through next/dynamic; a plain input
// stands in (only the time pickers are reached before the Pricing step).
jest.mock('next/dynamic', () => () => function DynamicStub(props: { value?: string; placeholder?: string; onChange?: (v: string) => void }) {
  return <input placeholder={props.placeholder} value={props.value ?? ''} onChange={(e) => props.onChange?.(e.target.value)} />;
});
jest.mock('@/components/custom-select', () => ({
  __esModule: true,
  default: (props: { options: { value: string; label: string }[]; value: string; onChange: (v: string) => void; placeholder?: string }) => (
    <select aria-label={props.placeholder} value={props.value} onChange={(e) => props.onChange(e.target.value)}>
      <option value="">{props.placeholder}</option>
      {props.options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
    </select>
  ),
}));
jest.mock('@/context/auth-context', () => ({
  useAuth: () => ({ user: { id: 'u1', role: 'VENDOR', vendor: { countryId: 'qa', slug: 'v1' } }, checkAuth: jest.fn() }),
}));
jest.mock('@/components/toast', () => ({ useToast: () => ({ toast: jest.fn() }) }));
jest.mock('@/lib/localize', () => ({ localized: (o: Record<string, string> | null, f: string) => (o ? o[`${f}En`] ?? o[f] ?? '' : '') }));
jest.mock('@/components/activity-blocks-manager', () => ({ __esModule: true, default: () => null }));
jest.mock('@/components/activity-special-prices-manager', () => ({ __esModule: true, default: () => null }));
jest.mock('@/components/terms-accept-modal', () => ({ __esModule: true, default: () => null }));
jest.mock('../../src/app/vendor/_components/vendor-sidebar', () => ({ VendorSidebar: () => null }));
jest.mock('../../src/app/admin/_components/admin-layout', () => ({
  __esModule: true,
  default: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));

const ACTIVITY = {
  id: 'act1', slug: 'katara-dhow', vendorId: 'v1',
  titleEn: 'Katara Fireworks by Dhow', titleAr: 'ألعاب كتارا النارية بالداو',
  descriptionEn: 'An evening dhow trip from Old Doha Port to watch the Katara fireworks from the water.',
  descriptionAr: 'رحلة مسائية بالداو من ميناء الدوحة القديم لمشاهدة ألعاب كتارا النارية من البحر والاستمتاع بالأجواء.',
  categoryId: 'cat1', subCategoryId: null, cityId: 'doha',
  pricePerPerson: 70, capacity: 120, minGuests: 1, pricingModel: 'PER_PERSON',
  bookingType: 'HOURLY', durationValue: 2, checkInTime: '18:30', checkOutTime: '20:30',
  hasUnits: false, unitCount: 0, unitCapacity: 1,
  locationLat: 25.29, locationLng: 51.54, locationAddress: 'Old Doha Port',
  cancellationPolicy: 'FLEXIBLE', activeDays: [], extraServices: [], gallery: [], coverImage: null,
  guestTypes: null, adultLabel: null, adultLabelAr: null, status: 'ACTIVE',
  country: { currencyCode: 'QAR' }, vendor: { businessNameEn: 'V', countryId: 'qa' },
};
const api = {
  get: jest.fn(async (url: string) => {
    if (url === '/catalog/categories') return { data: [{ id: 'cat1', nameEn: 'Boats', nameAr: 'قوارب', slug: 'boats', children: [] }] };
    if (url.startsWith('/catalog/cities')) return { data: [{ id: 'doha', nameEn: 'Doha', nameAr: 'الدوحة' }] };
    if (url.startsWith('/vendor/activities/by-slug/') || url.startsWith('/admin/activities/')) return { data: ACTIVITY };
    return { data: [] };
  }),
  post: jest.fn(), patch: jest.fn(), put: jest.fn(), delete: jest.fn(),
};
jest.mock('@/lib/api', () => ({ __esModule: true, default: api }));

import VendorNewActivityPage from '../../src/app/vendor/[slug]/activities/new/page';
import VendorEditActivityPage from '../../src/app/vendor/[slug]/activities/[activitySlug]/page';
import AdminEditActivityPage from '../../src/app/admin/activities/[id]/page';

function renderPage(Page: React.ComponentType) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={qc}><Page /></QueryClientProvider>);
}

const EXPECTED = {
  en: { label: 'Total capacity (guests)', hint: 'Total places per time slot or date, across all bookings' },
  ar: { label: 'السعة الإجمالية (ضيوف)', hint: 'إجمالي الأماكن لكل فترة زمنية أو تاريخ، لجميع الحجوزات معاً' },
} as const;
const OLD_WORDS = /Max Guests per Booking|Leave empty for unlimited|أقصى ضيوف لكل حجز|اتركه فارغاً لعدم تحديد سقف|per booking/i;

/** The capacity input's field: label, required star and hint, as the vendor sees them. */
function capacityField() {
  const input = screen.getByTestId('activity-field-capacity');
  // FieldGroup: <div><label>…</label>{input}<p hint/></div>
  return input.closest('div') as HTMLElement;
}

function stepButton(name: string | RegExp) {
  return screen.getAllByRole('button').find((b) => (typeof name === 'string' ? b.textContent?.includes(name) : name.test(b.textContent ?? ''))) as HTMLElement;
}

beforeEach(() => {
  for (const k of Object.keys(mockParams)) delete mockParams[k];
  api.get.mockClear();
  window.scrollTo = jest.fn();
});

describe.each(['en', 'ar'] as const)('capacity label (%s)', (lang) => {
  beforeEach(() => { mockLang = lang; });
  const pricing = () => lookup('vendor.activities.wizard.steps.pricing') as string;

  test('vendor edit form', async () => {
    Object.assign(mockParams, { slug: 'v1', activitySlug: 'katara-dhow' });
    renderPage(VendorEditActivityPage);
    await waitFor(() => expect(screen.getAllByDisplayValue('Katara Fireworks by Dhow').length).toBeGreaterThan(0));
    fireEvent.click(stepButton(pricing()));
    const field = await waitFor(() => capacityField());
    expect(within(field).getByText(EXPECTED[lang].label)).toBeInTheDocument();
    expect(within(field).getByText('*')).toBeInTheDocument();
    expect(within(field).getByText(EXPECTED[lang].hint)).toBeInTheDocument();
    expect(screen.getByTestId('activity-field-capacity')).toHaveValue(120);
    expect(document.body.textContent).not.toMatch(OLD_WORDS);
  });

  test('vendor edit form: an empty capacity is refused, not saved as "unlimited"', async () => {
    Object.assign(mockParams, { slug: 'v1', activitySlug: 'katara-dhow' });
    renderPage(VendorEditActivityPage);
    await waitFor(() => expect(screen.getAllByDisplayValue('Katara Fireworks by Dhow').length).toBeGreaterThan(0));
    fireEvent.click(stepButton(pricing()));
    fireEvent.change(await screen.findByTestId('activity-field-capacity'), { target: { value: '' } });
    fireEvent.click(stepButton(lookup('vendor.activities.wizard.steps.location') as string));
    expect(await screen.findByText(lookup('vendor.activities.wizard.errors.capacityRequired') as string)).toBeInTheDocument();
  });

  test('vendor create form', async () => {
    Object.assign(mockParams, { slug: 'v1' });
    renderPage(VendorNewActivityPage);
    const ui = (k: string) => lookup(`vendor.activities.wizard.ui.${k}`) as string;
    // Step 1
    fireEvent.change(screen.getByTestId('activity-field-titleEn'), { target: { value: ACTIVITY.titleEn } });
    fireEvent.change(screen.getByTestId('activity-field-titleAr'), { target: { value: ACTIVITY.titleAr } });
    await waitFor(() => expect(screen.getByRole('option', { name: 'Boats' })).toBeInTheDocument());
    fireEvent.change(screen.getByLabelText(ui('phSelectCategory')), { target: { value: 'cat1' } });
    fireEvent.change(screen.getByPlaceholderText(ui('placeholderDescriptionEn')), { target: { value: ACTIVITY.descriptionEn } });
    fireEvent.change(screen.getByPlaceholderText(ui('placeholderDescriptionAr')), { target: { value: ACTIVITY.descriptionAr } });
    fireEvent.click(screen.getByRole('button', { name: ui('navNext') }));
    // Step 2 (hourly, the default)
    fireEvent.change(await screen.findByPlaceholderText(ui('phDurationExample')), { target: { value: '2' } });
    fireEvent.change(screen.getByPlaceholderText(ui('phSelectStartTime')), { target: { value: '18:30' } });
    fireEvent.change(screen.getByPlaceholderText(ui('phSelectEndTime')), { target: { value: '20:30' } });
    fireEvent.click(screen.getByRole('button', { name: ui('navNext') }));
    // Step 3 — Pricing
    const field = await waitFor(() => capacityField());
    expect(within(field).getByText(EXPECTED[lang].label)).toBeInTheDocument();
    expect(within(field).getByText('*')).toBeInTheDocument();
    expect(within(field).getByText(EXPECTED[lang].hint)).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(OLD_WORDS);
    // An empty capacity does not pass the Pricing step.
    fireEvent.click(screen.getByRole('button', { name: ui('navNext') }));
    expect(await screen.findByText(lookup('vendor.activities.wizard.errors.capacityRequired') as string)).toBeInTheDocument();
  });

  test('admin edit form', async () => {
    Object.assign(mockParams, { id: 'act1' });
    renderPage(AdminEditActivityPage);
    await waitFor(() => expect(screen.getAllByDisplayValue('Katara Fireworks by Dhow').length).toBeGreaterThan(0));
    fireEvent.click(stepButton('Pricing'));
    const field = await waitFor(() => capacityField());
    expect(within(field).getByText(EXPECTED[lang].label)).toBeInTheDocument();
    expect(within(field).getByText('*')).toBeInTheDocument();
    expect(within(field).getByText(EXPECTED[lang].hint)).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(OLD_WORDS);
  });

  test('admin edit form: an empty capacity is refused, not saved as "unlimited"', async () => {
    Object.assign(mockParams, { id: 'act1' });
    renderPage(AdminEditActivityPage);
    await waitFor(() => expect(screen.getAllByDisplayValue('Katara Fireworks by Dhow').length).toBeGreaterThan(0));
    fireEvent.click(stepButton('Pricing'));
    fireEvent.change(await screen.findByTestId('activity-field-capacity'), { target: { value: '' } });
    fireEvent.click(stepButton('Location'));
    // The admin form's own messages are English only.
    expect(await screen.findByText('Total capacity is required')).toBeInTheDocument();
  });
});

test('the locale files no longer carry the per-booking wording', () => {
  const ui = (l: typeof enVendor) => (l as unknown as { activities: { wizard: { ui: Record<string, string> } } }).activities.wizard.ui;
  for (const l of [enVendor, arVendor]) {
    expect(ui(l).fieldMaxGuestsPerBooking).toBeUndefined();
    expect(ui(l).hintMaxGuestsUnlimited).toBeUndefined();
  }
});
