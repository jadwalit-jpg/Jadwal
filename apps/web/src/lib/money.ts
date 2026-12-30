/**
 * Money as a customer reads it, in the page's language.
 *
 * English keeps the code in front ("QAR 1,500"); Arabic puts the Arabic
 * currency name after the number ("1,500 ر.ق"), the way the listing cards
 * already did. Before this helper most customer pages printed the Latin code
 * on Arabic pages too ("QAR 150.00" in My Bookings, "2500 QAR" on the listing).
 *
 * Display only: it formats a number it is given and never calculates one.
 * Digits stay Latin (0-9) in both languages, as everywhere else on the site.
 */

const ARABIC_CURRENCY: Record<string, string> = {
  QAR: 'ر.ق',
  SAR: 'ر.س',
  AED: 'د.إ',
  KWD: 'د.ك',
  BHD: 'د.ب',
  OMR: 'ر.ع',
};

/** The currency's short name in the page's language ("QAR" / "ر.ق"). */
export function currencyLabel(code: string | null | undefined, lang: string): string {
  const c = (code || 'QAR').toUpperCase();
  return lang === 'ar' ? (ARABIC_CURRENCY[c] ?? c) : c;
}

export interface MoneyOptions {
  /**
   * 'auto' (default): no decimals for a whole amount, two otherwise.
   * 'always': always two decimals (receipts and price breakdowns).
   */
  decimals?: 'auto' | 'always';
}

/** Just the number part, with thousands separators and Latin digits. */
export function formatAmount(amount: number | string | null | undefined, opts: MoneyOptions = {}): string {
  const n = Number(amount ?? 0);
  const safe = Number.isFinite(n) ? n : 0;
  const always = opts.decimals === 'always';
  return safe.toLocaleString('en-US', {
    minimumFractionDigits: always || safe % 1 !== 0 ? 2 : 0,
    maximumFractionDigits: 2,
  });
}

/** "QAR 1,500" in English, "1,500 ر.ق" in Arabic. */
export function formatMoney(
  amount: number | string | null | undefined,
  code: string | null | undefined,
  lang: string,
  opts: MoneyOptions = {},
): string {
  const n = formatAmount(amount, opts);
  const label = currencyLabel(code, lang);
  return lang === 'ar' ? `${n} ${label}` : `${label} ${n}`;
}
