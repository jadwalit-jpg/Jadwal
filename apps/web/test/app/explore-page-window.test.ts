import { inPageWindow, phonePageClass } from '@/app/explore/_components/page-window';

/**
 * Explore pagination on phones. The row renders up to 7 page numbers; at 44px
 * each plus the two arrows that is wider than a phone, so the numbers furthest
 * from the current page get a class that hides them below 640px (5 stay) and
 * below 390px (3 stay).
 */

/** The page numbers the explore page renders (same rule as explore-client.tsx). */
function rendered(page: number, totalPages: number): number[] {
  return Array.from({ length: Math.min(totalPages, 7) }, (_, i) => {
    if (totalPages <= 7) return i + 1;
    if (page <= 4) return i + 1;
    if (page >= totalPages - 3) return totalPages - 6 + i;
    return page - 3 + i;
  });
}

const kept = (page: number, totalPages: number, size: 3 | 5) =>
  rendered(page, totalPages).filter((n) => inPageWindow(n, page, totalPages, size));

describe('explore pagination: which page numbers a phone shows', () => {
  it('keeps every number when there are few pages', () => {
    expect(kept(1, 3, 5)).toEqual([1, 2, 3]);
    expect(kept(2, 3, 3)).toEqual([1, 2, 3]);
    expect(kept(1, 1, 3)).toEqual([1]);
  });

  it('centres the window on the current page', () => {
    expect(kept(6, 20, 5)).toEqual([4, 5, 6, 7, 8]);
    expect(kept(6, 20, 3)).toEqual([5, 6, 7]);
  });

  it('pushes the window back inside the range at both ends', () => {
    expect(kept(1, 20, 5)).toEqual([1, 2, 3, 4, 5]);
    expect(kept(1, 20, 3)).toEqual([1, 2, 3]);
    expect(kept(20, 20, 5)).toEqual([16, 17, 18, 19, 20]);
    expect(kept(20, 20, 3)).toEqual([18, 19, 20]);
    expect(kept(19, 20, 3)).toEqual([18, 19, 20]);
  });

  it('always keeps the current page, and exactly 5 and 3 numbers when there are enough pages', () => {
    for (const totalPages of [6, 7, 8, 12, 40]) {
      for (let page = 1; page <= totalPages; page++) {
        const five = kept(page, totalPages, 5);
        const three = kept(page, totalPages, 3);
        expect(five).toContain(page);
        expect(three).toContain(page);
        expect(five).toHaveLength(5);
        expect(three).toHaveLength(3);
      }
    }
  });

  it('gives the class that hides a number at the widths with no room for it', () => {
    // Page 6 of 20 renders 3..9.
    expect(phonePageClass(6, 6, 20)).toBe('');
    expect(phonePageClass(5, 6, 20)).toBe('');
    expect(phonePageClass(4, 6, 20)).toBe('max-[389px]:hidden');
    expect(phonePageClass(8, 6, 20)).toBe('max-[389px]:hidden');
    expect(phonePageClass(3, 6, 20)).toBe('max-sm:hidden');
    expect(phonePageClass(9, 6, 20)).toBe('max-sm:hidden');
  });
});
