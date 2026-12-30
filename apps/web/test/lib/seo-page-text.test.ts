/**
 * Page text of the desert, boat and water landing pages (rewritten Dec 2026)
 * and the facts the guides quote.
 *
 * The numbers are the listings' own, read from the live catalog on 30 Dec 2026.
 * These tests cannot see the catalog. They keep the two languages in step,
 * keep removed listings and old prices from coming back, and keep the details
 * block (paragraph, table, lines, links) well formed.
 */
import {
  SEO_LANDINGS,
  getLanding,
  landingCopy,
  launchedLandings,
  type LandingDetails,
  type LandingLang,
  type SeoLanding,
} from '@/lib/seo-landings';
import { SEO_GUIDES, getGuide } from '@/lib/seo-guides';

const LANGS: LandingLang[] = ['en', 'ar'];
const ARABIC = /[\u0600-\u06FF]/;
const PAGES = ['desert-safari-qatar', 'doha-boat-tour', 'water-activities-qatar'] as const;
const page = (slug: string): SeoLanding => getLanding(slug)!;

function detailsText(d?: LandingDetails): string[] {
  if (!d) return [];
  return [
    ...(d.about ? [d.about.heading, d.about.text] : []),
    ...(d.table ? [d.table.heading, ...d.table.head, ...d.table.rows.flat(), ...(d.table.note ? [d.table.note] : [])] : []),
    ...(d.lines ?? []).flatMap((l) => [l.label, l.text]),
    ...(d.links
      ? [
          d.links.heading,
          ...(d.links.intro ? [d.links.intro] : []),
          ...d.links.groups.flatMap((g) => [...(g.label ? [g.label] : []), ...g.items.map((i) => i.label)]),
        ]
      : []),
  ];
}

/** Every sentence a visitor or a search engine can read on a landing page, in one language. */
function pageText(l: SeoLanding, lang: LandingLang): string[] {
  const c = landingCopy(l, lang);
  return [
    c.h1,
    c.intro,
    c.metaTitle,
    c.metaDescription,
    ...(l.faq?.[lang] ?? []).flatMap((f) => [f.q, f.a]),
    ...detailsText(l.details?.[lang]),
  ];
}

/** Prices in a sentence: every number from 90 up, without the WhatsApp number. */
function prices(text: string): number[] {
  return (text.replace(/\+974[\d ]+/g, '').match(/\d[\d,]*/g) ?? [])
    .map((n) => Number(n.replace(/,/g, '')))
    .filter((n) => n >= 90)
    .sort((a, b) => a - b);
}

describe('desert, boat and water pages: titles, headings and intros', () => {
  test('titles and H1s are the ones agreed for Dec 2026', () => {
    const expected = {
      'desert-safari-qatar': {
        en: ['Desert Safari Qatar | Sealine Camps from QAR 150', 'Desert Safari in Qatar'],
        ar: ['سفاري الصحراء في قطر — مخيمات سيلين من 150 ريال', 'سفاري الصحراء في قطر'],
      },
      'doha-boat-tour': {
        en: ['Boat Rental Qatar | Speedboats from QAR 350', 'Boat Rental and Boat Trips in Doha'],
        ar: ['تأجير قوارب في قطر | قوارب سريعة من 350 ريال', 'تأجير القوارب والرحلات البحرية في الدوحة'],
      },
      'water-activities-qatar': {
        en: ['Water Sports in Qatar | Kayaks from QAR 100', 'Water Sports in Qatar'],
        ar: ['الرياضات المائية في قطر | كاياك من 100 ريال', 'الرياضات المائية في قطر'],
      },
    };
    for (const slug of PAGES) {
      for (const lang of LANGS) {
        const c = landingCopy(page(slug), lang);
        expect([c.metaTitle, c.h1]).toEqual(expected[slug][lang]);
      }
    }
  });

  test('the desert intro keeps its wording and quotes the overnight camp at 350, not 250', () => {
    const en = landingCopy(page('desert-safari-qatar'), 'en').intro;
    const ar = landingCopy(page('desert-safari-qatar'), 'ar').intro;
    expect(en).toBe(
      'Day trips from QAR 150 per person, overnight from QAR 350 per person. Book online or WhatsApp us: we reply within 15 minutes, 24/7.',
    );
    expect(ar).toContain('ومبيت مخيم سيلين من 350 ريال للشخص');
    expect(ar).toContain('سفاري اليوم الكامل من 150 ريال للشخص');
    for (const text of [en, ar]) expect(text).not.toMatch(/250/);
  });

  test('meta titles fit a search result and meta descriptions are 80 to 160 characters', () => {
    for (const slug of PAGES) {
      for (const lang of LANGS) {
        const c = landingCopy(page(slug), lang);
        expect(c.metaTitle.length).toBeLessThanOrEqual(60);
        expect(c.metaDescription.length).toBeGreaterThanOrEqual(80);
        expect(c.metaDescription.length).toBeLessThanOrEqual(160);
      }
    }
  });

  test('the Arabic pages are in Arabic and write prices the landing-page way ("150 ريال")', () => {
    for (const slug of PAGES) {
      const texts = pageText(page(slug), 'ar');
      for (const text of texts) {
        expect(text).toMatch(ARABIC);
        expect(text).not.toMatch(/ر\.ق|QAR/);
      }
      expect(texts.join(' ')).toMatch(/\d ريال/);
    }
  });

  test('the boat page links to the dhow page', () => {
    expect(page('doha-boat-tour').related).toEqual(['yacht-rental-qatar', 'water-activities-qatar', 'dhow-cruise-doha']);
  });
});

describe('desert, boat and water pages: FAQ', () => {
  const COUNT = { 'desert-safari-qatar': 8, 'doha-boat-tour': 8, 'water-activities-qatar': 7 };

  test('each page has the same number of questions in both languages, with no [ ] placeholders', () => {
    // A bracket placeholder switches off the FAQPage structured data on the page.
    for (const slug of PAGES) {
      for (const lang of LANGS) {
        const faq = page(slug).faq?.[lang] ?? [];
        expect(faq).toHaveLength(COUNT[slug]);
        expect(new Set(faq.map((f) => f.q)).size).toBe(faq.length);
        for (const { q, a } of faq) {
          expect(q.trim()).not.toBe('');
          expect(a.trim()).not.toBe('');
          expect(q + a).not.toMatch(/\[[^\]]*\]/);
        }
      }
    }
  });

  test('each Arabic answer quotes the same prices as its English answer', () => {
    for (const slug of PAGES) {
      const en = page(slug).faq!.en!;
      const ar = page(slug).faq!.ar!;
      en.forEach((f, i) => expect([slug, i, prices(ar[i].a)]).toEqual([slug, i, prices(f.a)]));
    }
  });

  test('the Arabic title, intro, meta description and block text quote the same prices as the English', () => {
    for (const slug of PAGES) {
      const l = page(slug);
      const en = landingCopy(l, 'en');
      const ar = landingCopy(l, 'ar');
      const dEn = l.details!.en!;
      const dAr = l.details!.ar!;
      const pairs: [string, string, string][] = [
        ['metaTitle', en.metaTitle, ar.metaTitle],
        ['metaDescription', en.metaDescription, ar.metaDescription],
        ['intro', en.intro, ar.intro],
        ['about', dEn.about?.text ?? '', dAr.about?.text ?? ''],
        ['table note', dEn.table?.note ?? '', dAr.table?.note ?? ''],
        ['links intro', dEn.links?.intro ?? '', dAr.links?.intro ?? ''],
        ...(dEn.lines ?? []).map((line, i): [string, string, string] => [`line ${i}`, line.text, dAr.lines![i].text]),
      ];
      for (const [what, e, a] of pairs) expect([slug, what, prices(a)]).toEqual([slug, what, prices(e)]);
    }
  });

  test('the Arabic water answer about age leaves the phone number out', () => {
    // A phone number displays reversed inside Arabic text; the page has a WhatsApp button.
    const ar = page('water-activities-qatar').faq!.ar![3];
    expect(ar.q).toBe('فيه حد أدنى للعمر؟');
    expect(ar.a).not.toMatch(/\d{4}/);
    expect(page('water-activities-qatar').faq!.en![3].a).toContain('+974 7749 9399');
  });
});

describe('details block (paragraph, table, lines, links)', () => {
  const ROWS = { 'desert-safari-qatar': 4, 'doha-boat-tour': 13, 'water-activities-qatar': 11 };

  test('only the desert, boat and water pages have one, in both languages', () => {
    expect(SEO_LANDINGS.filter((l) => l.details).map((l) => l.slug).sort()).toEqual([...PAGES].sort());
    for (const slug of PAGES) {
      expect(Object.keys(page(slug).details!).sort()).toEqual(['ar', 'en']);
    }
  });

  test('every table row has one cell per column, and names are unique', () => {
    for (const slug of PAGES) {
      for (const lang of LANGS) {
        const table = page(slug).details![lang]!.table!;
        expect(table.heading.trim()).not.toBe('');
        expect(table.rows).toHaveLength(ROWS[slug]);
        expect(new Set(table.head).size).toBe(table.head.length);
        expect(new Set(table.rows.map((r) => r[0])).size).toBe(table.rows.length);
        for (const row of table.rows) {
          expect(row).toHaveLength(table.head.length);
          for (const cell of row) expect(cell.trim()).not.toBe('');
        }
      }
    }
  });

  test('the Arabic table has the same columns and quotes the same prices, row by row', () => {
    for (const slug of PAGES) {
      const en = page(slug).details!.en!.table!;
      const ar = page(slug).details!.ar!.table!;
      expect(ar.head).toHaveLength(en.head.length);
      en.rows.forEach((row, i) => {
        // The first cell is the name; prices live in the other cells.
        expect([slug, i, prices(ar.rows[i].slice(1).join(' '))]).toEqual([slug, i, prices(row.slice(1).join(' '))]);
      });
      expect(Boolean(ar.note)).toBe(Boolean(en.note));
    }
  });

  test('the Arabic table quotes the same hours, guest limits and ages, row by row', () => {
    // Numbers from 3 to 89. "1 hour" and "2 people" are words in Arabic (ساعة, شخصين), and so is "4x4" (دفع رباعي).
    const small = (cells: string[]) =>
      (cells.join(' ').replace(/4x4/g, '').match(/\d[\d,]*/g) ?? [])
        .map((n) => Number(n.replace(/,/g, '')))
        .filter((n) => n >= 3 && n < 90)
        .sort((a, b) => a - b);
    for (const slug of PAGES) {
      const en = page(slug).details!.en!.table!;
      const ar = page(slug).details!.ar!.table!;
      en.rows.forEach((row, i) => expect([slug, i, small(ar.rows[i].slice(1))]).toEqual([slug, i, small(row.slice(1))]));
    }
    // The boat table has a Guests column: the same number in both languages, and never empty.
    const boats = page('doha-boat-tour').details!;
    boats.en!.table!.rows.forEach((row, i) => {
      expect(row[2]).toMatch(/^up to \d+$/);
      expect([i, boats.ar!.table!.rows[i][2].replace(/\D/g, '')]).toEqual([i, row[2].replace(/\D/g, '')]);
    });
  });

  test('labelled lines: the same number in both languages, each with a label and a text', () => {
    const LINES = { 'desert-safari-qatar': 1, 'doha-boat-tour': 3, 'water-activities-qatar': 3 };
    for (const slug of PAGES) {
      for (const lang of LANGS) {
        const lines = page(slug).details![lang]!.lines!;
        expect(lines).toHaveLength(LINES[slug]);
        expect(new Set(lines.map((l) => l.label)).size).toBe(lines.length);
        for (const l of lines) {
          expect(l.label.trim()).not.toBe('');
          expect(l.text.trim()).not.toBe('');
        }
      }
    }
  });

  test('every link goes to a launched landing page or a published guide, never to the page itself', () => {
    for (const slug of PAGES) {
      for (const lang of LANGS) {
        const links = page(slug).details![lang]!.links!;
        const items = links.groups.flatMap((g) => g.items);
        expect(items.length).toBeGreaterThan(0);
        expect(new Set(items.map((i) => i.href)).size).toBe(items.length);
        for (const { label, href } of items) {
          expect(label.trim()).not.toBe('');
          // English path; the page adds /ar for Arabic.
          expect(href).toMatch(/^\/(?!ar\/)[a-z0-9/-]+$/);
          expect(href).not.toBe(`/${slug}`);
          if (href.startsWith('/blog/')) {
            expect(getGuide(href.slice('/blog/'.length))?.published).toBe(true);
          } else {
            expect(getLanding(href.slice(1))?.launched).toBe(true);
          }
        }
      }
    }
  });
});

describe('facts that must not come back', () => {
  // Trips that are no longer on the site, and prices and times that changed.
  // Each pattern is tied to the old sentence, so a new and true sentence (a
  // souq that closes at 9pm, "a desert safari trip") does not trip it. No
  // listing costs 3,800 today; if one ever does, take that line out.
  const GONE = [
    /\bSafari Trip\b/, // the private trip with pickup, as a name
    /Safliya(?!h)/, // "Public Al Safliya Island Water Sports"; the live trip is spelled Safliyah
    /Q Speed/,
    /Q Luxury/,
    /Q Houseboat/,
    /\bDragon\b/,
    /Catamaran/i,
    /3,800/,
    /105 (people|guests)/, // the dhow takes 35
    /2 ?pm (to|until) 9 ?[ap]m/i, // the camps: 2pm to 10pm, and check-out at 11am
    /السفاري الخاصة/,
    /الصفلية/, // the removed public trip; the live trip is spelled السافلية
    /كاتاماران/,
    /دراغون|دراجون/,
    /(القارب السريع|اليخت الفاخر|البيت العائم) Q|(يخت|بيت|قارب) Q/,
    /105 (أشخاص|شخص|ضيف)/,
    /حتى 9 (مساءً|صباح)/,
  ];

  test('the list catches the old sentences', () => {
    const old = [
      'our private Safari Trip includes both',
      'Public Al Safliya Island Water Sports at QAR 125',
      'the Q Speed Boat at QAR 800 for ten',
      'the Dragon and C Princess at QAR 500 each',
      'a standard Houseboat at QAR 3,800 for 25',
      'is QAR 2,000 and takes up to 105 people',
      'runs from 2pm to 9pm',
      'from 2pm to 9am the next morning',
      'الرياضات المائية العامة في جزيرة الصفلية بـ125 ر.ق',
      'ويتّسع حتى 105 أشخاص',
      'من الساعة 2 ظهراً حتى 9 مساءً',
      'حتى 9 صباح اليوم التالي',
    ];
    for (const text of old) expect([text, GONE.some((g) => g.test(text))]).toEqual([text, true]);
    // True sentences stay allowed.
    for (const text of ['A desert safari trip takes eight hours.', 'Souq Waqif is at its best after 9pm.', 'Start early, around 8am.']) {
      expect([text, GONE.some((g) => g.test(text))]).toEqual([text, false]);
    }
  });

  test('launched landing pages name none of them, in either language', () => {
    for (const l of launchedLandings()) {
      for (const lang of LANGS) {
        for (const text of pageText(l, lang)) {
          for (const gone of GONE) expect([l.slug, lang, text]).not.toEqual([l.slug, lang, expect.stringMatching(gone)]);
        }
      }
    }
  });

  test('the desert page: overnight is 350, times are 2 PM to 10 PM and 11 AM, and Al Maha Camp is not on it', () => {
    for (const lang of LANGS) {
      const all = pageText(page('desert-safari-qatar'), lang).join('\n');
      expect(all).not.toMatch(/(^|\D)250(\D|$)/);
      expect(all).not.toMatch(/Al Maha|المها/);
      expect(all).toMatch(/350/);
    }
    const en = pageText(page('desert-safari-qatar'), 'en').join('\n');
    expect(en).toContain('2 PM to 10 PM');
    expect(en).toContain('check-out is at 11 AM');
    const ar = pageText(page('desert-safari-qatar'), 'ar').join('\n');
    expect(ar).toContain('من الساعة 2 ظهراً حتى 10 مساءً');
    expect(ar).toContain('11 صباح');
  });

  test('Arabic boat and water pages call the dhow السنبوك, as the dhow page does', () => {
    for (const slug of ['doha-boat-tour', 'water-activities-qatar']) {
      const all = pageText(page(slug), 'ar');
      for (const text of all) expect(text).not.toMatch(/داو|محمل|مركب/);
      expect(all.join(' ')).toContain('سنبوك');
    }
  });

  test('guides name none of them, in either language', () => {
    for (const g of SEO_GUIDES) {
      for (const lang of LANGS) {
        const texts = [
          g.title[lang],
          g.description[lang],
          g.intro[lang],
          ...g.sections.flatMap((s) => [s.heading[lang], ...s.body.map((p) => p[lang])]),
        ];
        for (const text of texts) {
          for (const gone of GONE) expect([g.slug, lang, text]).not.toEqual([g.slug, lang, expect.stringMatching(gone)]);
        }
      }
    }
  });

  test('guides quote the overnight camp at 350 and the houseboat at 3,600', () => {
    const body = (slug: string, lang: LandingLang) => {
      const g = getGuide(slug)!;
      return [g.intro[lang], ...g.sections.flatMap((s) => s.body.map((p) => p[lang]))];
    };
    for (const g of SEO_GUIDES) {
      for (const lang of LANGS) {
        for (const text of body(g.slug, lang)) {
          // "QAR 250" still appears as a sum (150 + 100); only an overnight price of 250 is wrong.
          expect([g.slug, text]).not.toEqual([g.slug, expect.stringMatching(/Overnight[^.]*QAR 250|QAR 250 overnight/i)]);
          expect([g.slug, text]).not.toEqual([g.slug, expect.stringMatching(/(المبيت|مبيت)[^.]*250 ر\.ق|250 ر\.ق للمبيت/)]);
        }
      }
    }
    for (const slug of ['things-to-do-in-qatar', '2-days-in-doha-itinerary', 'best-time-for-desert-safari-qatar', 'best-activities-to-do-in-doha']) {
      expect([slug, body(slug, 'en').join('\n')]).toEqual([slug, expect.stringMatching(/Overnight Desert Safari[^.]*QAR 350 per person/)]);
      expect([slug, body(slug, 'ar').join('\n')]).toEqual([slug, expect.stringMatching(/350 ر\.ق للشخص/)]);
    }
    expect(body('best-time-for-desert-safari-qatar', 'en').join('\n')).toContain('QAR 350 overnight');
    expect(body('best-water-activities-in-doha', 'en').join('\n')).toContain('Houseboat at QAR 3,600 for 25');
    expect(body('best-water-activities-in-doha', 'ar').join('\n')).toMatch(/3,600 ر\.ق/);
  });
});
