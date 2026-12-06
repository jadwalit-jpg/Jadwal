import { localePath } from '@/lib/locale-path';

describe('localePath', () => {
  it('leaves English paths unchanged', () => {
    expect(localePath('/', 'en')).toBe('/');
    expect(localePath('/#featured', 'en')).toBe('/#featured');
    expect(localePath('/desert-safari-qatar', 'en')).toBe('/desert-safari-qatar');
  });

  it('prefixes public paths with /ar', () => {
    expect(localePath('/', 'ar')).toBe('/ar');
    expect(localePath('/desert-safari-qatar', 'ar')).toBe('/ar/desert-safari-qatar');
    expect(localePath('/explore?category=x', 'ar')).toBe('/ar/explore?category=x');
  });

  it('home with a fragment or query keeps the fragment on /ar (no "/ar/#…")', () => {
    expect(localePath('/#featured', 'ar')).toBe('/ar#featured');
    expect(localePath('/#trending', 'ar')).toBe('/ar#trending');
    expect(localePath('/?ref=x', 'ar')).toBe('/ar?ref=x');
  });

  it('does not double-prefix or touch non-public paths', () => {
    expect(localePath('/ar/explore', 'ar')).toBe('/ar/explore');
    expect(localePath('/login', 'ar')).toBe('/login');
    expect(localePath('/admin/dashboard', 'ar')).toBe('/admin/dashboard');
  });
});
