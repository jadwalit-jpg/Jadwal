/**
 * E2E — Admin → Reviews: pending comments.
 *
 * The seed gives the listing e2e-activity a 4-star review by a second
 * customer (Sara Mohammed) whose comment waits for a decision and holds a
 * phone number. The comment must be counted and flagged in "Pending
 * comments", must not be on the listing until Approve, must be on it after
 * Approve, and must be gone again after Hide. The stars count the whole time.
 *
 * Safe to run again in the same database: the steps start from whatever
 * state the comment was left in.
 */
import { test, expect, type Locator, type Page } from '@playwright/test';

const ADMIN_STATE = 'e2e/.auth/admin.json';
const SLUG = 'e2e-activity';
const COMMENT = 'Great trip, the crew was kind. Call me on 5551 2345 for photos.';
const PUBLIC_NAME = 'Sara M.';

interface PublicReview {
  rating: number;
  text: string | null;
  customer: { displayName: string } & Record<string, unknown>;
}
interface PublicListing {
  reviewCount: number;
  avgRating: number | null;
  reviews: PublicReview[];
}

/** The listing as any visitor's browser gets it. */
async function publicListing(page: Page): Promise<PublicListing> {
  const res = await page.request.get(`/api/catalog/activities/${SLUG}`, { headers: { 'cache-control': 'no-cache' } });
  expect(res.ok()).toBe(true);
  return (await res.json()) as PublicListing;
}

function saraOn(listing: PublicListing): PublicReview | undefined {
  return listing.reviews.find((r) => r.customer?.displayName === PUBLIC_NAME);
}

/** The comment's row in the admin table, whatever the filter. */
function rowOf(page: Page): Locator {
  return page.locator('tbody tr').filter({ hasText: COMMENT });
}

async function statusOf(row: Locator): Promise<string | null> {
  return row.getByTestId('review-comment-status').getAttribute('data-status');
}

test.describe('Admin reviews: pending comments', () => {
  test.use({ storageState: ADMIN_STATE });

  test('a pending comment is counted and flagged, shows on the listing only after Approve, and is gone after Hide', async ({ page }) => {
    const start = await publicListing(page);
    const startCount = start.reviewCount;
    const startAvg = start.avgRating;
    // The stars and the short name are public from the start; the full name never is.
    expect(saraOn(start)?.rating).toBe(4);
    expect(JSON.stringify(start.reviews)).not.toContain('Mohammed');

    await page.goto('/admin/reviews', { waitUntil: 'domcontentloaded' });
    await expect(page.getByTestId('reviews-filter-pending')).toBeVisible({ timeout: 30_000 });
    await page.getByPlaceholder(/search/i).fill('Call me on 5551');
    const row = rowOf(page);
    await expect(row).toHaveCount(1, { timeout: 30_000 });

    // The comment is plain text: never a link, even with a phone number in it.
    await expect(row.getByTestId('review-comment-text')).toHaveText(COMMENT);
    await expect(row.getByTestId('review-comment-text').locator('a')).toHaveCount(0);
    await expect(row.getByTestId('review-comment-flags').locator('[data-flag="phone"]')).toHaveCount(1);

    if ((await statusOf(row)) === 'PENDING') {
      // Waiting: not on the listing, counted on the filter, listed under it.
      expect(saraOn(start)?.text ?? null).toBeNull();
      const count = Number((await page.getByTestId('reviews-pending-count').textContent())?.trim());
      expect(count).toBeGreaterThanOrEqual(1);

      await page.getByTestId('reviews-filter-pending').click();
      await expect(page.getByTestId('reviews-filter-pending')).toHaveAttribute('aria-pressed', 'true');
      await expect(row).toHaveCount(1, { timeout: 15_000 });
      await expect(row.getByTestId('review-comment-approve')).toBeVisible();
      await expect(row.getByTestId('review-comment-hide')).toBeVisible();

      await page.getByTestId('reviews-filter-all').click();
      await expect(row).toHaveCount(1, { timeout: 15_000 });
    }

    // Approve: the comment is on the listing, under the short name.
    if ((await statusOf(row)) !== 'APPROVED') {
      await row.getByTestId('review-comment-approve').click();
    }
    await expect(row.getByTestId('review-comment-status')).toHaveAttribute('data-status', 'APPROVED', { timeout: 15_000 });
    await expect(row.getByTestId('review-comment-approve')).toHaveCount(0);
    const approved = await publicListing(page);
    expect(saraOn(approved)?.text).toBe(COMMENT);
    expect(approved.reviewCount).toBe(startCount);

    // An approved comment no longer waits.
    await page.getByTestId('reviews-filter-pending').click();
    await expect(page.getByTestId('reviews-filter-pending')).toHaveAttribute('aria-pressed', 'true');
    await expect(row).toHaveCount(0, { timeout: 15_000 });
    await page.getByTestId('reviews-filter-all').click();
    await expect(row).toHaveCount(1, { timeout: 15_000 });

    // Hide: the comment is gone from the listing; the stars still count.
    await row.getByTestId('review-comment-hide').click();
    await expect(row.getByTestId('review-comment-status')).toHaveAttribute('data-status', 'HIDDEN', { timeout: 15_000 });
    await expect(row.getByTestId('review-comment-hide')).toHaveCount(0);
    const hidden = await publicListing(page);
    expect(saraOn(hidden)?.text ?? null).toBeNull();
    expect(saraOn(hidden)?.rating).toBe(4);
    expect(hidden.reviewCount).toBe(startCount);
    expect(hidden.avgRating).toBe(startAvg);
  });
});
