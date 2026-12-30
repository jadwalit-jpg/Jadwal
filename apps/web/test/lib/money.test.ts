import { currencyLabel, formatAmount, formatMoney } from '@/lib/money';

describe('money', () => {
  it('puts the code first in English and the Arabic name last in Arabic', () => {
    expect(formatMoney(1500, 'QAR', 'en')).toBe('QAR 1,500');
    expect(formatMoney(1500, 'QAR', 'ar')).toBe('1,500 ر.ق');
    expect(formatMoney(250, 'SAR', 'ar')).toBe('250 ر.س');
    expect(formatMoney(99, 'AED', 'ar')).toBe('99 د.إ');
  });

  it('shows cents only when there are any, unless asked to always show them', () => {
    expect(formatMoney(150, 'QAR', 'en')).toBe('QAR 150');
    expect(formatMoney(150.5, 'QAR', 'en')).toBe('QAR 150.50');
    expect(formatMoney(150, 'QAR', 'en', { decimals: 'always' })).toBe('QAR 150.00');
    expect(formatMoney('150', 'QAR', 'ar', { decimals: 'always' })).toBe('150.00 ر.ق');
  });

  it('keeps Latin digits in Arabic', () => {
    expect(formatMoney(2500, 'QAR', 'ar')).toMatch(/^2,500 /);
    expect(formatAmount(1234567.8)).toBe('1,234,567.80');
  });

  it('accepts the strings the API sends and survives junk', () => {
    expect(formatMoney('2500', 'QAR', 'en')).toBe('QAR 2,500');
    expect(formatMoney(null, 'QAR', 'en')).toBe('QAR 0');
    expect(formatMoney('abc', 'QAR', 'en')).toBe('QAR 0');
  });

  it('falls back to QAR with no code and leaves unknown codes alone', () => {
    expect(currencyLabel(null, 'ar')).toBe('ر.ق');
    expect(currencyLabel(undefined, 'en')).toBe('QAR');
    expect(currencyLabel('usd', 'ar')).toBe('USD');
    expect(currencyLabel('qar', 'en')).toBe('QAR');
  });
});
