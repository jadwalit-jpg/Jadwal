/**
 * The Red Sea landing page in English (/redsea) and in Arabic (/ar/redsea).
 *
 * The Arabic address used to show the English page: every sentence, "QAR
 * 12,060", and capitals with wide letter-spacing. Under the Arabic address the
 * English was also reordered ("jadwal.qtr@", "hrs 2.5"). These tests pin:
 *  - the English page, word for word and price for price, as it was;
 *  - the Arabic page: Arabic copy, Arabic-style prices, no English left except
 *    brand names, no capitals / letter-spacing / italics on Arabic text;
 *  - the WhatsApp links and the pixel call, which must not change;
 *  - the phone bar: it is on the page only while shown, and the end of the page
 *    keeps as much room as the bar is tall.
 */
import { act, fireEvent, render, screen } from '@testing-library/react';
import { __mock as navigation } from 'next/navigation'; // the router stand-in the tests share

const fbTrack = jest.fn();
jest.mock('@/lib/fb-pixel', () => ({ fbTrack: (...a: unknown[]) => fbTrack(...a) })); // no pixel in tests

import RedSeaClient from '../../src/app/redsea/_redsea-client';
import { ar, en } from '../../src/app/redsea/_copy';
import { BOTTOM_BAR_VAR } from '@/lib/bottom-bar';

const ARABIC = /[\u0600-\u06FF]/;
const WA_DM = 'https://wa.me/97477499399?text=RED%20SEA';

/** The hero's "is it on screen" callback, so a test can scroll past it. */
let heroSeen: ((entries: Array<{ isIntersecting: boolean }>) => void) | null = null;
const realObserver = (globalThis as { IntersectionObserver?: unknown }).IntersectionObserver;

beforeEach(() => {
  heroSeen = null;
  (globalThis as { IntersectionObserver?: unknown }).IntersectionObserver = class {
    constructor(cb: (entries: Array<{ isIntersecting: boolean }>) => void) {
      heroSeen = cb;
    }
    observe() {}
    unobserve() {}
    disconnect() {}
    takeRecords() {
      return [];
    }
  };
});

afterEach(() => {
  (globalThis as { IntersectionObserver?: unknown }).IntersectionObserver = realObserver;
  navigation.pathname = '/';
  document.documentElement.style.removeProperty(BOTTOM_BAR_VAR);
  fbTrack.mockClear();
});

function renderPage(lang: 'en' | 'ar') {
  navigation.pathname = lang === 'ar' ? '/ar/redsea' : '/redsea';
  return render(<RedSeaClient />);
}

/** Page text with every run of spaces (plain or non-breaking) as one space. */
function pageText(container: HTMLElement): string {
  return (container.textContent ?? '').replace(/[\s\u00A0]+/g, ' ');
}

/** Elements that hold Arabic text directly (not only through a child). */
function arabicTextElements(container: HTMLElement): HTMLElement[] {
  return Array.from(container.querySelectorAll<HTMLElement>('*')).filter((el) =>
    Array.from(el.childNodes).some((n) => n.nodeType === Node.TEXT_NODE && ARABIC.test(n.textContent ?? '')),
  );
}

/** Class names on the element and on everything above it, up to the page. */
function inheritedClasses(el: HTMLElement, stop: HTMLElement): string[] {
  const out: string[] = [];
  for (let e: HTMLElement | null = el; e && e !== stop.parentElement; e = e.parentElement) {
    out.push(...(e.getAttribute('class') ?? '').split(/\s+/).filter(Boolean));
  }
  return out;
}

describe('Red Sea page, English (/redsea)', () => {
  // Written out here, not read from _copy.ts: this is the page as it was
  // before the Arabic copy was added, and it must not drift.
  const SENTENCES = [
    'Jadwal Presents',
    'The Red Sea Escape.',
    'Three nights · Direct from Doha · Curated by Jadwal',
    'DM us “Red Sea”',
    'or message +974 7749 9399',
    'Discover',
    'The Idea',
    'Tell us what you love.',
    'We design the rest.',
    'A private-island resort, a turquoise sea few have reached, and days shaped entirely around you — diving, stillness, desert, or all three. You choose the feeling. We arrange every detail.',
    '2.5 hrs',
    'Direct flight',
    '3 / week',
    'From Doha · Sun · Tue · Thu',
    'Nights · Shura Island',
    'Every Escape Includes',
    'Arrive. Everything else is handled.',
    'Three nights at InterContinental The Red Sea, on Shura Island',
    'Daily breakfast for two',
    'Private airport transfers, Red Sea International ↔ Shura Island',
    'A curated experience credit, designed around your taste',
    'A 24/7 bilingual concierge, from arrival to departure',
    'Choose Your View',
    'Four ways to wake up.',
    'Per couple · Three nights · Breakfast, transfers & concierge included',
    'Most Chosen',
    'Per couple · 3 nights',
    'Experience credit SAR 1,000',
    'Enquire on WhatsApp',
    'Design Your Days',
    'From the reef to the stars.',
    'Choose what moves you. We book every experience through the resort concierge — you simply arrive.',
    'Underwater',
    'Beneath the surface',
    'with Galaxea',
    'Outer-reef snorkelling',
    'Guided double dive',
    'Private boat charter',
    'On the Water',
    'At your own pace',
    'with WAMA',
    'Sunrise SUP yoga',
    'Seabob sea scooter',
    'E-surf lesson',
    'On Land',
    'Desert & sky',
    'with Akun',
    'Wadi Marakh hike',
    'The Action Pass',
    'Arabian astronomy night',
    'Good to Know',
    'The fine print, kept short.',
    'Flights & visa',
    'Qatar Airways flies Doha → The Red Sea direct, roughly QAR 1,400 return per person. Flights and visa arranged on request.',
    'Booking',
    'A 50% deposit confirms your dates. The balance is due seven days before arrival.',
    'Cancellation',
    'Free up to seven days before arrival. Experiences follow the resort’s own flexible terms.',
    'Ready to Escape',
    'Start with two words.',
    '“Red Sea.”',
    'Send us a message and tell us what you love. We’ll design the rest — and we reply quickly.',
    '@jadwal.qtr',
    'WhatsApp +974 7749 9399',
    'Al Jadwal',
    'Licensed travel curation · Qatar · jadwal.qa',
    'The Red Sea, Saudi Arabia · In partnership with InterContinental The Red Sea',
  ];

  // Every price on the page, as written.
  const PRICES = [
    'QAR 12,060', 'QAR 13,000', 'QAR 13,500', 'QAR 15,200',
    'SAR 1,000', 'SAR 1,500', 'SAR 2,500',
    'SAR 650', 'SAR 1,400', 'SAR 2,000/hr', 'SAR 250', 'SAR 850', 'SAR 350', 'SAR 900', 'SAR 700',
  ];

  it('reads word for word as before', () => {
    const { container } = renderPage('en');
    const text = pageText(container);
    for (const sentence of SENTENCES) expect(text).toContain(sentence);
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('The Red Sea Escape.');
    expect(screen.getByAltText('InterContinental The Red Sea — turquoise sea off Shura Island')).toBeInTheDocument();
  });

  it('prints every price as written', () => {
    const { container } = renderPage('en');
    const text = pageText(container);
    for (const price of PRICES) expect(text).toContain(price);
    expect(text).not.toContain('ر.ق');
    expect(text).not.toContain('ر.س');
  });

  it('keeps its short Arabic lines and its capitals', () => {
    const { container } = renderPage('en');
    const text = pageText(container);
    for (const line of ['جدول يقدّم', 'رحلة البحر الأحمر.', 'أخبرنا بما تحب · ونتولّى الباقي', 'الفكرة', 'جاهز للرحلة']) {
      expect(text).toContain(line);
    }
    expect(screen.getByText('Three nights · Direct from Doha · Curated by Jadwal').className).toContain('uppercase');
    // No Arabic face on the page as a whole: only the short lines use it.
    expect(container.firstElementChild?.className ?? '').toBe('');
  });

  it('is at least 14px on phones where the shared phone rule cannot reach', () => {
    renderPage('en');
    // These two sizes are clamp() values, which the rule in globals.css does not match.
    expect(screen.getByText('Jadwal Presents').className).toContain('max-sm:text-[14px]');
    expect(screen.getByText('Three nights · Direct from Doha · Curated by Jadwal').className).toContain('max-sm:text-[14px]');
  });
});

describe('Red Sea page, Arabic (/ar/redsea)', () => {
  it('is in Arabic', () => {
    const { container } = renderPage('ar');
    const text = pageText(container);
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('رحلة البحر الأحمر.');
    for (const sentence of [
      ar.hero.tagline,
      ar.cta,
      ar.idea.title1,
      ar.idea.body,
      ar.included.title,
      ar.tiers.title,
      ar.tiers.note,
      ar.tiers.mostChosen,
      ar.days.title,
      ar.days.underwater.snorkel,
      ar.details.title,
      ar.closing.title,
      ar.closing.words,
      ar.footer.partner,
    ]) {
      expect(text).toContain(sentence);
    }
    expect(screen.getByAltText(ar.hero.imageAlt)).toBeInTheDocument();
    // The English page's decorative Arabic lines would repeat the headings.
    expect(text).not.toContain('أخبرنا بما تحب · ونتولّى الباقي');
    expect(text.match(/رحلة البحر الأحمر\./g)).toHaveLength(1);
  });

  it('has no English left, apart from brand names, the handle and the web address', () => {
    const { container } = renderPage('ar');
    const BRANDS = [
      'InterContinental The Red Sea',
      'Classic Resort View', 'Classic Lagoon View', 'Classic Sea View', 'Classic Beachfront',
      'Essential', 'Premier', 'Signature', 'Iconic',
      'Galaxea', 'WAMA', 'Akun', 'Seabob',
      '@jadwal.qtr', 'jadwal.qa',
    ];
    let text = pageText(container);
    for (const brand of BRANDS) text = text.split(brand).join('');
    expect(text.match(/[A-Za-z]+/g)).toBeNull();
    // Screen-reader text too.
    for (const el of Array.from(container.querySelectorAll('[aria-label], [alt], [title]'))) {
      for (const attr of ['aria-label', 'alt', 'title']) {
        let value = el.getAttribute(attr) ?? '';
        for (const brand of BRANDS) value = value.split(brand).join('');
        expect(value.match(/[A-Za-z]+/g)).toBeNull();
      }
    }
  });

  it('shows the same amounts the Arabic way: number, then the Arabic currency name', () => {
    const { container } = renderPage('ar');
    const text = pageText(container);
    for (const price of [
      '12,060 ر.ق', '13,000 ر.ق', '13,500 ر.ق', '15,200 ر.ق',
      '1,000 ر.س', '1,500 ر.س', '2,500 ر.س',
      '650 ر.س', '1,400 ر.س', '2,000 ر.س للساعة', '250 ر.س', '850 ر.س', '350 ر.س', '900 ر.س', '700 ر.س',
      '1,400 ر.ق',
    ]) {
      expect(text).toContain(price);
    }
    expect(text).not.toMatch(/QAR|SAR|\/hr/);
  });

  it('never puts capitals, letter-spacing or italics on Arabic text', () => {
    const { container } = renderPage('ar');
    const page = container.firstElementChild as HTMLElement;
    const elements = arabicTextElements(container);
    expect(elements.length).toBeGreaterThan(40);
    for (const el of elements) {
      const classes = inheritedClasses(el, page);
      const bad = classes.filter(
        (c) => c === 'uppercase' || c === 'italic' || /(^|:)-?tracking-(?!normal$)/.test(c),
      );
      expect({ text: el.textContent, bad }).toEqual({ text: el.textContent, bad: [] });
    }
  });

  it('uses the page Arabic face, never the Latin serif, for Arabic text', () => {
    const { container } = renderPage('ar');
    const page = container.firstElementChild as HTMLElement;
    expect(page.className).toContain('--font-redsea-ar');
    for (const el of arabicTextElements(container)) {
      // The nearest font class above the text decides the face.
      const face = inheritedClasses(el, page).find((c) => c.startsWith('font-[family-name:') || c === 'font-outfit');
      expect({ text: el.textContent, face }).toEqual({ text: el.textContent, face: 'font-[family-name:var(--font-redsea-ar)]' });
    }
  });

  it('keeps the phone number, the handle and the web address left to right', () => {
    const { container } = renderPage('ar');
    const numbers = Array.from(container.querySelectorAll<HTMLElement>('*')).filter(
      (el) => el.children.length === 0 && (el.textContent ?? '').includes('+974 7749 9399'),
    );
    expect(numbers).toHaveLength(2);
    for (const el of numbers) expect(el.closest('[dir="ltr"]')).not.toBeNull();
    expect(screen.getByRole('link', { name: '@jadwal.qtr' })).toHaveAttribute('dir', 'ltr');
    expect(screen.getByRole('link', { name: 'jadwal.qa' })).toHaveAttribute('dir', 'ltr');
  });

  it('sends the visitor to the Arabic home page', () => {
    renderPage('ar');
    expect(screen.getByRole('link', { name: 'jadwal.qa' })).toHaveAttribute('href', 'https://jadwal.qa/ar');
  });
});

describe('Red Sea page, both languages', () => {
  it.each(['en', 'ar'] as const)('keeps the WhatsApp links and the pixel call as they were (%s)', (lang) => {
    renderPage(lang);
    const copy = lang === 'ar' ? ar : en;
    const dm = screen.getAllByRole('link', { name: copy.cta });
    expect(dm).toHaveLength(2); // hero and closing; the phone bar comes later
    for (const link of dm) {
      expect(link).toHaveAttribute('href', WA_DM);
      expect(link).toHaveAttribute('target', '_blank');
      expect(link).toHaveAttribute('rel', 'noopener noreferrer');
    }

    const card = screen.getByRole('link', { name: /Essential Classic Resort View/ });
    const message = decodeURIComponent((card.getAttribute('href') ?? '').split('?text=')[1]);
    expect(message).toBe(
      lang === 'ar'
        ? 'مرحباً الجدول، أرغب بالاستفسار عن باقة البحر الأحمر: Essential Classic Resort View (3 ليالٍ). أرجو إرسال التفاصيل. https://jadwal.qa/ar/redsea'
        : "Hi AL Jadwal, I'm interested in the Red Sea package: Essential Classic Resort View (3 nights). Please send me details. https://jadwal.qa/redsea",
    );

    fireEvent.click(dm[0]);
    fireEvent.click(card);
    expect(fbTrack).toHaveBeenCalledTimes(2);
    expect(fbTrack).toHaveBeenCalledWith('Lead', { content_name: 'Red Sea Escape', content_category: 'redsea' });
  });

  it('links the English page to the English home page', () => {
    renderPage('en');
    expect(screen.getByRole('link', { name: 'jadwal.qa' })).toHaveAttribute('href', 'https://jadwal.qa');
  });

  it.each(['en', 'ar'] as const)('gives the text links a 44px tap height on phones (%s)', (lang) => {
    const { container } = renderPage(lang);
    const phone = Array.from(container.querySelectorAll<HTMLAnchorElement>('header a')).find((a) =>
      (a.textContent ?? '').includes('+974'),
    );
    expect(phone?.className).toContain('max-sm:min-h-11');
    const closing = [
      screen.getByRole('link', { name: '@jadwal.qtr' }),
      screen.getByRole('link', { name: `${lang === 'ar' ? 'واتساب' : 'WhatsApp'} +974 7749 9399` }),
      screen.getByRole('link', { name: 'jadwal.qa' }),
    ];
    for (const link of closing) expect(link.className).toContain('max-sm:min-h-11');
  });

  it.each(['en', 'ar'] as const)('shows the WhatsApp bar only after the hero, and keeps the page end clear of it (%s)', (lang) => {
    jest.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(84); // jsdom has no layout
    const { container } = renderPage(lang);
    const copy = lang === 'ar' ? ar : en;
    const published = () => document.documentElement.style.getPropertyValue(BOTTOM_BAR_VAR);

    // Hero on screen: no bar, and nothing asks the cookie banner to move up.
    expect(container.querySelector('.jadwal-bar-safe')).toBeNull();
    expect(published()).toBe('');

    act(() => heroSeen?.([{ isIntersecting: false }]));
    const bar = container.querySelector('.jadwal-bar-safe') as HTMLElement;
    expect(bar).not.toBeNull();
    const classes = bar.className.split(/\s+/);
    for (const cls of ['fixed', 'inset-x-0', 'bottom-0', 'sm:hidden']) expect(classes).toContain(cls);
    // The safe-area class owns the bottom padding: no second bottom padding.
    expect(classes.some((cls) => /^(p|pb|py)-/.test(cls))).toBe(false);
    expect(bar.querySelector('a')).toHaveAttribute('href', WA_DM);
    expect(bar.querySelector('a')).toHaveTextContent(copy.cta);
    expect(published()).toBe('84px');

    // The last lines of the page stay readable above the bar: the footer keeps
    // room for it on phones (a fixed sum, or the published height if larger).
    const footer = container.querySelector('footer')?.className ?? '';
    expect(footer).toContain('py-10');
    expect(footer).toMatch(/max-sm:pb-\[calc\(max\(var\(--jadwal-bottom-bar,0px\),4\.5rem\+max\(0\.75rem,env\(safe-area-inset-bottom,0px\)\)\)\+2\.5rem\)\]/);

    act(() => heroSeen?.([{ isIntersecting: true }]));
    expect(container.querySelector('.jadwal-bar-safe')).toBeNull();
    expect(published()).toBe('');
  });

  it('divides the three figures on the reading side in both directions', () => {
    const { container } = renderPage('ar');
    const html = container.innerHTML;
    expect(html).toContain('sm:border-s');
    expect(html).not.toContain('sm:border-l');
  });
});

describe('Red Sea copy', () => {
  function keys(value: unknown, path = ''): string[] {
    if (Array.isArray(value)) return value.flatMap((v, i) => keys(v, `${path}[${i}]`));
    if (value && typeof value === 'object') {
      return Object.entries(value).flatMap(([k, v]) => keys(v, path ? `${path}.${k}` : k));
    }
    return [path];
  }
  function strings(value: unknown): string[] {
    if (typeof value === 'string') return [value];
    if (value && typeof value === 'object') return Object.values(value).flatMap(strings);
    return [];
  }

  it('has the same entries in both languages', () => {
    expect(keys(ar)).toEqual(keys(en));
  });

  it('has Arabic in every Arabic entry and none in the English ones', () => {
    for (const s of strings(ar)) {
      if (s !== '') expect(s).toMatch(ARABIC);
    }
    for (const s of strings(en)) expect(s).not.toMatch(ARABIC);
  });

  it('keeps the price placeholder in both languages', () => {
    expect(en.days.perHour).toContain('{{price}}');
    expect(ar.days.perHour).toContain('{{price}}');
  });
});
