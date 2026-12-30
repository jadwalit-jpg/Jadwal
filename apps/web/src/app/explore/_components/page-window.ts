/**
 * Which page-number buttons a phone has room for.
 *
 * The pagination row shows up to 7 numbers plus the two arrows. At 44px each
 * (the size a thumb needs) that row is wider than a phone, so the numbers
 * furthest from the current page are hidden there: 5 stay below 640px and 3
 * below 390px. They are hidden with CSS classes, not by rendering fewer, so
 * the server and the first client render stay the same.
 */

/** True when `pageNum` is one of the `size` numbers kept around `page`. */
export function inPageWindow(
  pageNum: number,
  page: number,
  totalPages: number,
  size: 3 | 5,
): boolean {
  const before = (size - 1) / 2;
  // Centred on the current page, pushed back inside 1..totalPages at the ends.
  const start = Math.max(1, Math.min(page - before, totalPages - size + 1));
  return pageNum >= start && pageNum < start + size;
}

/** The class that hides a page number on the phone widths with no room for it. */
export function phonePageClass(pageNum: number, page: number, totalPages: number): string {
  if (!inPageWindow(pageNum, page, totalPages, 5)) return 'max-sm:hidden';
  if (!inPageWindow(pageNum, page, totalPages, 3)) return 'max-[389px]:hidden';
  return '';
}
