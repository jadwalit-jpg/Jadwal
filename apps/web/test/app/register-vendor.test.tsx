/**
 * /register/vendor (vendor sign-up, open to everyone) on a phone and in Arabic.
 *
 * Found on the live page: the headings, placeholders and buttons were raw key
 * names ("vendor.portalTitle") because the vendor strings are a separate bundle
 * that only the vendor and admin layouts loaded; the form errors were fixed
 * English; the sign-up fields were forced into two columns at 320 px; and the
 * bot-trap field, parked at left:-9999px, made the Arabic page 10,000 px wide.
 *
 * Uses the app's real English and Arabic strings (main and vendor bundles), so
 * a test fails when a key is missing from a locale file.
 */
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import i18n from '@/lib/i18n';

const login = jest.fn();
const checkAuth = jest.fn();
jest.mock('@/context/auth-context', () => ({ useAuth: () => ({ user: null, loading: false, login, checkAuth }) })); // signed out
const toast = jest.fn();
jest.mock('@/components/toast', () => ({ useToast: () => ({ toast }) })); // no toast host
const api = { get: jest.fn(), post: jest.fn() };
jest.mock('@/lib/api', () => ({ __esModule: true, default: api })); // no network
const COUNTRIES = [{ id: 'qa', nameEn: 'Qatar', nameAr: 'قطر', isoCode: 'QA' }];
jest.mock('@tanstack/react-query', () => ({ useQuery: () => ({ data: COUNTRIES }) })); // one country
jest.mock('@/lib/password-strength', () => ({ // zxcvbn has its own test; every password passes here
  evaluatePassword: () => Promise.resolve({ ok: true, score: 4, warning: '', suggestions: [] }),
}));
jest.mock('@/components/password-strength-meter', () => ({ __esModule: true, default: () => null })); // tested apart
jest.mock('@/components/custom-select', () => ({ // a plain <select> with the same props
  __esModule: true,
  default: ({
    options,
    value,
    onChange,
    placeholder,
  }: {
    options: Array<{ value: string; label: string }>;
    value: string;
    onChange: (v: string) => void;
    placeholder: string;
  }) => (
    <select aria-label={placeholder} value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="">{placeholder}</option>
      {options.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </select>
  ),
}));

import VendorAuthPage from '../../src/app/register/vendor/page';
import VendorSignupLayout from '../../src/app/register/vendor/layout';

/** The page inside its layout, as the router renders it. */
function renderPage() {
  return render(
    <VendorSignupLayout>
      <VendorAuthPage />
    </VendorSignupLayout>,
  );
}

async function useArabic() {
  await act(async () => {
    await i18n.changeLanguage('ar');
  });
}

/** Opens the sign-up tab and returns its form. */
async function openSignUp(tabName: string) {
  fireEvent.click(await screen.findByRole('button', { name: tabName }));
  return document.querySelector('form') as HTMLFormElement;
}

const field = (form: HTMLFormElement, name: string) =>
  form.querySelector(`input[name="${name}"]`) as HTMLInputElement;
const type = (el: HTMLElement, value: string) => fireEvent.change(el, { target: { value } });
const errors = () => Array.from(document.querySelectorAll('p.text-red-500')).map((p) => p.textContent);

afterEach(async () => {
  await act(async () => {
    await i18n.changeLanguage('en');
  });
});

describe('vendor strings', () => {
  // First in the file on purpose: once a language's bundle is merged it stays.
  it('the layout loads them: a first visit shows text, not key names', async () => {
    // The page alone is what the route used to render: raw keys.
    const alone = render(<VendorAuthPage />);
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('vendor.portalTitle');
    alone.unmount();

    renderPage();
    expect(await screen.findByRole('heading', { level: 1, name: 'Vendor Portal' })).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/vendor\.[a-z]/i);
  });

  it('Arabic: the heading, tabs and sign-up form are Arabic, with no key names', async () => {
    await useArabic();
    renderPage();
    expect(await screen.findByRole('heading', { level: 1, name: 'بوابة البائعين' })).toBeInTheDocument();
    const form = await openSignUp('التسجيل');
    expect(field(form, 'businessId')).toHaveAttribute('placeholder', 'رقم السجل التجاري');
    expect(field(form, 'slug')).toHaveAttribute('title', 'يُنشأ تلقائياً من اسم الشركة');
    expect(screen.getByRole('button', { name: 'إرسال طلب التسجيل' })).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/vendor(Signup)?\.[a-z]/i);
  });
});

describe('phone layout', () => {
  it('sign-up fields are one column below sm and two from sm up', async () => {
    renderPage();
    const form = await openSignUp('Register');
    for (const name of ['fullName', 'businessNameEn']) {
      const grid = field(form, name).closest('.grid') as HTMLElement;
      expect(grid).toHaveClass('grid-cols-1', 'sm:grid-cols-2');
      expect(grid).not.toHaveClass('grid-cols-2');
    }
    // The full-width rows only span two columns where there are two.
    const confirm = field(form, 'confirmPassword').parentElement as HTMLElement;
    expect(confirm).toHaveClass('sm:col-span-2');
    expect(confirm).not.toHaveClass('col-span-2');
  });

  it('the bot-trap field is hidden in place, not parked off-screen, and still works', async () => {
    renderPage();
    const form = await openSignUp('Register');
    const trap = document.getElementById('register-vendor-website') as HTMLInputElement;
    expect(trap).toHaveAttribute('name', 'website');
    expect(trap).toHaveAttribute('tabindex', '-1');
    expect(trap).toHaveAttribute('autocomplete', 'off');
    const box = trap.parentElement as HTMLElement;
    expect(box).toHaveAttribute('aria-hidden', 'true');
    // No offset: left:-9999px is what made the Arabic page scroll sideways.
    expect(box.style.left).toBe('');
    expect(box.style.right).toBe('');
    expect(box.getAttribute('style')).not.toMatch(/9999/);
    expect(box.style.position).toBe('absolute');
    expect(box.style.width).toBe('1px');
    expect(box.style.height).toBe('1px');
    expect(box.style.overflow).toBe('hidden');
    // Still inside the form, so a bot that fills every input fills it.
    expect(form.contains(trap)).toBe(true);
  });

  it('the tab buttons and the consent row are 44px tall on phones', async () => {
    renderPage();
    const form = await openSignUp('Register');
    expect(screen.getByRole('button', { name: 'Sign In' })).toHaveClass('max-sm:min-h-11');
    expect(screen.getByRole('button', { name: 'Register' })).toHaveClass('max-sm:min-h-11');
    const consent = form.querySelector('input[type="checkbox"]') as HTMLInputElement;
    expect(consent.closest('label')).toHaveClass('max-sm:min-h-11');
  });

  // With a negative margin on each link, Privacy on the second line lay over
  // part of the Terms text on the first (widest in Arabic at 320px).
  it('Terms and Privacy are 44px tap rows that cannot lie over each other', async () => {
    renderPage();
    await screen.findByRole('heading', { level: 1, name: 'Vendor Portal' });
    const check = () => {
      const terms = screen.getByRole('link', { name: 'Terms of Service' });
      const privacy = screen.getByRole('link', { name: 'Privacy Policy' });
      for (const link of [terms, privacy]) {
        expect(link).toHaveClass('max-sm:inline-flex', 'max-sm:min-h-11');
        expect(link.className).not.toMatch(/-m[ytb]?-\d/);
      }
      // One wrapping row holds both: a link that does not fit gets its own row.
      const row = terms.parentElement as HTMLElement;
      expect(privacy.parentElement).toBe(row);
      expect(row).toHaveClass('max-sm:inline-flex', 'max-sm:flex-wrap');
      expect(row.className).not.toMatch(/-m[ytb]?-\d/);
      // Desktop: the row is a plain inline span, so the sentence reads as before.
      expect(row.tagName).toBe('SPAN');
      expect(row.className.split(/\s+/).every((c) => c.startsWith('max-sm:'))).toBe(true);
      return row.parentElement?.textContent;
    };
    expect(check()).toBe('By signing in you agree to our Terms of Service and Privacy Policy'); // sign-in note
    await openSignUp('Register');
    expect(check()).toBe('I agree to the Terms of Service and Privacy Policy'); // consent row
  });
});

describe('form errors follow the page language', () => {
  it('Arabic: an empty sign-up form answers in Arabic only', async () => {
    await useArabic();
    renderPage();
    const form = await openSignUp('التسجيل');
    fireEvent.submit(form);
    await waitFor(() => expect(errors().length).toBeGreaterThanOrEqual(9));
    expect(errors()).toEqual(
      expect.arrayContaining([
        'الاسم الكامل مطلوب',
        'البريد الإلكتروني مطلوب',
        'كلمة المرور مطلوبة',
        'يرجى تأكيد كلمة المرور',
        'اسم الشركة (بالإنجليزية) مطلوب',
        'اسم الشركة (بالعربية) مطلوب',
        'رقم السجل التجاري مطلوب',
        'اسم الرابط مطلوب',
        'يرجى اختيار الدولة',
        'يجب الموافقة على الشروط وسياسة الخصوصية للتسجيل.',
      ]),
    );
    expect(errors().filter((e) => /[A-Za-z]/.test(e ?? ''))).toEqual([]);
    expect(api.post).not.toHaveBeenCalled();
  });

  it('Arabic: passwords that differ, and a signed-in customer, get Arabic messages', async () => {
    await useArabic();
    renderPage();
    // Sign-in tab: an account that is not a vendor.
    login.mockResolvedValue({ role: 'CUSTOMER' });
    api.post.mockResolvedValue({ data: {} });
    type(await screen.findByLabelText('البريد الإلكتروني'), 'customer@example.com');
    type(screen.getByLabelText('كلمة المرور'), 'Str0ng!Passw0rd');
    fireEvent.submit(document.querySelector('form') as HTMLFormElement);
    expect(await screen.findByText('تم رفض الوصول. هذه البوابة مخصصة للبائعين فقط.')).toBeInTheDocument();

    const form = await openSignUp('التسجيل');
    type(field(form, 'password'), 'Str0ng!Passw0rd');
    type(field(form, 'confirmPassword'), 'Another!Passw0rd');
    fireEvent.submit(form);
    await waitFor(() => expect(errors()).toContain('كلمتا المرور غير متطابقتين'));
  });

  it('English: the sentences that were written in the page read as before', async () => {
    renderPage();
    const form = await openSignUp('Register');
    type(field(form, 'password'), 'Str0ng!Passw0rd');
    type(field(form, 'confirmPassword'), 'Another!Passw0rd');
    fireEvent.submit(form);
    await waitFor(() => expect(errors()).toContain('Passwords do not match'));
    expect(errors()).toEqual(
      expect.arrayContaining(['Full name is required', 'Business ID is required', 'Please select a country']),
    );
    type(field(form, 'confirmPassword'), '');
    fireEvent.submit(form);
    await waitFor(() => expect(errors()).toContain('Please confirm your password'));
  });
});

describe('links', () => {
  it('Arabic: home, Terms and Privacy keep the /ar address', async () => {
    await useArabic();
    renderPage();
    await screen.findByRole('heading', { level: 1, name: 'بوابة البائعين' });
    const hrefs = () => Array.from(document.querySelectorAll('a')).map((a) => a.getAttribute('href'));
    expect(hrefs()).toEqual(['/ar', '/ar/terms', '/ar/privacy']);
    await openSignUp('التسجيل');
    expect(hrefs()).toEqual(['/ar', '/ar/terms', '/ar/privacy']);
  });

  it('English: the same links have no prefix', async () => {
    renderPage();
    await screen.findByRole('heading', { level: 1, name: 'Vendor Portal' });
    expect(Array.from(document.querySelectorAll('a')).map((a) => a.getAttribute('href'))).toEqual([
      '/',
      '/terms',
      '/privacy',
    ]);
  });
});

describe('the sign-up request is unchanged', () => {
  async function fillAndSubmit(extra?: (form: HTMLFormElement) => void) {
    api.post.mockResolvedValue({ data: {} });
    renderPage();
    const form = await openSignUp('Register');
    type(field(form, 'fullName'), 'Ali Hassan');
    type(field(form, 'email'), 'ali@example.com');
    type(field(form, 'phone'), '+974 5551 2345');
    type(field(form, 'password'), 'Str0ng!Passw0rd');
    type(field(form, 'confirmPassword'), 'Str0ng!Passw0rd');
    type(field(form, 'businessNameEn'), 'Happy Tours');
    type(field(form, 'businessNameAr'), 'جولات سعيدة');
    type(field(form, 'businessId'), 'CR-12345');
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'qa' } });
    fireEvent.click(form.querySelector('input[type="checkbox"]') as HTMLInputElement);
    extra?.(form);
    fireEvent.submit(form);
    await waitFor(() => expect(api.post).toHaveBeenCalledTimes(1));
  }

  it('posts the same fields to the same address', async () => {
    await fillAndSubmit();
    expect(api.post).toHaveBeenCalledWith('/auth/register/vendor', {
      fullName: 'Ali Hassan',
      email: 'ali@example.com',
      businessNameEn: 'Happy Tours',
      businessNameAr: 'جولات سعيدة',
      businessId: 'CR-12345',
      slug: 'happy-tours',
      phone: '+97455512345',
      countryId: 'qa',
      website: undefined,
      password: 'Str0ng!Passw0rd',
      termsAccepted: true,
    });
    expect(await screen.findByRole('heading', { name: 'Registration Submitted' })).toBeInTheDocument();
  });

  it('a filled bot-trap field is still sent, so the server can drop the sign-up', async () => {
    await fillAndSubmit(() => {
      type(document.getElementById('register-vendor-website') as HTMLInputElement, 'https://spam.example');
    });
    expect(api.post).toHaveBeenCalledWith(
      '/auth/register/vendor',
      expect.objectContaining({ website: 'https://spam.example' }),
    );
  });
});
