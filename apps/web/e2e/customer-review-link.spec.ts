/**
 * E2E — review without sign-in, from the link.
 *
 * The seed gives the customer a completed booking JDWL-E2ERVWC and the in-app
 * notification the reminder job sends for it. The notification's link is
 * /review/<ref>?t=<signed token>. Opened in a browser with no session at all
 * it must show the stars straight away, take the rating and a comment for
 * that booking only, and stop working once the review is in. A broken token,
 * or a token used on another booking, shows a plain sentence and a sign-in
 * button. Runs on chromium and the mobile projects.
 */
import { test, expect, type Browser, type BrowserContext, type Page } from '@playwright/test';

const CUSTOMER_STATE = 'e2e/.auth/customer.json';
const ANON_STATE = 'e2e/.auth/anon.json';
const LINK_REF = 'JDWL-E2ERVWC';
const OTHER_REF = 'JDWL-E2ERVWA';
const COMMENT = 'Lovely evening, the crew was kind.';

/** The seeded notification link, read the way the customer would see it. */
async function seededLink(browser: Browser): Promise<string | null> {
  const ctx = await browser.newContext({ storageState: CUSTOMER_STATE });
  const page = await ctx.newPage();
  await page.goto('/', { waitUntil: 'domcontentloaded' });
  const link = await page.evaluate(async (ref) => {
    for (let p = 1; p <= 5; p += 1) {
      const r = await fetch(`/api/notifications?page=${p}&limit=50`, { credentials: 'include' });
      if (!r.ok) return null;
      const d = await r.json().catch(() => null);
      const rows: Array<{ link?: string | null }> = d?.data ?? [];
      const hit = rows.find((n) => typeof n.link === 'string' && n.link.startsWith(`/review/${ref}?t=`));
      if (hit?.link) return hit.link;
      if (rows.length < 50) return null;
    }
    return null;
  }, LINK_REF);
  await ctx.close();
  return link;
}

/** A browser with no session (consent already answered, so no banner in the way). */
async function signedOut(browser: Browser): Promise<{ ctx: BrowserContext; page: Page }> {
  const ctx = await browser.newContext({ storageState: ANON_STATE });
  const page = await ctx.newPage();
  return { ctx, page };
}

test.describe('Review link without sign-in', () => {
  test('the notification link opens the stars with no session, takes a rating and a comment, then works only once', async ({ browser }) => {
    const link = await seededLink(browser);
    test.skip(!link, 'no signed review link in the seed (signing secret not set)');

    const { ctx, page } = await signedOut(browser);
    await page.goto(link!, { waitUntil: 'domcontentloaded' });

    // Straight to the form: no trip to the sign-in page.
    const card = page.getByTestId('review-form-card');
    await expect(card).toBeVisible({ timeout: 30_000 });
    await expect(card).toContainText(LINK_REF);
    expect(page.url()).not.toContain('/login');
    // The token is taken out of the address at once.
    await expect.poll(() => page.url(), { timeout: 10_000 }).not.toContain('t=');

    // The link opens no account: this browser still has no session.
    const me = await page.evaluate(async () => (await fetch('/api/auth/me', { credentials: 'include' })).status);
    expect(me).toBe(401);

    if ((await page.getByTestId('review-thanks').count()) === 0) {
      await card.getByTestId('review-page-star-5').click();
      const box = page.getByTestId('review-comment');
      await expect(box).toBeVisible();
      await box.fill(COMMENT);
      await expect(page.getByTestId('review-comment-counter')).toContainText(`${COMMENT.length} / 500`);
      await page.getByRole('button', { name: /submit rating|إرسال التقييم/i }).click();
      await expect(page.getByTestId('review-thanks')).toBeVisible({ timeout: 15_000 });
      // The comment waits for the team; the page says so.
      await expect(page.getByTestId('review-thanks')).toContainText(/after our team has checked it|بعد أن يراجعه فريقنا/);
    }
    await expect(page.getByTestId('review-thanks')).toContainText(/Thank you|شكرًا/);
    await ctx.close();

    // Used once: the same link now only says the booking is already rated, and
    // a second rating through the API is refused.
    const again = await signedOut(browser);
    await again.page.goto(link!, { waitUntil: 'domcontentloaded' });
    await expect(again.page.getByTestId('review-thanks')).toBeVisible({ timeout: 30_000 });
    await expect(again.page.getByTestId('review-page-star-5')).toHaveCount(0);
    const token = new URL(link!, 'http://localhost').searchParams.get('t');
    const second = await again.page.evaluate(async ({ ref, t }) => {
      const r = await fetch('/api/reviews/link/submit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ref, token: t, rating: 1 }),
      });
      return { status: r.status, body: await r.json().catch(() => null) };
    }, { ref: LINK_REF, t: token });
    expect(second.status).toBe(409);
    expect(second.body?.errorCode).toBe('REVIEW.ALREADY_REVIEWED');
    await again.ctx.close();
  });

  test('a token made for another booking, or a damaged one, shows a sentence and a sign-in button', async ({ browser }) => {
    const link = await seededLink(browser);
    test.skip(!link, 'no signed review link in the seed (signing secret not set)');
    const token = new URL(link!, 'http://localhost').searchParams.get('t')!;

    const { ctx, page } = await signedOut(browser);

    // The token of booking C on booking A's page.
    await page.goto(`/review/${OTHER_REF}?t=${token}`, { waitUntil: 'domcontentloaded' });
    await expect(page.getByTestId('review-link-error')).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId('review-link-error')).toContainText(/not valid|غير صالح/);
    await expect(page.getByTestId('review-page-star-5')).toHaveCount(0);

    // A damaged token.
    await page.goto(`/review/${LINK_REF}?t=${token.slice(0, -4)}AAAA`, { waitUntil: 'domcontentloaded' });
    await expect(page.getByTestId('review-link-error')).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId('review-page-star-5')).toHaveCount(0);

    // The button leads to sign-in and comes back to the same booking, without the token.
    await page.getByTestId('review-link-signin').click();
    await expect(page).toHaveURL(new RegExp(`/login\\?callbackUrl=%2Freview%2F${LINK_REF}$`), { timeout: 30_000 });
    await ctx.close();
  });
});
