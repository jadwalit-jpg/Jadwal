/**
 * E2E: the details block of a landing page (paragraph, comparison table,
 * labelled lines, links) in a real browser, in English and Arabic.
 *
 * The unit tests run without CSS, so they cannot see what this checks: on a
 * phone the table rows are shown as cards and nothing is wider than the
 * screen, on a tablet no word is cut in the middle to squeeze a column, and
 * the Arabic page runs right to left.
 *
 * The block is page text from lib/seo-landings.ts, so it is on the page
 * whatever listings the database has.
 */

import { test, expect, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

const BLOCK = '[data-testid="landing-details"]';

const BOAT_PAGES = [
  { path: '/doha-boat-tour', dir: 'ltr', faq: 'Frequently asked questions' },
  { path: '/ar/doha-boat-tour', dir: 'rtl', faq: 'الأسئلة الشائعة' },
] as const;

/** What a person would notice: sideways scroll, text past the screen edge, a word cut in the middle. */
async function measure(page: Page) {
  return page.evaluate((sel) => {
    const de = document.documentElement;
    const block = document.querySelector(sel)!;
    const shown = (el: Element) => {
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0 && getComputedStyle(el).display !== 'none';
    };
    const pastTheEdge = [...block.querySelectorAll('*')].filter((el) => {
      const r = el.getBoundingClientRect();
      return shown(el) && (r.right > de.clientWidth + 1 || r.left < -1);
    }).length;

    // A word is cut when it is wider than the cell it sits in.
    const cutWords: string[] = [];
    for (const cell of block.querySelectorAll('th, td')) {
      if (!shown(cell)) continue;
      const cs = getComputedStyle(cell);
      const room = cell.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
      const probe = document.createElement('span');
      probe.style.cssText = `position:absolute;visibility:hidden;white-space:nowrap;font:${cs.font}`;
      document.body.appendChild(probe);
      for (const word of (cell.textContent ?? '').split(/\s+/)) {
        probe.textContent = word;
        if (probe.getBoundingClientRect().width > room + 1) cutWords.push(word);
      }
      probe.remove();
    }

    const table = block.querySelector('table')!;
    const firstCell = block.querySelector('tbody td')!;
    const links = [...block.querySelectorAll('a')];
    return {
      dir: de.dir,
      sidewaysScroll: de.scrollWidth > de.clientWidth + 1,
      pastTheEdge,
      cutWords,
      tableFitsItsBox: table.getBoundingClientRect().width <= table.parentElement!.clientWidth + 1,
      cellDisplay: getComputedStyle(firstCell).display,
      cellLabel: getComputedStyle(firstCell, '::before').content,
      firstColumn: firstCell.getAttribute('data-label'),
      smallestLink: Math.min(...links.map((a) => a.getBoundingClientRect().height)),
      hrefs: links.map((a) => a.getAttribute('href') ?? ''),
    };
  }, BLOCK);
}

for (const { path, dir, faq } of BOAT_PAGES) {
  test.describe(`landing details block on ${path}`, () => {
    test('phone: each row is a card with the column names, and nothing is wider than the screen', async ({ page }) => {
      await page.setViewportSize({ width: 390, height: 844 });
      await page.goto(path);
      const block = page.locator(BLOCK);
      await expect(block).toBeVisible();
      await expect(page.locator('html')).toHaveAttribute('dir', dir);

      // Under the cards' section and above the FAQ.
      const faqHeading = page.getByRole('heading', { name: faq });
      await expect(faqHeading).toBeVisible();
      const blockBox = (await block.boundingBox())!;
      const faqBox = (await faqHeading.boundingBox())!;
      const h1Box = (await page.getByRole('heading', { level: 1 }).boundingBox())!;
      expect(blockBox.y).toBeGreaterThan(h1Box.y);
      expect(blockBox.y + blockBox.height).toBeLessThanOrEqual(faqBox.y + 1);

      const m = await measure(page);
      expect(m.dir).toBe(dir);
      expect(m.sidewaysScroll).toBe(false);
      expect(m.pastTheEdge).toBe(0);
      expect(m.cutWords).toEqual([]);
      // The header row is hidden and each value carries its column name.
      await expect(block.locator('thead')).toBeHidden();
      expect(m.cellDisplay).toBe('grid');
      expect(m.cellLabel).toBe(`"${m.firstColumn}"`);
      expect(m.smallestLink).toBeGreaterThanOrEqual(44);
      // Arabic pages link to the Arabic pages.
      for (const href of m.hrefs) expect(href.startsWith('/ar/')).toBe(dir === 'rtl');

      const axe = await new AxeBuilder({ page })
        .include(BLOCK)
        .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
        .disableRules(['color-contrast'])
        .analyze();
      expect(axe.violations.map((v) => `${v.id}: ${v.help}`)).toEqual([]);
    });

    test('desktop: a table with a header row, 13 boats and 5 columns', async ({ page }) => {
      await page.setViewportSize({ width: 1280, height: 900 });
      await page.goto(path);
      const table = page.locator(BLOCK).getByRole('table');
      await expect(table).toBeVisible();
      await expect(table.getByRole('columnheader')).toHaveCount(5);
      await expect(table.getByRole('rowheader')).toHaveCount(13);
      await expect(table.locator('thead')).toBeVisible();

      const m = await measure(page);
      expect(m.sidewaysScroll).toBe(false);
      expect(m.pastTheEdge).toBe(0);
      expect(m.cutWords).toEqual([]);
      expect(m.tableFitsItsBox).toBe(true);
      expect(m.cellDisplay).toBe('table-cell');
      expect(m.cellLabel).toBe('none');

      const axe = await new AxeBuilder({ page })
        .include(BLOCK)
        .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
        .disableRules(['color-contrast'])
        .analyze();
      expect(axe.violations.map((v) => `${v.id}: ${v.help}`)).toEqual([]);
    });
  });
}

// The desert table has the longest cells. Just past the phone layout (640px,
// a small phone held sideways) is where a column is tightest.
for (const path of ['/desert-safari-qatar', '/ar/desert-safari-qatar']) {
  test(`${path} at 640px: the table keeps every word whole and stays inside the page`, async ({ page }) => {
    await page.setViewportSize({ width: 640, height: 900 });
    await page.goto(path);
    await expect(page.locator(BLOCK).getByRole('table')).toBeVisible();
    const m = await measure(page);
    expect(m.cellDisplay).toBe('table-cell');
    expect(m.cutWords).toEqual([]);
    expect(m.sidewaysScroll).toBe(false);
  });
}

test('a landing page without details has no details block', async ({ page }) => {
  await page.goto('/yacht-rental-qatar');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await expect(page.locator(BLOCK)).toHaveCount(0);
});
