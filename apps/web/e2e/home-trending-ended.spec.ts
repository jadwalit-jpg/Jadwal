/**
 * E2E — Home page: an ended trending card is not shown to customers while
 * current cards are. Seed (apps/api/prisma/seed-e2e-data.ts): "E2E Trending
 * 01" (upcoming) and "E2E Undated Trending" are current; "E2E Ended Trending"
 * ended yesterday in Qatar time. All three are active and global, so only the
 * "ended" rule decides.
 */
import { test, expect } from '@playwright/test';

test('the home page shows current trending cards and hides an ended one', async ({ page }) => {
  await page.goto('/');
  // The trending row is below the fold in a client chunk: scroll to it.
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  const section = page.locator('#trending');
  await expect(section).toBeAttached({ timeout: 30_000 });
  await section.scrollIntoViewIfNeeded();

  await expect(section.getByText('E2E Trending 01')).toBeVisible({ timeout: 30_000 });
  await expect(section.getByText('E2E Undated Trending')).toBeVisible();
  await expect(section.getByText('E2E Ended Trending')).toHaveCount(0);
  await expect(page.getByText('E2E Ended Trending')).toHaveCount(0);
});
