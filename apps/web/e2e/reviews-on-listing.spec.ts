/**
 * E2E — reviews on a listing page: names and comments.
 *
 * The seeded listing e2e-activity has two reviews: the test customer's, with
 * an approved comment, and one by "Sara Mohammed". The public page shows a
 * first name and a last initial ("Sara M."), never "Reviewer #…", a full
 * surname, an email or a phone number, and an approved comment sits under
 * the name and the stars. Runs on chromium and the mobile projects.
 */
import { test, expect } from '@playwright/test';

const SLUG = 'e2e-activity';
const APPROVED_COMMENT = /^Outstanding experience/;

interface PublicReview {
  rating: number;
  text: string | null;
  customer: Record<string, unknown> | null;
}

test.describe('Reviews on a listing', () => {
  test('the public listing data carries a short name and nothing else about the reviewer', async ({ request }) => {
    const res = await request.get(`/api/catalog/activities/${SLUG}`);
    expect(res.ok()).toBe(true);
    const listing = (await res.json()) as { reviews: PublicReview[] };
    expect(listing.reviews.length).toBeGreaterThanOrEqual(2);

    for (const review of listing.reviews) {
      // One field about the person: the short display name.
      expect(Object.keys(review.customer ?? {})).toEqual(['displayName']);
      const name = review.customer?.displayName;
      if (name != null) {
        expect(String(name)).not.toMatch(/Reviewer\s*#|@|\d{5,}/);
        // First name and one initial with a full stop: "Sara M."
        expect(String(name).length).toBeLessThanOrEqual(40);
      }
    }
    const names = listing.reviews.map((r) => r.customer?.displayName);
    expect(names).toContain('Sara M.');
    const raw = JSON.stringify(listing.reviews);
    expect(raw).not.toContain('Mohammed');
    expect(raw).not.toContain('jadwal-test.local');
    expect(raw).not.toMatch(/commentStatus|commentFlags|customerId|fullName|email/);
  });

  test('the page shows the short names and the approved comment under the name and stars', async ({ page }) => {
    await page.goto(`/activity/${SLUG}`, { waitUntil: 'domcontentloaded' });
    const cards = page.getByTestId('review-card');
    await expect(cards.first()).toBeVisible({ timeout: 30_000 });

    const more = page.getByTestId('reviews-show-more');
    if ((await more.count()) > 0) await more.click();

    await expect(page.getByTestId('review-card-name').filter({ hasText: 'Sara M.' }).first()).toBeVisible();
    const body = page.locator('body');
    await expect(body).not.toContainText(/Reviewer\s*#/);
    await expect(body).not.toContainText('Mohammed');

    // The approved comment is inside its own card, below the name; plain text, no link.
    const withComment = cards.filter({ has: page.getByTestId('review-card-comment').filter({ hasText: APPROVED_COMMENT }) });
    await expect(withComment).toHaveCount(1);
    const nameBox = await withComment.getByTestId('review-card-name').boundingBox();
    const commentBox = await withComment.getByTestId('review-card-comment').boundingBox();
    expect(commentBox!.y).toBeGreaterThan(nameBox!.y);
    await expect(withComment.getByTestId('review-card-comment').locator('a')).toHaveCount(0);

    // Nothing wider than the screen.
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(1);
  });
});
