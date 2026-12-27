/**
 * E2E — hotels setup (Hotels PR 1): the admin screens, the vendor editor and
 * the wall between hotels and activities.
 *
 * 1. An admin adds a hotel for the seeded vendor on /admin/hotels/new, lands in
 *    the editor, sets the stars, the descriptions and the address, adds a room
 *    type with a refundable price, approves it and puts the hotel live. The
 *    hotels list shows it as Live. The live hotel is then looked for where
 *    activities are shown: it is not in the admin activities list, and the
 *    public activity page (/activity/<slug>) answers its slug like a slug
 *    nobody has.
 * 2. The vendor has Hotels in the sidebar, opens the hotel in the vendor
 *    editor, changes the English description and still has it after a reload.
 *    The vendor editor has no commission box and no star picker.
 *
 * Each test adds its own hotel, named with a timestamp. So the two tests do not
 * depend on each other, on their order or on the shard they land in, and the
 * file is safe to run again in a database that already has hotels. No route
 * removes a hotel: every run leaves its hotels in the seeded vendor's account.
 *
 * No photo is uploaded. The cover photo a hotel needs to go live is set
 * through the admin API as a path. The Stays switch is not touched.
 */
import { test, expect, type APIRequestContext, type Browser, type Response } from '@playwright/test';

const ADMIN_STATE = 'e2e/.auth/admin.json';
const VENDOR_STATE = 'e2e/.auth/vendor.json';
const ANON_STATE = 'e2e/.auth/anon.json';
const API_BASE = process.env.E2E_API_URL || 'http://localhost:4000/api';

// A path on this site, the form the upload endpoint may return. Nothing is
// stored behind it; the photo itself is not part of this spec.
const COVER_PHOTO = '/uploads/activities/e2e-hotel-cover.webp';
const ROOM_NAME = 'E2E Deluxe King';
const HOTEL_URL = /\/admin\/hotels\/[0-9a-f-]{36}$/;

interface VendorSession {
  email: string;
  vendor: { id: string; slug: string; countryId: string };
}
interface City {
  id: string;
  nameEn: string;
  countryId: string;
}

/**
 * Matches the API's answer to one call the page makes. By method and path, so
 * it holds wherever the browser reaches the API (directly, or through /api).
 */
function answers(method: string, path: string) {
  return (r: Response) => r.request().method() === method && new URL(r.url()).pathname.endsWith(path);
}

/**
 * The seeded vendor as its own session names it, and a city of its country:
 * what "New hotel" asks for. Read from the two sessions auth.setup saved, so
 * no id, email or city name is written in this file.
 */
async function vendorAndCity(browser: Browser, admin: APIRequestContext) {
  const ctx = await browser.newContext({ storageState: VENDOR_STATE });
  const me = await ctx.request.get(`${API_BASE}/auth/me`);
  expect(me.ok(), 'the saved vendor session is still valid').toBe(true);
  const { email, vendor } = (await me.json()) as VendorSession;
  await ctx.close();

  const res = await admin.get(`${API_BASE}/admin/settings/cities`);
  expect(res.ok(), 'the saved admin session is still valid').toBe(true);
  const city = ((await res.json()) as City[]).find((c) => c.countryId === vendor.countryId);
  expect(city, "a city in the vendor's country").toBeTruthy();
  return { email, vendor, city: city! };
}

test.describe('Hotels setup: admin', () => {
  test.use({ storageState: ADMIN_STATE });

  test('an admin adds a hotel, fills it in, approves a room type and puts it live; the live hotel is not an activity', async ({ page, browser }) => {
    const stamp = Date.now();
    const name = `E2E Hotel ${stamp}`;
    const { email, city } = await vendorAndCity(browser, page.request);
    const save = page.getByRole('button', { name: 'Save', exact: true });

    // ── NEW HOTEL: the vendor, both names and the city.
    await page.goto('/admin/hotels/new', { waitUntil: 'domcontentloaded' });
    await page.getByLabel('Search vendors').fill(email);
    await page.getByRole('list', { name: 'Approved vendors' }).getByRole('button', { name: email }).click();
    await page.getByLabel('Hotel name (English)').fill(name);
    await page.getByLabel('Hotel name (Arabic)').fill(`فندق تجريبي ${stamp}`);
    await page.getByRole('button', { name: 'Choose a city', exact: true }).click();
    await page.getByRole('button', { name: city.nameEn, exact: true }).click();
    await page.getByRole('button', { name: 'Add hotel' }).click();

    // ── EDITOR: "Add hotel" leads straight to it.
    await expect(page).toHaveURL(HOTEL_URL, { timeout: 30_000 });
    const hotelId = new URL(page.url()).pathname.split('/').pop()!;
    const hotelPath = `/admin/hotels/${hotelId}`;
    await expect(page.getByRole('heading', { level: 1, name })).toBeVisible({ timeout: 30_000 });
    await expect(page.getByText('Waiting for approval').first()).toBeVisible();

    // The cover photo, without an upload. The next save on the page answers
    // with the whole hotel, so the page learns about it then.
    const cover = await page.request.patch(`${API_BASE}${hotelPath}`, { data: { coverImage: COVER_PHOTO } });
    expect(cover.ok(), `cover photo through the API: ${cover.status()}`).toBe(true);

    // Stars and the texts a hotel needs before it can go live.
    const fourStars = page.getByRole('group', { name: 'Star rating', exact: true }).getByRole('button', { name: '4', exact: true });
    await fourStars.click();
    await expect(fourStars).toHaveAttribute('aria-pressed', 'true');
    await page.getByRole('group', { name: 'Description (English)', exact: true }).getByRole('textbox').fill('A quiet hotel by the sea, made by the E2E suite.');
    await page.getByRole('group', { name: 'Description (Arabic)', exact: true }).getByRole('textbox').fill('فندق هادئ على البحر.');
    await page.getByRole('group', { name: 'Address', exact: true }).getByRole('textbox').fill('12 Corniche Street, West Bay');
    const detailsSaved = page.waitForResponse(answers('PATCH', hotelPath));
    await save.click();
    expect((await detailsSaved).ok(), 'the details are saved').toBe(true);
    // The save bar goes when nothing is unsaved. Leaving before that would ask "leave without saving?".
    await expect(save).toBeHidden();

    // ── ROOM TYPE with a refundable price.
    await page.getByRole('tab', { name: /^Rooms/ }).click();
    await page.getByRole('button', { name: 'Add room type' }).click();
    await page.getByRole('group', { name: /^Room type name \(English\)/ }).getByRole('textbox').fill(ROOM_NAME);
    await page.getByRole('group', { name: /^Room type name \(Arabic\)/ }).getByRole('textbox').fill('ديلوكس كينغ');
    await page.getByRole('group', { name: /^Bed type/ }).getByRole('button').click();
    await page.getByRole('button', { name: 'King bed', exact: true }).click();
    await page.getByRole('group', { name: /^Number of rooms/ }).getByRole('textbox').fill('5');
    // The refundable rate is on in a new room type; its price box sits beside the switch.
    const refundable = page.getByRole('switch', { name: /^Refundable rate/ });
    await expect(refundable).toHaveAttribute('aria-checked', 'true');
    await refundable.locator('xpath=..').getByRole('textbox').fill('450');
    const roomSaved = page.waitForResponse(answers('POST', `${hotelPath}/room-types`));
    await save.click();
    expect((await roomSaved).ok(), 'the room type is saved').toBe(true);

    // A new room type waits for an admin. Approve it.
    const room = page.locator('section').filter({ has: page.getByRole('heading', { level: 3, name: ROOM_NAME }) });
    await expect(room.getByText('Waiting for approval')).toBeVisible({ timeout: 30_000 });
    await room.getByRole('button', { name: 'Approve', exact: true }).click();
    await expect(room.getByText('On sale', { exact: true })).toBeVisible({ timeout: 30_000 });

    // ── GO LIVE: the checklist is complete, cover photo included.
    await page.getByRole('tab', { name: 'Details' }).click();
    await expect(page.getByText('Everything needed to go live is done.')).toBeVisible({ timeout: 30_000 });
    await page.getByRole('button', { name: 'Approve and put live' }).click();
    const statusSaved = page.waitForResponse(answers('PATCH', `${hotelPath}/status`));
    await page.getByRole('dialog', { name: 'Approve this hotel and put it live?' }).getByRole('button', { name: 'Approve and put live' }).click();
    expect((await statusSaved).ok(), 'the hotel is put live').toBe(true);
    await expect(page.getByRole('button', { name: 'Take offline' })).toBeVisible();
    await expect(page.getByText('Live', { exact: true }).first()).toBeVisible();

    // ── HOTELS LIST: the new hotel is there as Live, whatever else the list holds.
    await page.goto('/admin/hotels', { waitUntil: 'domcontentloaded' });
    await page.getByLabel('Search hotels').fill(name);
    const openLink = page.getByRole('link', { name: `Open ${name}`, exact: true });
    await expect(openLink).toBeVisible({ timeout: 30_000 });
    await expect(page.locator('tr, li').filter({ has: openLink }).getByText('Live', { exact: true })).toBeVisible();

    // ── THE WALL: a live hotel is still not an activity.
    // Not in the admin activities list, searched by its own name.
    await page.goto('/admin/activities', { waitUntil: 'domcontentloaded' });
    const searched = page.waitForResponse(
      (r) => answers('GET', '/admin/activities')(r) && new URL(r.url()).searchParams.get('search') === name,
    );
    await page.getByPlaceholder(/search by activity/i).fill(name);
    expect(((await (await searched).json()) as { total: number }).total).toBe(0);
    await expect(page.getByText('No activities found.')).toBeVisible();

    // No public activity page. A visitor who is not signed in gets, for the
    // hotel's slug, what a slug nobody has gets: the "Page not found" screen.
    const saved = await page.request.get(`${API_BASE}${hotelPath}`);
    const { slug, status } = (await saved.json()) as { slug: string; status: string };
    expect(status).toBe('ACTIVE');
    const anon = await browser.newContext({ storageState: ANON_STATE });
    const visitor = await anon.newPage();
    expect((await anon.request.get(`${API_BASE}/catalog/activities/${slug}`)).status()).toBe(404);
    await visitor.goto(`/activity/${slug}`, { waitUntil: 'domcontentloaded' });
    await expect(visitor.getByRole('heading', { level: 1, name: '404' })).toBeVisible({ timeout: 30_000 });
    await expect(visitor.getByText('Page not found')).toBeVisible();
    await expect(visitor.getByText(name)).toHaveCount(0);
    // There is no page at the plural address either.
    const plural = await visitor.goto(`/activities/${slug}`, { waitUntil: 'domcontentloaded' });
    expect(plural?.status()).toBe(404);
    await anon.close();
  });
});

test.describe('Hotels setup: vendor', () => {
  test.use({ storageState: VENDOR_STATE });

  test('the vendor has Hotels in the sidebar, changes the English description and keeps it after a reload; no commission box, no star picker', async ({ page, browser }) => {
    const stamp = Date.now();
    const name = `E2E Vendor Hotel ${stamp}`;
    const description = `Changed by the vendor ${stamp}.`;

    // The hotel is added through the admin API: "New hotel" is the other test's subject.
    const admin = await browser.newContext({ storageState: ADMIN_STATE });
    const { vendor, city } = await vendorAndCity(browser, admin.request);
    const made = await admin.request.post(`${API_BASE}/admin/hotels`, {
      data: { vendorId: vendor.id, titleEn: name, titleAr: `فندق البائع ${stamp}`, cityId: city.id },
    });
    expect(made.ok(), `hotel through the admin API: ${made.status()}`).toBe(true);
    const { id: hotelId } = (await made.json()) as { id: string };
    await admin.close();
    const hotelPath = `/vendor/hotels/${hotelId}`;

    // ── SIDEBAR: a vendor with a hotel has the Hotels entry.
    await page.goto(`/vendor/${vendor.slug}/dashboard`, { waitUntil: 'domcontentloaded' });
    const hotelsLink = page.getByRole('link', { name: 'Hotels', exact: true });
    await expect(hotelsLink).toBeVisible({ timeout: 30_000 });
    await hotelsLink.click();
    await expect(page).toHaveURL(new RegExp(`/vendor/${vendor.slug}/hotels$`), { timeout: 30_000 });

    // ── EDITOR: opened from the hotel's card in the list.
    const card = page.getByRole('listitem').filter({ has: page.getByRole('heading', { name, exact: true }) });
    await expect(card).toBeVisible({ timeout: 30_000 });
    const loaded = page.waitForResponse(answers('GET', hotelPath));
    await card.getByRole('link', { name: 'Edit' }).click();
    await expect(page).toHaveURL(new RegExp(`/vendor/${vendor.slug}/hotels/${hotelId}$`), { timeout: 30_000 });
    await expect(page.getByRole('heading', { level: 1, name })).toBeVisible({ timeout: 30_000 });

    // Commission and stars are the admin's. The vendor's editor does not show
    // them, and the hotel it was sent does not carry a commission at all.
    // The status note stands where the admin has the status and commission
    // cards, so once it shows, that part of the page is drawn.
    const box = page.getByRole('group', { name: 'Description (English)', exact: true }).getByRole('textbox');
    await expect(box).toBeVisible();
    await expect(page.getByText(/waiting for AL Jadwal's approval/i)).toBeVisible();
    await expect(page.getByText(/commission/i)).toHaveCount(0);
    await expect(page.getByRole('group', { name: 'Star rating', exact: true })).toHaveCount(0);
    expect(await (await loaded).text()).not.toMatch(/commission/i);

    // ── EDIT: the English description, saved and still there after a reload.
    const save = page.getByRole('button', { name: 'Save', exact: true });
    await box.fill(description);
    const saved = page.waitForResponse(answers('PATCH', hotelPath));
    await save.click();
    expect((await saved).ok(), 'the description is saved').toBe(true);
    await expect(save).toBeHidden();

    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(box).toHaveValue(description, { timeout: 30_000 });
  });
});
