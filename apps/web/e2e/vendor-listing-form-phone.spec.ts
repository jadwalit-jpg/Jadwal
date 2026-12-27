/**
 * E2E — the vendor edit form's Pricing step on a phone (390 px wide).
 *
 * The Pricing Preview used to sit in a third column beside the price and
 * capacity inputs, squeezed to ~80 px so labels and values ran together
 * ("QAR70", "Capacity120"). On a phone it now sits below the inputs at full
 * width, and nothing on the page is wider than the screen.
 */
import { test, expect, type Page } from '@playwright/test';
import { vendorSlugFromMe } from './_fixtures/auth';

const VENDOR_STATE = 'e2e/.auth/vendor.json';
const ACTIVITY_SLUG = 'e2e-activity';

async function widerThanScreen(page: Page) {
  return page.evaluate(() => {
    const W = document.documentElement.clientWidth;
    const out: string[] = [];
    if (document.documentElement.scrollWidth > W) out.push(`page scrollWidth ${document.documentElement.scrollWidth} > ${W}`);
    // <main> clips sideways overflow, so also check nothing inside it is wider than it.
    const main = document.querySelector('main');
    if (main && main.scrollWidth > main.clientWidth + 1) out.push(`main scrollWidth ${main.scrollWidth} > ${main.clientWidth}`);
    for (const el of Array.from(document.querySelectorAll('main *'))) {
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) continue;
      if (r.right > W + 1 || r.left < -1) {
        out.push(`${el.tagName.toLowerCase()} [${Math.round(r.left)}..${Math.round(r.right)}] "${(el.textContent || '').trim().slice(0, 30)}"`);
      }
    }
    return out.slice(0, 5);
  });
}

test.describe('Vendor listing form on a phone', () => {
  test.use({ storageState: VENDOR_STATE, viewport: { width: 390, height: 844 } });

  for (const lang of ['en', 'ar'] as const) {
    test(`Pricing step (${lang}): preview below the inputs, nothing wider than the screen`, async ({ page, context }) => {
      const slug = await vendorSlugFromMe(page);
      const base = new URL(page.url());
      await context.addCookies([{ name: 'jadwal_lang', value: lang, domain: base.hostname, path: '/' }]);
      await page.goto(`/vendor/${slug}/activities/${ACTIVITY_SLUG}`);

      const pricingStep = page.getByRole('button', { name: lang === 'ar' ? /التسعير/ : /Pricing/ }).first();
      await expect(pricingStep).toBeVisible({ timeout: 30_000 });
      // The steps show once the listing has loaded (a skeleton before that).
      await pricingStep.click();

      const capacity = page.getByTestId('activity-field-capacity');
      await expect(capacity).toHaveValue(/^\d+$/, { timeout: 30_000 });
      await expect(page.getByText(lang === 'ar' ? 'السعة الإجمالية (ضيوف)' : 'Total capacity (guests)')).toBeVisible();

      const previewTitle = page.getByText(lang === 'ar' ? /معاينة التسعير/ : /Pricing Preview/).first();
      await expect(previewTitle).toBeVisible();
      const preview = previewTitle.locator('xpath=..');

      const inputs = await capacity.boundingBox();
      const price = await page.locator('input[type=number]').first().boundingBox();
      const box = await preview.boundingBox();
      expect(inputs && price && box).toBeTruthy();
      // Below both inputs, not beside them.
      expect(box!.y).toBeGreaterThanOrEqual(inputs!.y + inputs!.height);
      expect(box!.y).toBeGreaterThanOrEqual(price!.y + price!.height);
      // Full width of the card: at least as wide as the inputs above it.
      expect(box!.width).toBeGreaterThanOrEqual(inputs!.width - 1);

      expect(await widerThanScreen(page)).toEqual([]);
    });
  }
});
