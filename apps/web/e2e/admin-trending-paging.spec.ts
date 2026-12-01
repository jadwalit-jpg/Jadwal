/**
 * E2E — Admin → Trending: cards beyond the first 20 are reachable.
 *
 * Seed (apps/api/prisma/seed-e2e-data.ts): 22 upcoming "E2E Trending NN"
 * cards with ascending event dates, "E2E Undated Trending" and
 * "E2E Ended Trending" (last day was yesterday, Qatar time) → 24 cards, two
 * pages. Current cards sort first by date and undated last, then ended ones,
 * so page 2 holds cards 21 and 22, the undated card and the ended card.
 */
import { test, expect } from '@playwright/test';

const ADMIN_STATE = 'e2e/.auth/admin.json';

test.describe('Admin trending — paging, Ended label, filter and search', () => {
  test.use({ storageState: ADMIN_STATE });

  test('page 2 opens, shows the Ended label, and a card edited there stays on page 2', async ({ page }) => {
    await page.goto('/admin/trending');

    const total = page.getByTestId('trending-total');
    await expect(total).toHaveText(/^\d+ trending items$/);
    expect(Number((await total.textContent())!.match(/\d+/)![0])).toBeGreaterThanOrEqual(24);
    await expect(page.getByTestId('trending-page')).toHaveText(/^1 \/ \d+$/);
    await expect(page.getByRole('button', { name: 'Previous page' })).toBeDisabled();

    await page.getByRole('button', { name: 'Next page' }).click();
    await expect(page.getByTestId('trending-page')).toHaveText(/^2 \/ \d+$/);

    const card21 = page.getByTestId('trending-card').filter({ hasText: 'E2E Trending 21' });
    await expect(card21).toBeVisible();
    await expect(card21.getByText('Ended', { exact: true })).toHaveCount(0);
    const endedCard = page.getByTestId('trending-card').filter({ hasText: 'E2E Ended Trending' });
    await expect(endedCard).toBeVisible();
    await expect(endedCard.getByText('Ended', { exact: true })).toBeVisible();
    await expect(endedCard).toHaveAttribute('data-ended', 'true');

    // Edit a card on page 2: the save lands and the admin is still on page 2.
    await card21.getByRole('button', { name: /^edit$/i }).click();
    const stamp = `Edited on page 2 at ${Date.now()}`;
    await page.getByPlaceholder('Event description').fill(stamp);
    await page.getByRole('button', { name: 'Save Changes' }).click();
    await expect(page.getByText('Trending item updated')).toBeVisible();
    await expect(page.getByTestId('trending-page')).toHaveText(/^2 \/ \d+$/);
    await expect(page.getByTestId('trending-card').filter({ hasText: 'E2E Trending 21' }).getByText(stamp)).toBeVisible();
  });

  test('the Ended filter lists only ended cards; an Arabic search finds one card and resets to page 1', async ({ page }) => {
    await page.goto('/admin/trending');
    await expect(page.getByTestId('trending-total')).toHaveText(/trending item/);

    await page.getByRole('button', { name: 'Ended', exact: true }).click();
    const cards = page.getByTestId('trending-card');
    await expect(cards.filter({ hasText: 'E2E Ended Trending' })).toBeVisible();
    await expect(cards.filter({ hasText: 'E2E Trending 01' })).toHaveCount(0);
    for (const card of await cards.all()) {
      await expect(card).toHaveAttribute('data-ended', 'true');
    }

    await page.getByRole('button', { name: 'All', exact: true }).click();
    await page.getByRole('button', { name: 'Next page' }).click();
    await expect(page.getByTestId('trending-page')).toHaveText(/^2 \/ \d+$/);

    await page.getByLabel('Search trending items by name').fill('فعالية تجريبية 07');
    await expect(page.getByTestId('trending-total')).toHaveText('1 trending item');
    await expect(cards).toHaveCount(1);
    await expect(cards.first()).toContainText('E2E Trending 07');
    await expect(page.getByTestId('trending-page')).toHaveCount(0); // one page → no pager
  });
});
