/**
 * E2E — customer pages on a phone, in English and in Arabic.
 *
 * WHY THIS EXISTS
 * ---------------
 * 20 Dec 2026, the owner on an iPhone in Arabic: "it's not mobile friendly".
 * /ar/activity/north-villa was wider than the screen. The listing's "Meeting
 * point" printed the vendor's pasted Google Maps link as the address: one
 * string of about 300 characters with nowhere to break. The same page showed
 * English on an Arabic screen ("Meeting point", "from", "QAR / unit · night",
 * "FRI, SUN, TUE…"), and the WhatsApp button sat on top of "احجز الآن".
 *
 * Nothing caught it. The suite clicks through bookings and stays green while a
 * page is 2,000 px wide, because a click finds its button wherever it is.
 *
 * WHAT IT ASSERTS
 * ---------------
 *  1. No customer page scrolls sideways: `documentElement.scrollWidth` is not
 *     larger than `clientWidth`, in English (LTR) and Arabic (RTL), at 390 px
 *     and at 320, 360 and 430 px.
 *  2. The same on real phone profiles (iPhone SE, a small Android, iPhone 14,
 *     iPhone 15 Pro Max). The project picks the engine: `mobile-chrome` (CI)
 *     is Chromium, `--project=mobile-safari` runs the same file in WebKit,
 *     the engine of iPhone Safari and the Instagram in-app browser. The
 *     desktop projects leave this file out (testIgnore in
 *     playwright.config.ts, and a skip below as a guard): every test here
 *     sets its own phone screen, so they would only repeat the same run.
 *  3. A link pasted as an address shows as "Open in Google Maps", not as text.
 *  4. Arabic listing and booking pages hold no English outside a short list of
 *     named exceptions (ALLOWED_LATIN below).
 *  5. The WhatsApp button does not touch the Book button or the price.
 *  6. Form fields are at least 16 px (iOS zooms the page for smaller ones).
 *  7. A visitor who lands on an /ar link gets Arabic on the pages that have no
 *     /ar address (login, My Bookings).
 *
 * Fixture: `e2e-phone-layout` in prisma/seed-e2e-data.ts. Its address is a
 * 331-character Google Maps URL, its Arabic title is 122 characters, and its
 * description, inclusions and add-ons hold words with no spaces. The customer
 * has a completed booking on it, `JDWL-E2EPHONE`.
 */

import { test, expect, devices, type Page } from '@playwright/test';

const CUSTOMER_STATE = 'e2e/.auth/customer.json';
const ORIGIN = process.env.PLAYWRIGHT_BASE_URL || 'http://localhost:3000'; // local default, CI sets the variable
const API = process.env.E2E_API_URL || 'http://localhost:4000/api'; // local default, CI sets the variable

const PHONE_SLUG = 'e2e-phone-layout';
const PHONE_BOOKING_REF = 'JDWL-E2EPHONE';

type Lang = 'en' | 'ar';
const LANGS: Lang[] = ['en', 'ar'];

// One run per engine: the mobile projects. See point 2 above.
test.beforeEach(({}, testInfo) => {
  test.skip(!testInfo.project.name.startsWith('mobile-'), 'phone layout runs in the mobile projects');
});

/** The widths the brief names. 390 is the one every page is opened at. */
const MAIN_WIDTH = 390;
const OTHER_WIDTHS = [320, 360, 430];

/**
 * A device profile without its browser choice: the Playwright project decides
 * the engine, so the same test runs in Chromium (CI) and in WebKit.
 */
function phone(name: keyof typeof devices) {
  const profile: Record<string, unknown> = { ...devices[name] };
  delete profile.defaultBrowserType;
  return profile;
}

const PHONES: Array<{ label: string; profile: Record<string, unknown> }> = [
  { label: 'iPhone SE (320 px)', profile: phone('iPhone SE') },
  { label: 'small Android (360 px)', profile: phone('Galaxy S8') },
  { label: 'iPhone 14 (390 px)', profile: phone('iPhone 14') },
  { label: 'iPhone 15 Pro Max (430 px)', profile: phone('iPhone 15 Pro Max') },
];

/**
 * Pages with no /ar address take their language from the `jadwal_lang` cookie
 * alone (see middleware.ts); every other page is Arabic under /ar.
 */
const COOKIE_LANGUAGE_PREFIXES = [
  '/login', '/register', '/forgot-password', '/reset-password', '/verify-email', '/account',
  '/profile', '/bookings', '/likes', '/notifications', '/payment', '/maintenance',
];

function addressFor(path: string, lang: Lang): string {
  if (lang === 'en') return path;
  const bare = path.split('?')[0];
  const cookieOnly = COOKIE_LANGUAGE_PREFIXES.some((p) => bare === p || bare.startsWith(`${p}/`));
  if (cookieOnly) return path;
  return path === '/' ? '/ar' : `/ar${path}`;
}

async function setLanguage(page: Page, lang: Lang) {
  await page.context().addCookies([{ name: 'jadwal_lang', value: lang, url: ORIGIN }]);
}

/** Let the page finish its first data loads and late layout (fonts, images). */
async function settle(page: Page) {
  await page.waitForLoadState('domcontentloaded');
  await page.waitForLoadState('networkidle', { timeout: 8000 }).catch(() => undefined);
  await page.evaluate(() => document.fonts?.ready).catch(() => undefined);
  await page.waitForTimeout(150);
}

type Overflow = { clientWidth: number; scrollWidth: number; widest: string[] };

/**
 * How far the page is wider than the screen, with the elements that stick out,
 * so a failure names the culprit instead of only a number.
 */
async function readOverflow(page: Page): Promise<Overflow> {
  return page.evaluate(() => {
    const root = document.documentElement;
    const clientWidth = root.clientWidth;
    const scrollWidth = Math.max(root.scrollWidth, document.body ? document.body.scrollWidth : 0);
    const widest: string[] = [];
    if (scrollWidth > clientWidth) {
      const describe = (el: Element): string => {
        const parts: string[] = [];
        for (let e: Element | null = el; e && parts.length < 3; e = e.parentElement) {
          const id = e.getAttribute('data-testid');
          const cls = (e.getAttribute('class') || '').split(/\s+/).filter(Boolean).slice(0, 3).join('.');
          parts.unshift(`${e.tagName.toLowerCase()}${id ? `[data-testid=${id}]` : ''}${cls ? `.${cls}` : ''}`);
        }
        return parts.join(' > ');
      };
      const clipped = (el: Element): boolean => {
        for (let e = el.parentElement; e && e !== document.body; e = e.parentElement) {
          if (getComputedStyle(e).overflowX === 'visible') continue;
          const r = e.getBoundingClientRect();
          if (r.left >= -1 && r.right <= clientWidth + 1) return true;
        }
        return false;
      };
      const out = Array.from(document.body.querySelectorAll('*')).filter((el) => {
        const r = el.getBoundingClientRect();
        if (r.width === 0 || r.height === 0) return false;
        if (!(r.right > clientWidth + 1 || r.left < -1)) return false;
        const cs = getComputedStyle(el);
        if (cs.display === 'none' || cs.visibility === 'hidden') return false;
        return !clipped(el);
      });
      const set = new Set(out);
      for (const el of out.filter((e) => !Array.from(e.children).some((c) => set.has(c))).slice(0, 4)) {
        const r = el.getBoundingClientRect();
        const text = (el.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 60);
        widest.push(`${describe(el)} [${Math.round(r.left)}..${Math.round(r.right)}] "${text}"`);
      }
    }
    return { clientWidth, scrollWidth, widest };
  });
}

/** The page must fit the screen now, and at the other three widths. */
async function expectFitsEveryWidth(page: Page, label: string) {
  const start = page.viewportSize() ?? { width: MAIN_WIDTH, height: 844 };
  for (const width of [start.width, ...OTHER_WIDTHS.filter((w) => w !== start.width)]) {
    if (width !== start.width) {
      await page.setViewportSize({ width, height: start.height });
      await page.waitForTimeout(120);
    }
    const o = await readOverflow(page);
    expect
      .soft(
        o.scrollWidth,
        `${label} at ${width} px is ${o.scrollWidth - o.clientWidth} px wider than the screen. Sticking out: ${o.widest.join(' | ') || 'n/a'}`,
      )
      .toBeLessThanOrEqual(o.clientWidth);
  }
  await page.setViewportSize(start);
}

/** The page must fit the screen at the size the device profile gives it. */
async function expectFits(page: Page, label: string) {
  const o = await readOverflow(page);
  expect
    .soft(
      o.scrollWidth,
      `${label} is ${o.scrollWidth - o.clientWidth} px wider than the screen. Sticking out: ${o.widest.join(' | ') || 'n/a'}`,
    )
    .toBeLessThanOrEqual(o.clientWidth);
}

/** Visible form fields smaller than 16 px: iOS Safari zooms the page on focus. */
async function smallFields(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const skip = ['hidden', 'checkbox', 'radio', 'range', 'file', 'color', 'button', 'submit'];
    return Array.from(document.querySelectorAll('input, select, textarea'))
      .filter((el) => {
        if (el instanceof HTMLInputElement && skip.includes(el.type)) return false;
        const r = el.getBoundingClientRect();
        const cs = getComputedStyle(el);
        return r.width > 1 && r.height > 1 && cs.visibility !== 'hidden' && cs.display !== 'none';
      })
      .map((el) => ({
        size: parseFloat(getComputedStyle(el).fontSize),
        name: el.getAttribute('name') || el.getAttribute('placeholder') || el.getAttribute('aria-label') || el.tagName,
      }))
      .filter((f) => f.size < 16)
      .map((f) => `${f.name} (${f.size}px)`);
  });
}

// ─────────────────────────────────────────────────────────────────────────────
// 1. Every customer page, 390 px first, then 320 / 360 / 430
// ─────────────────────────────────────────────────────────────────────────────

/** Pages anyone can open. */
const PUBLIC_PAGES: Array<{ name: string; path: string }> = [
  { name: 'home', path: '/' },
  { name: 'explore', path: '/explore' },
  { name: 'explore, searched', path: '/explore?search=villa' },
  { name: 'offers', path: '/offers' },
  { name: 'landing: resorts and chalets', path: '/resorts-chalets-qatar' },
  { name: 'landing: dhow cruise', path: '/dhow-cruise-doha' },
  { name: 'landing: desert safari', path: '/desert-safari-qatar' },
  { name: 'landing: yacht rental', path: '/yacht-rental-qatar' },
  { name: 'Red Sea page', path: '/redsea' },
  { name: 'listing: long link address and long titles', path: `/activity/${PHONE_SLUG}` },
  { name: 'listing: hourly', path: '/activity/e2e-activity' },
  { name: 'listing: nightly', path: '/activity/e2e-calendar-daily' },
  { name: 'blog list', path: '/blog' },
  { name: 'blog post', path: '/blog/things-to-do-in-qatar' },
  { name: 'about', path: '/about' },
  { name: 'terms', path: '/terms' },
  { name: 'privacy', path: '/privacy' },
  { name: 'contact', path: '/contact' },
  { name: 'vendor sign-up', path: '/register/vendor' },
  { name: 'login', path: '/login' },
  { name: 'register', path: '/register' },
  { name: 'forgot password', path: '/forgot-password' },
  { name: 'reset password', path: '/reset-password?token=phone-layout-check' },
  { name: 'verify e-mail', path: '/verify-email?token=phone-layout-check' },
  { name: 'payment return: failed', path: '/payment/callback?error=payment_failed' },
  { name: 'page not found', path: '/this-page-does-not-exist' },
];

/** Pages that need the signed-in customer. */
const CUSTOMER_PAGES: Array<{ name: string; path: string }> = [
  { name: 'booking page: long add-on names', path: `/activity/${PHONE_SLUG}/book` },
  { name: 'booking page: hourly', path: '/activity/e2e-activity/book' },
  { name: 'booking page: nightly', path: '/activity/e2e-calendar-daily/book' },
  { name: 'My Bookings', path: '/bookings' },
  { name: 'review page', path: `/review/${PHONE_BOOKING_REF}` },
  { name: 'profile and WANASA points', path: '/profile' },
  { name: 'notifications', path: '/notifications' },
  { name: 'saved listings', path: '/likes' },
  { name: 'offers, signed in', path: '/offers' },
  { name: 'change password', path: '/account/change-password' },
];

type MyBooking = { id: string; ref: string; status: string };

async function myBookings(page: Page): Promise<MyBooking[]> {
  const res = await page.request.get(`${API}/bookings/my?page=1&limit=50`).catch(() => null);
  if (!res || !res.ok()) return [];
  const body = (await res.json().catch(() => null)) as { data?: MyBooking[] } | null;
  return Array.isArray(body?.data) ? body.data : [];
}

test.describe('customer pages fit a phone screen', () => {
  test.use({ viewport: { width: MAIN_WIDTH, height: 844 }, hasTouch: true, isMobile: true });

  for (const lang of LANGS) {
    test.describe(`${lang === 'ar' ? 'Arabic' : 'English'}, signed out`, () => {
      test.beforeEach(async ({ page }) => {
        await setLanguage(page, lang);
      });

      for (const { name, path } of PUBLIC_PAGES) {
        test(`${name} (${lang})`, async ({ page }) => {
          await page.goto(addressFor(path, lang));
          await settle(page);
          await expect(page.locator('html')).toHaveAttribute('dir', lang === 'ar' ? 'rtl' : 'ltr');
          await expectFitsEveryWidth(page, `${name} (${lang})`);
          expect.soft(await smallFields(page), `form fields under 16 px on ${name} (${lang})`).toEqual([]);
        });
      }
    });

    test.describe(`${lang === 'ar' ? 'Arabic' : 'English'}, signed in`, () => {
      test.use({ storageState: CUSTOMER_STATE });

      test.beforeEach(async ({ page }) => {
        await setLanguage(page, lang);
      });

      for (const { name, path } of CUSTOMER_PAGES) {
        test(`${name} (${lang})`, async ({ page }) => {
          await page.goto(addressFor(path, lang));
          await settle(page);
          await expect(page).not.toHaveURL(/\/login/);
          await expectFitsEveryWidth(page, `${name} (${lang})`);
          expect.soft(await smallFields(page), `form fields under 16 px on ${name} (${lang})`).toEqual([]);
        });
      }

      test(`booking details, one per status (${lang})`, async ({ page }) => {
        test.setTimeout(150_000);
        const all = await myBookings(page);
        expect(all.map((b) => b.ref), 'the seeded booking is in My Bookings').toContain(PHONE_BOOKING_REF);
        // The long-title booking first, then one booking of every other status.
        const picked = new Map<string, MyBooking>();
        const long = all.find((b) => b.ref === PHONE_BOOKING_REF);
        if (long) picked.set('long-title', long);
        for (const b of all) if (!picked.has(b.status) && b.ref !== PHONE_BOOKING_REF) picked.set(b.status, b);
        for (const [kind, booking] of picked) {
          await page.goto(`/bookings/${booking.id}`);
          await settle(page);
          await expectFitsEveryWidth(page, `booking details ${kind} ${booking.ref} (${lang})`);
        }
      });

      test(`payment return page, each state (${lang})`, async ({ page }) => {
        const all = await myBookings(page);
        expect(all.map((b) => b.ref), 'the seeded booking is in My Bookings').toContain(PHONE_BOOKING_REF);
        const id = (all.find((b) => b.status === 'PENDING') ?? all[0]).id;
        for (const state of ['success', 'failed', 'pending']) {
          await page.goto(`/payment/callback?status=${state}&bookingId=${id}`);
          await settle(page);
          await expectFitsEveryWidth(page, `payment return ${state} (${lang})`);
        }
      });

      test(`booking page after choosing dates, and the phone window (${lang})`, async ({ page }) => {
        await page.goto(addressFor(`/activity/${PHONE_SLUG}/book`, lang));
        await settle(page);
        // Two free days in the calendar: check-in, then check-out.
        const days = page.locator('[data-testid="booking-dates"] button:not([disabled])').filter({ hasText: /^\d{1,2}$/ });
        // The day buttons arrive after two requests (the listing, then its
        // calendar). count() does not wait, so wait for the third free day.
        await expect(days.nth(2), 'the calendar shows free days to choose').toBeVisible({ timeout: 15_000 });
        const free = await days.count();
        expect(free, 'the calendar shows free days to choose').toBeGreaterThanOrEqual(3);
        await days.nth(free - 3).click();
        await days.nth(free - 2).click();
        await page.waitForTimeout(300);
        await expectFitsEveryWidth(page, `booking page with dates (${lang})`);

        // Both add-ons chosen (the tick box and the per-person counter): the
        // summary then lists their long names.
        const addons = page.getByTestId('booking-addons');
        await addons.locator('input[type="checkbox"]').first().check({ timeout: 5000 });
        await addons.locator('[data-testid$="-plus"]').first().click({ timeout: 5000 });
        await page.waitForTimeout(200);
        await expectFitsEveryWidth(page, `booking page with add-ons (${lang})`);

        // "Confirm & Pay" asks for a phone number first, every time, so the
        // tap opens the phone window and sends nothing. The window is found
        // by its number field: it has no dialog role to look for.
        const pay = page.getByRole('button', { name: lang === 'ar' ? 'تأكيد ودفع' : 'Confirm & Pay' }).last();
        await expect(pay).toBeEnabled({ timeout: 5000 });
        await pay.click();
        const number = page.locator('input[type="tel"][aria-describedby="booking-phone-hint"]');
        await expect(number, 'the phone window opened').toBeVisible({ timeout: 5000 });
        await expectFitsEveryWidth(page, `phone window (${lang})`);
        expect.soft(await smallFields(page), `form fields under 16 px in the phone window (${lang})`).toEqual([]);
        const box = await number.boundingBox();
        const view = page.viewportSize();
        expect(box, 'the number field has a size').not.toBeNull();
        expect.soft(box!.x, 'the number field starts inside the screen').toBeGreaterThanOrEqual(0);
        expect.soft(box!.x + box!.width, 'the number field ends inside the screen').toBeLessThanOrEqual(view!.width);
        expect.soft(box!.height, 'the number field is tall enough to tap').toBeGreaterThanOrEqual(44);
      });
    });
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// 2. Real phone profiles (engine from the project: Chromium in CI as
//    mobile-chrome, WebKit with --project=mobile-safari)
// ─────────────────────────────────────────────────────────────────────────────

for (const { label, profile } of PHONES) {
  test.describe(`on ${label}`, () => {
    test.use({ ...profile, storageState: CUSTOMER_STATE });

    for (const lang of LANGS) {
      test(`home, explore, listing, booking page and My Bookings fit (${lang})`, async ({ page }) => {
        test.setTimeout(150_000);
        await setLanguage(page, lang);
        const pages = ['/', '/explore', `/activity/${PHONE_SLUG}`, `/activity/${PHONE_SLUG}/book`, '/bookings'];
        for (const path of pages) {
          await page.goto(addressFor(path, lang));
          await settle(page);
          await expectFits(page, `${path} on ${label} (${lang})`);
        }
      });
    }
  });
}

// ─────────────────────────────────────────────────────────────────────────────
// 3-6. The listing page the owner reported
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Latin text allowed on an Arabic customer page. Everything else in Latin
 * letters on the Arabic listing or booking page fails the test.
 */
const ALLOWED_LATIN: RegExp[] = [
  // Contact details and addresses come first: the patterns are applied in
  // order, and "Jadwal" below would otherwise eat part of "support@jadwal.qa"
  // and "@jadwal.qtr" and leave the rest behind as stray Latin words.
  /https?:\/\/\S+/,
  /[\w.+-]+@[\w-]+\.[\w.]+/,
  /@[\w.]+/,
  /\bjadwal\.qa\b/i,
  // Brand and product names.
  /\bAL Jadwal\b/i,
  /\bJadwal\b/i,
  /\bWANASA\b/i,
  /\bGoogle\b/,
  /\bWhatsApp\b/i,
  /\bInstagram\b/i,
  /\bApple\b/,
  // The language switch shows the other language's name.
  /^(EN|English)$/,
  // Map credits printed by the map library.
  /Leaflet|OpenStreetMap|CARTO|contributors/i,
  // Booking references.
  /\bJDWL-[A-Z0-9]+\b/,
  // Seed data typed in English on purpose (vendor data, not page text): the
  // vendor's business name, the test word with no spaces, and the one item
  // the fixture leaves without an Arabic name, as some live listings do. The
  // page then shows the English name; it has nothing else to show.
  /E2E|e2e/,
  /Unbroken(LongWordWithNoSpaces)*/,
  /LongWordWithNoSpaces/,
  /Two master bedrooms with attached bathroom \(king-size bed in each room\)/,
];

async function latinTextOn(page: Page): Promise<string[]> {
  const found = await page.evaluate(() => {
    const out = new Set<string>();
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    let node: Node | null;
    while ((node = walker.nextNode())) {
      const text = (node.nodeValue || '').replace(/\s+/g, ' ').trim();
      if (!/[A-Za-z]{2,}/.test(text)) continue;
      const el = node.parentElement;
      if (!el || ['SCRIPT', 'STYLE', 'NOSCRIPT'].includes(el.tagName)) continue;
      // A review is the customer's own name and words, shown as written.
      if (el.closest('[data-testid="review-card-name"], [data-testid="review-card-comment"]')) continue;
      const r = el.getBoundingClientRect();
      const cs = getComputedStyle(el);
      if (r.width === 0 || r.height === 0 || cs.visibility === 'hidden' || cs.display === 'none') continue;
      out.add(text);
    }
    return Array.from(out);
  });
  // The whole text is checked; only what gets printed is cut short.
  return found
    .filter((text) => {
      // Drop what the allowed patterns explain; keep the text if Latin words remain.
      let rest = text;
      for (const allowed of ALLOWED_LATIN) rest = rest.replace(new RegExp(allowed.source, allowed.flags.includes('g') ? allowed.flags : `${allowed.flags}g`), ' ');
      return /[A-Za-z]{2,}/.test(rest);
    })
    .map((text) => (text.length > 160 ? `${text.slice(0, 160)}…` : text));
}

test.describe('the listing page on a phone', () => {
  test.use({ viewport: { width: MAIN_WIDTH, height: 844 }, hasTouch: true, isMobile: true });

  for (const lang of LANGS) {
    test(`a link pasted as the address shows as "Open in Google Maps" (${lang})`, async ({ page }) => {
      await setLanguage(page, lang);
      await page.goto(addressFor(`/activity/${PHONE_SLUG}`, lang));
      await settle(page);
      const link = page.getByRole('link', { name: lang === 'ar' ? /افتح في خرائط Google/ : /open in google maps/i }).first();
      await expect(link).toBeVisible();
      await expect(link).toHaveAttribute('href', /^https:\/\/www\.google\.com\/maps\//);
      await expect(link).toHaveAttribute('target', '_blank');
      await expect(link).toHaveAttribute('rel', /noopener/);
      const box = await link.boundingBox();
      expect(box, 'the map link has a size').not.toBeNull();
      expect(box!.height, 'the map link is tall enough to tap').toBeGreaterThanOrEqual(44);
      expect(box!.x + box!.width, 'the map link ends inside the screen').toBeLessThanOrEqual(MAIN_WIDTH + 1);
    });

    test(`the long title and long words wrap inside the screen (${lang})`, async ({ page }) => {
      await setLanguage(page, lang);
      await page.goto(addressFor(`/activity/${PHONE_SLUG}`, lang));
      await settle(page);
      const title = page.getByRole('heading', { level: 1 }).first();
      await expect(title).toBeVisible();
      const box = await title.boundingBox();
      expect(box!.x, 'the title starts inside the screen').toBeGreaterThanOrEqual(-1);
      expect(box!.x + box!.width, 'the title ends inside the screen').toBeLessThanOrEqual(MAIN_WIDTH + 1);
      const fits = await title.evaluate((el) => el.scrollWidth <= el.clientWidth + 1);
      expect(fits, 'the title text is not cut off sideways').toBe(true);
    });

    test(`the WhatsApp button keeps clear of the Book button and the price (${lang})`, async ({ page }) => {
      await setLanguage(page, lang);
      await page.goto(addressFor(`/activity/${PHONE_SLUG}`, lang));
      await settle(page);
      const whatsapp = page.getByRole('link', { name: /whatsapp|واتساب/i }).last();
      await expect(whatsapp).toBeVisible();
      const book = page.getByRole('button', { name: /^(book now|احجز الآن)$/i }).last();
      await expect(book).toBeVisible();
      const overlap = await page.evaluate(() => {
        const rect = (el: Element | null) => (el ? el.getBoundingClientRect() : null);
        const float = Array.from(document.querySelectorAll('a[aria-label]')).find((a) =>
          /whatsapp|واتساب/i.test(a.getAttribute('aria-label') || ''),
        );
        const f = rect(float ?? null);
        if (!f) return ['no WhatsApp button'];
        // The Book bar is the last sticky or fixed box that holds a Book button.
        const bars = Array.from(document.querySelectorAll('*')).filter((el) => {
          const pos = getComputedStyle(el).position;
          return (pos === 'sticky' || pos === 'fixed') && /book now|احجز الآن/i.test(el.textContent || '') && el !== float;
        });
        const hits: string[] = [];
        for (const bar of bars) {
          const b = bar.getBoundingClientRect();
          if (b.width === 0 || b.height === 0) continue;
          const x = Math.min(f.right, b.right) - Math.max(f.left, b.left);
          const y = Math.min(f.bottom, b.bottom) - Math.max(f.top, b.top);
          if (x > 1 && y > 1) hits.push(`WhatsApp button overlaps the Book bar by ${Math.round(x)}x${Math.round(y)} px`);
        }
        if (f.bottom > window.innerHeight + 1 || f.top < 0) hits.push('WhatsApp button is off the screen');
        return hits;
      });
      expect(overlap).toEqual([]);
      // The button swaps sides with the reading direction.
      const box = (await whatsapp.boundingBox())!;
      if (lang === 'ar') expect(box.x, 'in Arabic the button sits at the left').toBeLessThan(MAIN_WIDTH / 2);
      else expect(box.x, 'in English the button sits at the right').toBeGreaterThan(MAIN_WIDTH / 2);
    });
  }

  test('the Arabic listing page has no English outside the allowed list', async ({ page }) => {
    await setLanguage(page, 'ar');
    await page.goto(addressFor(`/activity/${PHONE_SLUG}`, 'ar'));
    await settle(page);
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    await page.waitForTimeout(400);
    expect(await latinTextOn(page)).toEqual([]);
  });
});

test.describe('the booking page on a phone', () => {
  test.use({ viewport: { width: MAIN_WIDTH, height: 844 }, hasTouch: true, isMobile: true, storageState: CUSTOMER_STATE });

  test('the Arabic booking page has no English outside the allowed list', async ({ page }) => {
    await setLanguage(page, 'ar');
    await page.goto(addressFor(`/activity/${PHONE_SLUG}/book`, 'ar'));
    await settle(page);
    await expect(page).not.toHaveURL(/\/login/);
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    await page.waitForTimeout(400);
    expect(await latinTextOn(page)).toEqual([]);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// 7. Language carries over to the pages that have no /ar address
// ─────────────────────────────────────────────────────────────────────────────

test.describe('an Arabic visitor stays in Arabic', () => {
  // A first visit: no saved language at all (the suite's default state is kept
  // for the cookie-consent answer only; it holds no language cookie).
  test.use({ viewport: { width: MAIN_WIDTH, height: 844 }, hasTouch: true, isMobile: true });

  test('after an /ar page, login and My Bookings open in Arabic', async ({ page, context }) => {
    expect((await context.cookies()).find((c) => c.name === 'jadwal_lang')).toBeUndefined();

    await page.goto(`/ar/activity/${PHONE_SLUG}`);
    await settle(page);
    await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
    await expect
      .poll(async () => (await context.cookies()).find((c) => c.name === 'jadwal_lang')?.value)
      .toBe('ar');

    // Full page loads, as after a refresh or a return from the bank.
    await page.goto('/login');
    await settle(page);
    await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
    await expect(page.locator('html')).toHaveAttribute('lang', 'ar');

    await page.goto('/bookings'); // signed out: lands on the login page
    await settle(page);
    await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');

    await page.goto('/payment/callback?error=payment_failed');
    await settle(page);
    await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
  });

  test('an English visitor is left in English', async ({ page, context }) => {
    await page.goto(`/activity/${PHONE_SLUG}`);
    await settle(page);
    await expect(page.locator('html')).toHaveAttribute('dir', 'ltr');
    expect((await context.cookies()).find((c) => c.name === 'jadwal_lang')?.value).not.toBe('ar');
    await page.goto('/login');
    await settle(page);
    await expect(page.locator('html')).toHaveAttribute('dir', 'ltr');
  });
});

test.describe('a listing card on a phone', () => {
  test.use({ viewport: { width: MAIN_WIDTH, height: 844 }, hasTouch: true, isMobile: true });

  // The photo, the title and the View button were the only parts of a card
  // that opened the listing. With 14px text and a 44px button the card is
  // taller, and a tap on its middle landed on the gap under the photo and did
  // nothing. The title link now covers the whole text area.
  for (const lang of LANGS) {
    test(`a tap anywhere on the card opens the listing (${lang})`, async ({ page }) => {
      await setLanguage(page, lang);
      await page.goto(addressFor('/', lang));
      await settle(page);
      const card = page.getByTestId('activity-card').first();
      await expect(card).toBeVisible({ timeout: 15_000 });
      await card.scrollIntoViewIfNeeded();

      // Across the photo, the place line, the title, the price line and the
      // button row: every point is a link to the same listing.
      const hits = await card.evaluate((el) => {
        const r = el.getBoundingClientRect();
        const points: Array<[number, number]> = [[0.5, 0.25], [0.5, 0.5], [0.2, 0.55], [0.8, 0.6], [0.5, 0.7], [0.2, 0.78], [0.8, 0.8], [0.5, 0.93]];
        return points.map(([fx, fy]) => {
          const target = document.elementFromPoint(r.left + r.width * fx, r.top + r.height * fy);
          const link = target?.closest('a');
          return { at: `${Math.round(fx * 100)}% across, ${Math.round(fy * 100)}% down`, href: link?.getAttribute('href') ?? null };
        });
      });
      for (const hit of hits) {
        expect(hit.href, `the card at ${hit.at} opens a listing`).toMatch(/\/activity\//);
      }
      expect(new Set(hits.map((h) => h.href)).size, 'every part of the card opens the same listing').toBe(1);

      // And a real tap on the middle does open it.
      await card.click();
      await expect(page).toHaveURL(/\/activity\//, { timeout: 10_000 });
    });
  }
});
