/**
 * E2E — My Bookings: "Rate your trip".
 *
 * The seed gives the customer finished bookings in both states: JDWL-E2ERVWA
 * was never rated (no spec rates it), and JDWL-E2ECMP is on the listing the
 * customer's seeded 5-star review is for. A finished, unrated booking shows
 * the "Rate your trip" button, which opens the review page for that booking.
 * A rated one shows "You rated it 5 stars" and no button. A booking that is
 * not finished shows neither. Runs on chromium and the mobile projects.
 */
import { test, expect, type Locator, type Page } from '@playwright/test';

const CUSTOMER_STATE = 'e2e/.auth/customer.json';
const UNRATED_REF = 'JDWL-E2ERVWA';
const RATED_REF = 'JDWL-E2ECMP';

/** One booking's card on My Bookings, found by its reference. */
function cardOf(page: Page, ref: string): Locator {
  return page.locator('article').filter({ hasText: `#${ref}` });
}

/** What the server says about the customer's finished bookings, keyed by booking id. */
async function reviewStatus(page: Page): Promise<Record<string, { canRate: boolean; rating: number | null }>> {
  return page.evaluate(async () => {
    const r = await fetch('/api/customer/review-status', { credentials: 'include' });
    const d = await r.json().catch(() => null);
    const out: Record<string, { canRate: boolean; rating: number | null }> = {};
    for (const item of d?.items ?? []) out[item.bookingId] = { canRate: item.canRate, rating: item.rating };
    return out;
  });
}

test.describe('My Bookings: rate your trip', () => {
  test.use({ storageState: CUSTOMER_STATE });

  test('a finished, unrated booking has the button and it opens the review page for that booking', async ({ page }) => {
    await page.goto('/bookings', { waitUntil: 'domcontentloaded' });
    await page.getByRole('button', { name: /^(Completed|مكتمل)/ }).first().click();

    const card = cardOf(page, UNRATED_REF);
    await expect(card).toBeVisible({ timeout: 30_000 });
    const button = card.getByTestId('booking-rate-button');
    await expect(button).toBeVisible({ timeout: 15_000 });
    await expect(button).toHaveText(/Rate your trip|قيّم رحلتك/);
    await expect(card.getByTestId('booking-rated')).toHaveCount(0);

    // Easy to tap on a phone.
    const box = await button.boundingBox();
    expect(box!.height).toBeGreaterThanOrEqual(44);

    // The button goes to the review page, not to the booking's own page.
    await button.click();
    await expect(page).toHaveURL(new RegExp(`/review/${UNRATED_REF}$`), { timeout: 30_000 });
    const form = page.getByTestId('review-form-card');
    await expect(form).toBeVisible({ timeout: 30_000 });
    await expect(form).toContainText(UNRATED_REF);
    await expect(form.getByTestId('review-page-star-5')).toBeVisible();
  });

  test('a rated booking shows the stars given and no button', async ({ page }) => {
    await page.goto('/bookings', { waitUntil: 'domcontentloaded' });
    await page.getByRole('button', { name: /^(Completed|مكتمل)/ }).first().click();

    const card = cardOf(page, RATED_REF);
    await expect(card).toBeVisible({ timeout: 30_000 });
    const rated = card.getByTestId('booking-rated');
    await expect(rated).toBeVisible({ timeout: 15_000 });
    await expect(rated).toHaveText(/You rated it \d stars?|قيّمتها/);
    await expect(card.getByTestId('booking-rate-button')).toHaveCount(0);
  });

  test('every card matches the server: the button only on finished, unrated bookings', async ({ page }) => {
    await page.goto('/bookings', { waitUntil: 'domcontentloaded' });
    await expect(page.locator('article').first()).toBeVisible({ timeout: 30_000 });

    const status = await reviewStatus(page);
    const firstPage = await page.evaluate(async () => {
      const r = await fetch('/api/bookings/my?page=1&limit=10', { credentials: 'include' });
      const d = await r.json().catch(() => null);
      return ((d?.data ?? []) as Array<{ id: string; ref: string; status: string }>).map((b) => ({
        id: b.id,
        ref: b.ref,
        status: b.status,
      }));
    });
    expect(firstPage.length).toBeGreaterThan(0);

    // The review lines arrive a moment after the cards; wait for the answer to be on screen.
    const expectsAny = firstPage.some((b) => status[b.id]?.canRate || status[b.id]?.rating != null);
    if (expectsAny) {
      await expect(page.locator('[data-testid="booking-rate-button"], [data-testid="booking-rated"]').first())
        .toBeVisible({ timeout: 15_000 });
    } else {
      await page.waitForTimeout(2000);
    }

    for (const b of firstPage) {
      const card = cardOf(page, b.ref);
      if ((await card.count()) === 0) continue;
      const s = status[b.id];
      const wantsRated = b.status === 'COMPLETED' && s?.rating != null;
      const wantsButton = b.status === 'COMPLETED' && !wantsRated && !!s?.canRate;
      await expect(card.getByTestId('booking-rated'), `rated line on ${b.ref} (${b.status})`).toHaveCount(wantsRated ? 1 : 0);
      await expect(card.getByTestId('booking-rate-button'), `rate button on ${b.ref} (${b.status})`).toHaveCount(wantsButton ? 1 : 0);
    }

    // A booking that is not finished never has either.
    const unfinished = firstPage.filter((b) => b.status !== 'COMPLETED');
    for (const b of unfinished) {
      expect(status[b.id]).toBeUndefined();
    }
  });
});
