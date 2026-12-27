/**
 * The hotel screens are one lazy chunk, shared by the vendor pages and the
 * admin page (see hotel-screens.tsx). The build leaves out of a lazy chunk
 * whatever the page around it has already loaded. So the chunk stays one file
 * only while both sides load the same things around it. These tests keep it so.
 */
import fs from 'fs';
import path from 'path';

const here = __dirname;
const app = path.join(here, '..', '..', 'app');
const read = (file: string) => fs.readFileSync(file, 'utf8');

/** The icon names a file takes from lucide-react. */
function icons(file: string): string[] {
  return [...read(file).matchAll(/import\s*\{([^}]*)\}\s*from\s*'lucide-react'/g)].flatMap((found) =>
    found[1]
      .split(',')
      .map((name) => name.trim().replace(/^type\s+/, '').split(/\s+as\s+/)[0])
      .filter(Boolean),
  );
}

describe('the shared chunk of the hotel screens', () => {
  test('uses no icon that only one of the two sidebars has', () => {
    const vendorSide = new Set(icons(path.join(app, 'vendor', '_components', 'vendor-sidebar.tsx')));
    const adminSide = new Set(['admin-sidebar.tsx', 'admin-layout.tsx'].flatMap((name) => icons(path.join(app, 'admin', '_components', name))));
    const inChunk = [
      // The vendor frame sits around the chunk, not in it.
      ...fs
        .readdirSync(here)
        .filter((name) => name.endsWith('.tsx') && name !== 'hotel-vendor-shell.tsx')
        .map((name) => path.join(here, name)),
      // Shared parts the screens import the plain way.
      path.join(here, '..', 'image-uploader.tsx'),
      path.join(here, '..', 'custom-select.tsx'),
    ];
    const used = new Set(inChunk.flatMap(icons));
    expect(used.size).toBeGreaterThan(10);
    // An icon named here is left out of the chunk on one side only: two files instead of one.
    expect([...used].filter((icon) => vendorSide.has(icon) !== adminSide.has(icon)).sort()).toEqual([]);
  });

  test('every page loads the screens through hotel-screens', () => {
    const pages = [path.join(here, 'hotel-vendor-shell.tsx'), path.join(app, 'admin', 'hotels', '[id]', 'page.tsx')].map(read);
    for (const source of pages) {
      expect(source).toMatch(/import\('(\.|@\/components\/hotels)\/hotel-screens'\)/);
      // A second way in would make a second chunk with the same code.
      expect(source).not.toMatch(/hotel-(editor|list)'/);
    }
  });
});
