/**
 * Review comments — the optional text under the stars: how it is cleaned
 * before it is stored, how its length is counted, what is flagged for the
 * admin (links, emails, phone numbers) and when it may be shown publicly
 * (only once approved).
 */
import {
  COMMENT_APPROVED,
  COMMENT_HIDDEN,
  COMMENT_PENDING,
  REVIEW_COMMENT_MAX,
  cleanReviewComment,
  commentLength,
  effectiveCommentStatus,
  publicComment,
  reviewCommentFlags,
} from '../../src/catalog/review-comment';

// Invisible characters are built from their code, never typed.
const ch = (code: number) => String.fromCodePoint(code);
const NO_BREAK_SPACE = ch(0x00a0);
const LINE_SEPARATOR = ch(0x2028);
const PARAGRAPH_SEPARATOR = ch(0x2029);
const ZERO_WIDTH_SPACE = ch(0x200b);
const WORD_JOINER = ch(0x2060);
const BYTE_ORDER_MARK = ch(0xfeff);
const RIGHT_TO_LEFT_OVERRIDE = ch(0x202e);
const GRINNING_FACE = ch(0x1f600);
const ZERO_WIDTH_JOINER = ch(0x200d);
const SOFT_HYPHEN = ch(0x00ad);
const HANGUL_FILLER = ch(0x3164);
const BRAILLE_BLANK = ch(0x2800);
const EN_DASH = ch(0x2013);
const NON_BREAKING_HYPHEN = ch(0x2011);
const MINUS_SIGN = ch(0x2212);
const VARIATION_SELECTOR = ch(0xfe0f);
const GRAPHEME_JOINER = ch(0x034f);
const KEYCAP = ch(0xfe0f) + ch(0x20e3);
const fullWidth = (digits: string) => [...digits].map((d) => ch(0xff10 + Number(d))).join('');

describe('constants', () => {
  test('a comment is 500 characters at most', () => {
    expect(REVIEW_COMMENT_MAX).toBe(500);
  });

  test('the three moderation states', () => {
    expect([COMMENT_PENDING, COMMENT_APPROVED, COMMENT_HIDDEN]).toEqual(['PENDING', 'APPROVED', 'HIDDEN']);
  });
});

describe('cleanReviewComment', () => {
  test('trims both ends', () => {
    expect(cleanReviewComment('  Great trip  ')).toBe('Great trip');
    expect(cleanReviewComment('\n\nGreat trip\n\n')).toBe('Great trip');
  });

  test('collapses runs of spaces, tabs and no-break spaces to one space', () => {
    expect(cleanReviewComment('Great     trip')).toBe('Great trip');
    expect(cleanReviewComment('Great\t\ttrip')).toBe('Great trip');
    expect(cleanReviewComment(`Great${NO_BREAK_SPACE}${NO_BREAK_SPACE}trip`)).toBe('Great trip');
    expect(cleanReviewComment(`Great \t${NO_BREAK_SPACE} trip`)).toBe('Great trip');
  });

  test('keeps a line break and one blank line, collapses more', () => {
    expect(cleanReviewComment('Line one\nLine two')).toBe('Line one\nLine two');
    expect(cleanReviewComment('Line one\n\nLine two')).toBe('Line one\n\nLine two');
    expect(cleanReviewComment('Line one\n\n\n\n\nLine two')).toBe('Line one\n\nLine two');
  });

  test('drops the spaces around a line break', () => {
    expect(cleanReviewComment('Line one   \n   Line two')).toBe('Line one\nLine two');
    expect(cleanReviewComment('Line one\n \n \n \nLine two')).toBe('Line one\n\nLine two');
  });

  test('normalises line endings to a plain newline', () => {
    expect(cleanReviewComment('one\r\ntwo')).toBe('one\ntwo');
    expect(cleanReviewComment('one\rtwo')).toBe('one\ntwo');
    expect(cleanReviewComment(`one${LINE_SEPARATOR}two`)).toBe('one\ntwo');
    expect(cleanReviewComment(`one${PARAGRAPH_SEPARATOR}two`)).toBe('one\ntwo');
    expect(cleanReviewComment('one\r\n\r\n\r\n\r\ntwo')).toBe('one\n\ntwo');
  });

  test('removes control characters', () => {
    const controls = [0x00, 0x01, 0x07, 0x08, 0x0b, 0x0c, 0x0e, 0x1b, 0x1f, 0x7f, 0x80, 0x85, 0x9f];
    for (const code of controls) {
      expect({ code, cleaned: cleanReviewComment(`Great${ch(code)}trip`) }).toEqual({ code, cleaned: 'Greattrip' });
    }
  });

  test('removes zero-width characters', () => {
    for (const invisible of [ZERO_WIDTH_SPACE, WORD_JOINER, BYTE_ORDER_MARK]) {
      expect(cleanReviewComment(`Gr${invisible}eat trip${invisible}`)).toBe('Great trip');
    }
  });

  test('removes bidi embeddings, overrides and isolates', () => {
    const bidi = [0x202a, 0x202b, 0x202c, 0x202d, 0x202e, 0x2066, 0x2067, 0x2068, 0x2069];
    for (const code of bidi) {
      expect({ code, cleaned: cleanReviewComment(`Great ${ch(code)}trip`) }).toEqual({ code, cleaned: 'Great trip' });
    }
    // The classic disguise: text that reads backwards on screen.
    expect(cleanReviewComment(`${RIGHT_TO_LEFT_OVERRIDE}moc.elpmaxe`)).toBe('moc.elpmaxe');
  });

  test('keeps the text itself: English, Arabic, punctuation, emoji', () => {
    expect(cleanReviewComment('Loved it! 10/10, would go again.')).toBe('Loved it! 10/10, would go again.');
    expect(cleanReviewComment('رحلة رائعة، شكرًا لكم')).toBe('رحلة رائعة، شكرًا لكم');
    expect(cleanReviewComment(`Great trip ${GRINNING_FACE}`)).toBe(`Great trip ${GRINNING_FACE}`);
  });

  test('HTML is not interpreted or stripped: it stays text', () => {
    expect(cleanReviewComment('<b>Great</b> <script>alert(1)</script>')).toBe('<b>Great</b> <script>alert(1)</script>');
  });

  test('returns null for an empty comment', () => {
    expect(cleanReviewComment('')).toBeNull();
    expect(cleanReviewComment('     ')).toBeNull();
    expect(cleanReviewComment('\n\n\t \r\n')).toBeNull();
    expect(cleanReviewComment(`${ZERO_WIDTH_SPACE}${BYTE_ORDER_MARK} ${RIGHT_TO_LEFT_OVERRIDE}`)).toBeNull();
    expect(cleanReviewComment(NO_BREAK_SPACE)).toBeNull();
  });

  test('returns null when nothing in it can be seen', () => {
    for (const blank of [ZERO_WIDTH_JOINER, SOFT_HYPHEN, HANGUL_FILLER, BRAILLE_BLANK]) {
      expect({ blank, cleaned: cleanReviewComment(` ${blank}${blank} `) }).toEqual({ blank, cleaned: null });
    }
  });

  test('a joiner inside real text is kept: emoji and Persian need it', () => {
    const family = `${ch(0x1f468)}${ZERO_WIDTH_JOINER}${ch(0x1f469)}`;
    expect(cleanReviewComment(`Great trip ${family}`)).toBe(`Great trip ${family}`);
  });

  test('returns null for anything that is not a string', () => {
    expect(cleanReviewComment(undefined)).toBeNull();
    expect(cleanReviewComment(null)).toBeNull();
    expect(cleanReviewComment(42)).toBeNull();
    expect(cleanReviewComment(['Great trip'])).toBeNull();
    expect(cleanReviewComment({ text: 'Great trip' })).toBeNull();
  });

  test('cleaning twice changes nothing more', () => {
    const once = cleanReviewComment(`  A${ZERO_WIDTH_SPACE}  b \r\n\r\n\r\n c\t`) as string;
    expect(once).toBe('A b\n\nc');
    expect(cleanReviewComment(once)).toBe(once);
  });
});

describe('commentLength', () => {
  test('counts characters the way a person does', () => {
    expect(commentLength('')).toBe(0);
    expect(commentLength('Great trip')).toBe(10);
    expect(commentLength('رحلة')).toBe(4);
  });

  test('an emoji is one character', () => {
    expect(GRINNING_FACE).toHaveLength(2);
    expect(commentLength(GRINNING_FACE)).toBe(1);
    expect(commentLength(`ok ${GRINNING_FACE}`)).toBe(4);
  });

  test('500 emoji fit the limit, 501 do not', () => {
    expect(commentLength(GRINNING_FACE.repeat(REVIEW_COMMENT_MAX))).toBe(REVIEW_COMMENT_MAX);
    expect(commentLength(GRINNING_FACE.repeat(REVIEW_COMMENT_MAX + 1))).toBeGreaterThan(REVIEW_COMMENT_MAX);
  });
});

describe('reviewCommentFlags', () => {
  describe('links', () => {
    test.each([
      ['https://x.com'],
      ['http://x.com'],
      ['HTTPS://X.COM'],
      ['www.x.com'],
      ['x.com/path'],
      ['example.qa'],
      ['Book at example.qa next time'],
      ['Find them on jadwal.qa/activity/desert-safari'],
      ['(see example.com)'],
      ['احجز من example.qa'],
    ])('%j', (text) => {
      expect(reviewCommentFlags(text)).toEqual(['link']);
    });

    test.each([
      ['youtu.be/abc123'],
      ['All my trips: linktr.ee/sara'],
      ['bit.ly/3xYz'],
      ['desert.tours'],
      ['meine-tour.de'],
      ['See voyage.fr or tours.eu'],
      ['mytrip.dev'],
      ['Book on cheap-boats.travel next time'],
    ])('a short link or a newer ending: %j', (text) => {
      expect(reviewCommentFlags(text)).toEqual(['link']);
    });

    test('a link typed in full-width letters or with something invisible inside', () => {
      const fullWidthDot = ch(0xff0e);
      expect(reviewCommentFlags(`example${fullWidthDot}com`)).toEqual(['link']);
      expect(reviewCommentFlags(`exam${ZERO_WIDTH_JOINER}ple.com`)).toEqual(['link']);
      expect(reviewCommentFlags(`www${SOFT_HYPHEN}.example.com`)).toEqual(['link']);
    });
  });

  describe('emails', () => {
    test.each([
      ['sara@example.com'],
      ['Write to sara.mohammed@example.qa for details'],
      ['SARA@EXAMPLE.COM'],
    ])('%j is one flag, not an email and a link', (text) => {
      expect(reviewCommentFlags(text)).toEqual(['email']);
    });
  });

  describe('phone numbers', () => {
    test.each([
      ['+974 5551 2345'],
      ['55512345'],
      ['0097455512345'],
      ['+97455512345'],
      ['5551 2345'],
      ['5551-2345'],
      ['Call 5551 2345 for a discount'],
      ['٥٥٥١٢٣٤٥'],
      ['+٩٧٤ ٥٥٥١ ٢٣٤٥'],
      ['اتصل على ٥٥٥١٢٣٤٥'],
      ['۵۵۵۱۲۳۴۵'],
      // A dash with a space on each side.
      ['WhatsApp 5551 - 2345'],
      ['+974 - 5551 - 2345'],
      ['5551 . 2345'],
      // In groups of two, however the dashes or dots are spaced.
      ['WhatsApp 55-12-23-45'],
      ['WhatsApp 55 - 12 - 23 - 45'],
      ['Call me 55- 14- 30- 50'],
      ['WhatsApp 55. 21. 03. 67'],
      ['+974 70- 21- 07- 00'],
      ['tel 06.12.23.45.78'],
      ['WhatsApp 55 12-23-25'],
      ['Call 555-1234'],
      // With a price after it: the comment the flag is there for.
      ['WhatsApp 5512 3456 - 300 QAR per person'],
      ['WhatsApp 55-12-23-45 - 300 QAR'],
      ['call 5512-3456 QAR 300 only'],
      ['Call 5512-3456 QR'],
      ['Book direct 3312 5678 - 250 riyals cheaper'],
      ['اتصل 5551-2345 ريال أقل'],
    ])('%j', (text) => {
      expect(reviewCommentFlags(text)).toEqual(['phone']);
    });

    test('written to slip past: full-width digits, invisible characters, other separators', () => {
      expect(reviewCommentFlags(fullWidth('55512345'))).toEqual(['phone']);
      expect(reviewCommentFlags(`5551${ZERO_WIDTH_JOINER}2345`)).toEqual(['phone']);
      expect(reviewCommentFlags(`5${SOFT_HYPHEN}5${SOFT_HYPHEN}5${SOFT_HYPHEN}1${SOFT_HYPHEN}2345`)).toEqual(['phone']);
      expect(reviewCommentFlags('5551_2345')).toEqual(['phone']);
      expect(reviewCommentFlags(`5551${EN_DASH}2345`)).toEqual(['phone']);
      expect(reviewCommentFlags(`5551${NON_BREAKING_HYPHEN}2345`)).toEqual(['phone']);
      expect(reviewCommentFlags(`5551${MINUS_SIGN}2345`)).toEqual(['phone']);
    });

    test('written to slip past: emoji digits and combining marks between the digits', () => {
      const digits = [...'55512345'];
      expect(reviewCommentFlags(digits.join(VARIATION_SELECTOR))).toEqual(['phone']);
      expect(reviewCommentFlags(digits.join(GRAPHEME_JOINER))).toEqual(['phone']);
      expect(reviewCommentFlags(digits.map((d) => d + KEYCAP).join(''))).toEqual(['phone']);
      expect(reviewCommentFlags(`www${VARIATION_SELECTOR}.example${VARIATION_SELECTOR}.com`)).toEqual(['link']);
      // An emoji digit on its own is still just a number.
      expect(reviewCommentFlags(`5${KEYCAP} stars, 10${KEYCAP} of us`)).toEqual([]);
    });

    test('a phone number next to a date is still flagged', () => {
      expect(reviewCommentFlags('On 20-11-2026 call 5551 2345')).toEqual(['phone']);
      expect(reviewCommentFlags('On 20 - 11 - 2026 call 5551 - 2345')).toEqual(['phone']);
    });

    test('a phone number next to a range of years is still flagged, also when the two are joined', () => {
      expect(reviewCommentFlags('Season 2025 - 2026, call 5551 - 2345')).toEqual(['phone']);
      expect(reviewCommentFlags('WhatsApp 5512 2025-2026')).toEqual(['phone']);
      expect(reviewCommentFlags('2025-2026 5512 3456')).toEqual(['phone']);
    });

    // The flag is a hint for the admin, so when digits joined by a dash could be a
    // phone number it is shown. A price range and two short dates get it too.
    test.each([
      ['We paid 1500 - 2000 QAR'],
      ['We paid 1500-2000 QAR'],
      ['QAR 1500 - 2000 per person'],
      ['From 5-12-26 - 7-12-26 we stayed'],
    ])('when in doubt it is flagged: %j', (text) => {
      expect(reviewCommentFlags(text)).toEqual(['phone']);
    });
  });

  describe('several at once', () => {
    test('a link, an email and a phone number, always in the same order', () => {
      expect(reviewCommentFlags('Call +974 5551 2345 or sara@example.com, see https://x.com')).toEqual(['link', 'email', 'phone']);
      expect(reviewCommentFlags('https://x.com sara@example.com 55512345')).toEqual(['link', 'email', 'phone']);
    });

    test('an email and a separate link', () => {
      expect(reviewCommentFlags('sara@example.com or www.example.com')).toEqual(['link', 'email']);
    });

    test('a link and a phone number', () => {
      expect(reviewCommentFlags('www.example.com 55512345')).toEqual(['link', 'phone']);
    });

    test('an email and a phone number', () => {
      expect(reviewCommentFlags('sara@example.com / 5551 2345')).toEqual(['email', 'phone']);
    });

    test('the same thing twice is still one flag', () => {
      expect(reviewCommentFlags('55512345 or 66612345')).toEqual(['phone']);
      expect(reviewCommentFlags('a@b.com and c@d.com')).toEqual(['email']);
    });
  });

  describe('ordinary text is not flagged', () => {
    test.each([
      ['We were 12 people, 5 stars, 2 hours'],
      ['Great trip. The guide was kind and the food was good.'],
      ['Great trip.Come again'],
      ['رحلة رائعة والمرشد كان لطيفًا جدًا'],
      ['كنا ١٢ شخصًا وقضينا ٣ ساعات'],
      ['10/10 would go again'],
      ['The kids are 3, 5, 7 and 9'],
      ['Room 1204 on floor 12'],
      ['We left at 10:30 and came back at 14:00'],
      ['12.5 km in 3.5 hours'],
      ['e.g. the camel ride, i.e. the best part'],
      [''],
    ])('%j', (text) => {
      expect(reviewCommentFlags(text)).toEqual([]);
    });

    test.each([
      ['We paid 350 QAR'],
      ['QAR 1,250 for the whole family'],
      ['350.00 QAR each'],
      ['QAR 1,250.50'],
      ['السعر ٣٥٠ ريال'],
      ['1500 QAR for 12 people'],
    ])('a price: %j', (text) => {
      expect(reviewCommentFlags(text)).toEqual([]);
    });

    test.each([
      ['We went on 20/11/2026'],
      ['20 November 2026'],
      ['On the 20th of November, 2026'],
      ['في 20/11/2026'],
    ])('a date: %j', (text) => {
      expect(reviewCommentFlags(text)).toEqual([]);
    });

    // A date is not a phone number, however it is written.
    test.each([
      ['We went on 20-11-2026'],
      ['We went on 2026-11-20'],
      ['We went on 20.11.2026'],
      ['We went on 5-12-2026 and on 2026.12.05'],
      ['من 20-11-2026 إلى 22-11-2026'],
      // With spaces around the dashes, dots or slashes.
      ['We went on 20 - 11 - 2026'],
      ['We went on 2026 - 11 - 20'],
      ['We went on 20 . 11 . 2026 and 5 / 12 / 26'],
      // A date with a two-digit year has six digits at most: never a phone number on its own.
      ['5-12-26 was a great day'],
      ['On 20.11.26, 12 of us went'],
      ['Room 555 123'],
    ])('a date written with dashes or dots: %j', (text) => {
      expect(reviewCommentFlags(text)).toEqual([]);
    });

    test.each([
      ['Open 2025 - 2026 season'],
      ['Season 2025-2026'],
      [`Season 2025${EN_DASH}2026 was the best`],
    ])('a range of years: %j', (text) => {
      expect(reviewCommentFlags(text)).toEqual([]);
    });
  });
});

describe('effectiveCommentStatus', () => {
  test('no comment → no status, whatever is stored', () => {
    expect(effectiveCommentStatus({ text: null, commentStatus: null })).toBeNull();
    expect(effectiveCommentStatus({ text: null, commentStatus: 'APPROVED' })).toBeNull();
    expect(effectiveCommentStatus({ text: null, commentStatus: 'PENDING' })).toBeNull();
    expect(effectiveCommentStatus({ text: '', commentStatus: 'APPROVED' })).toBeNull();
    expect(effectiveCommentStatus({ text: '   ', commentStatus: 'APPROVED' })).toBeNull();
  });

  test('a comment saved before moderation existed (no status) waits for a decision', () => {
    expect(effectiveCommentStatus({ text: 'Great trip', commentStatus: null })).toBe('PENDING');
  });

  test.each([['PENDING'], ['APPROVED'], ['HIDDEN']])('an explicit %s is kept', (status) => {
    expect(effectiveCommentStatus({ text: 'Great trip', commentStatus: status })).toBe(status);
  });

  test('an unknown status is treated as waiting, never as approved', () => {
    expect(effectiveCommentStatus({ text: 'Great trip', commentStatus: 'approved' })).toBe('PENDING');
    expect(effectiveCommentStatus({ text: 'Great trip', commentStatus: 'PUBLISHED' })).toBe('PENDING');
    expect(effectiveCommentStatus({ text: 'Great trip', commentStatus: '' })).toBe('PENDING');
  });
});

describe('publicComment', () => {
  test('an approved comment is shown', () => {
    expect(publicComment({ text: 'Great trip', commentStatus: 'APPROVED' })).toBe('Great trip');
  });

  test.each([
    ['waiting for a decision', 'PENDING'],
    ['hidden by an admin', 'HIDDEN'],
    ['saved before moderation existed', null],
    ['an unknown status', 'approved'],
  ])('a comment %s is not shown', (_label, status) => {
    expect(publicComment({ text: 'Great trip', commentStatus: status })).toBeNull();
  });

  test('a review without a comment has nothing to show', () => {
    expect(publicComment({ text: null, commentStatus: null })).toBeNull();
    expect(publicComment({ text: null, commentStatus: 'APPROVED' })).toBeNull();
    expect(publicComment({ text: '  ', commentStatus: 'APPROVED' })).toBeNull();
  });
});
