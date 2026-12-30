/**
 * The floating WhatsApp button and a page's own bottom bar.
 *
 * On Arabic listing pages the button sat on top of the "احجز الآن" button: it
 * was hidden on listing pages by comparing the path with `/activity/`, and the
 * Arabic address is `/ar/activity/...`. The button is no longer hidden there;
 * it is placed with `.jadwal-float-bottom`, which lifts it above any bar that
 * publishes its height. These tests pin both halves: the class is on the
 * button on every page and in both languages, and the path check that remains
 * (the Red Sea page) reads the address without its /ar prefix.
 */
import { render, screen } from '@testing-library/react';

let lang = 'en';
jest.mock('react-i18next', () => ({ // stands in for the i18n hook
  useTranslation: () => ({
    t: (key: string) => key,
    i18n: { language: lang, dir: () => (lang === 'ar' ? 'rtl' : 'ltr') },
  }),
}));

import { WhatsAppFloat } from '@/components/whatsapp-float';
import { __mock as navigation } from '../__mocks__/next-navigation';

function button(): HTMLElement {
  return screen.getByRole('link', { name: lang === 'ar' ? /واتساب/ : /WhatsApp/ });
}

afterEach(() => {
  lang = 'en';
  navigation.pathname = '/';
});

describe('WhatsAppFloat', () => {
  it.each([
    ['en', '/'],
    ['en', '/activity/north-villa'],
    ['ar', '/ar/activity/north-villa'],
    ['ar', '/ar/explore'],
    ['en', '/bookings'],
  ])('is shown and lifted above a bottom bar (%s %s)', (language, path) => {
    lang = language;
    navigation.pathname = path;
    render(<WhatsAppFloat />);
    const link = button();
    expect(link.className).toContain('jadwal-float-bottom');
    // Shown at every width: no `hidden` class without a breakpoint.
    expect(link.className.split(/\s+/)).not.toContain('hidden');
    // The logical side: right in English, left in Arabic.
    expect(link.className).toContain('inset-e-4');
    // A fixed pixel offset would ignore the bar and the home indicator.
    expect(link.className).not.toMatch(/(^|\s)bottom-/);
  });

  it.each([
    ['en', '/redsea'],
    ['ar', '/ar/redsea'],
  ])('gives way to the Red Sea page\'s own WhatsApp bar on phones (%s %s)', (language, path) => {
    lang = language;
    navigation.pathname = path;
    render(<WhatsAppFloat />);
    const classes = button().className.split(/\s+/);
    expect(classes).toContain('hidden');
    expect(classes).toContain('sm:grid');
  });

  it('is at least 44 px to tap and opens WhatsApp in a new tab', () => {
    render(<WhatsAppFloat />);
    const link = button();
    expect(link.className).toContain('h-12');
    expect(link.className).toContain('w-12');
    expect(link).toHaveAttribute('href', expect.stringContaining('wa.me'));
    expect(link).toHaveAttribute('target', '_blank');
    expect(link).toHaveAttribute('rel', 'noopener noreferrer');
  });

  it('speaks the page language', () => {
    lang = 'ar';
    navigation.pathname = '/ar';
    render(<WhatsAppFloat />);
    expect(button()).toHaveAttribute('aria-label', 'تواصل معنا على واتساب');
  });
});
