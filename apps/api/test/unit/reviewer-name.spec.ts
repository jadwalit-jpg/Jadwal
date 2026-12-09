/**
 * publicReviewerName — the name shown beside a public review: the first name
 * and the first letter of the last name ("Sara M." / "سارة م."). Null when the
 * account has no usable name; the web then shows "Guest" / "ضيف". The email,
 * the phone number and the full surname must never come out of it.
 */
import { publicReviewerName } from '../../src/common/reviewer-name';

// Invisible characters are built from their code, never typed.
const ZERO_WIDTH_SPACE = String.fromCharCode(0x200b);
const RIGHT_TO_LEFT_OVERRIDE = String.fromCharCode(0x202e);
const COMBINING_ACUTE = String.fromCharCode(0x0301);
const ARABIC_DAMMA = String.fromCharCode(0x064f);

describe('publicReviewerName', () => {
  describe('English names: first name and last initial', () => {
    test.each([
      ['Sara Mohammed', 'Sara M.'],
      ['sara mohammed', 'Sara M.'],
      ['SARA MOHAMMED', 'Sara M.'],
      ['  Sara   Mohammed  ', 'Sara M.'],
      ['Sara\tMohammed', 'Sara M.'],
      ['Sara\nMohammed', 'Sara M.'],
    ])('%j → %j', (fullName, shown) => {
      expect(publicReviewerName(fullName)).toBe(shown);
    });

    test('middle names are left out: the initial comes from the last word', () => {
      expect(publicReviewerName('Sara Ahmed Mohammed')).toBe('Sara M.');
      expect(publicReviewerName('Mohammed bin Abdullah Al Thani')).toBe('Mohammed T.');
    });

    test('a hyphenated first name keeps its hyphen and gets tidy capitals', () => {
      expect(publicReviewerName('JEAN-PIERRE DUPONT')).toBe('Jean-Pierre D.');
      expect(publicReviewerName('jean-pierre dupont')).toBe('Jean-Pierre D.');
    });

    test('a name typed in mixed case is kept as typed', () => {
      expect(publicReviewerName("McKay O'Neil")).toBe('McKay O.');
    });

    test('accented letters are letters', () => {
      expect(publicReviewerName('ÉLODIE dupont')).toBe('Élodie D.');
      // "e" followed by a combining accent is the same name as the single letter.
      expect(publicReviewerName(`Jose${COMBINING_ACUTE} Garcia`)).toBe(publicReviewerName('José Garcia'));
      expect(publicReviewerName('José Garcia')).toBe('José G.');
    });
  });

  describe('Arabic names: first word and first letter of the last word', () => {
    test('two words', () => {
      expect(publicReviewerName('سارة محمد')).toBe('سارة م.');
    });

    test('a longer name uses the first word and the first letter of the LAST word', () => {
      const shown = publicReviewerName('سارة بنت محمد الكواري');
      expect(shown).toBe('سارة ا.');
      expect(shown).not.toContain('محمد');
      expect(shown).not.toContain('الكواري');
    });

    test('the initial is the bare letter, without its vowel mark', () => {
      expect(publicReviewerName(`سارة م${ARABIC_DAMMA}حمد`)).toBe('سارة م.');
    });

    test('an English first name with an Arabic last name', () => {
      expect(publicReviewerName('SARA محمد')).toBe('Sara م.');
    });
  });

  describe('a single word is shown alone', () => {
    test.each([
      ['Sara', 'Sara'],
      ['sara', 'Sara'],
      ['SARA', 'Sara'],
      ['سارة', 'سارة'],
      ["O'Neil", "O'Neil"],
    ])('%j → %j', (fullName, shown) => {
      expect(publicReviewerName(fullName)).toBe(shown);
    });

    test('no dot is added when there is no last name', () => {
      expect(publicReviewerName('Sara')).not.toContain('.');
    });
  });

  describe('no usable name → null (the web shows "Guest")', () => {
    test.each([
      ['an empty string', ''],
      ['spaces', '   '],
      ['a tab and a newline', '\t\n'],
      ['null', null],
      ['undefined', undefined],
    ])('%s', (_label, fullName) => {
      expect(publicReviewerName(fullName)).toBeNull();
    });

    test('a value that is not a string', () => {
      expect(publicReviewerName(12345 as unknown as string)).toBeNull();
      expect(publicReviewerName({} as unknown as string)).toBeNull();
    });

    test.each([
      ['an email', 'sara@example.com'],
      ['an email in capitals', 'SARA@EXAMPLE.COM'],
      ['a name followed by an email', 'Sara Mohammed sara@example.com'],
      ['an email with spaces around it', '  sara.mohammed@example.qa  '],
    ])('%s typed as the name', (_label, fullName) => {
      expect(publicReviewerName(fullName)).toBeNull();
    });

    test.each([
      ['a Qatar number with the country code', '+974 5551 2345'],
      ['a local number', '55512345'],
      ['a number with 00 in front', '0097455512345'],
      ['a number with dashes and brackets', '(555) 123-4567'],
      ['a number in Arabic-Indic digits', '٥٥٥١٢٣٤٥'],
    ])('%s typed as the name', (_label, fullName) => {
      expect(publicReviewerName(fullName)).toBeNull();
    });

    test.each([
      ['https://example.com/sara'],
      ['http://example.com'],
      ['www.example.com'],
      ['WWW.Example.com'],
      ['Sara https://example.com'],
    ])('a link typed as the name: %s', (fullName) => {
      expect(publicReviewerName(fullName)).toBeNull();
    });

    test.each([['Deleted User'], ['deleted user'], ['DELETED USER'], ['  Deleted User ']])(
      'the placeholder of an anonymised account: %j',
      (fullName) => {
        expect(publicReviewerName(fullName)).toBeNull();
      },
    );

    test('digits and symbols only', () => {
      expect(publicReviewerName('12345')).toBeNull();
      expect(publicReviewerName('#$% ^&*')).toBeNull();
      expect(publicReviewerName('---')).toBeNull();
    });
  });

  describe('digits and symbols inside a name are dropped', () => {
    test.each([
      ['Sara2 M0hammed!', 'Sara M.'],
      ['Sara_99 Al-Kuwari#1', 'Sara A.'],
      ['Sara (Mohammed)', 'Sara M.'],
      ['-Sara- -Mohammed-', 'Sara M.'],
      ['Sara 2Mohammed', 'Sara M.'],
      ['Sara ٥٥٥١', 'Sara'],
    ])('%j → %j', (fullName, shown) => {
      expect(publicReviewerName(fullName)).toBe(shown);
    });

    test('a phone number typed after the name is not taken for the last name', () => {
      expect(publicReviewerName('Sara 55512345')).toBe('Sara');
      expect(publicReviewerName('Sara Mohammed 55512345')).toBe('Sara M.');
      expect(publicReviewerName('Sara Mohammed +974 5551 2345')).toBe('Sara M.');
    });

    test('invisible characters are dropped', () => {
      expect(publicReviewerName(`Sa${ZERO_WIDTH_SPACE}ra Mohammed`)).toBe('Sara M.');
      expect(publicReviewerName(`${RIGHT_TO_LEFT_OVERRIDE}Sara Mohammed`)).toBe('Sara M.');
      expect(publicReviewerName(`${RIGHT_TO_LEFT_OVERRIDE}${ZERO_WIDTH_SPACE}`)).toBeNull();
    });
  });

  describe('a very long first word is cut', () => {
    test('English: 24 characters at most, then the initial', () => {
      const shown = publicReviewerName(`${'a'.repeat(40)} Smith`);
      expect(shown).toBe(`A${'a'.repeat(23)} S.`);
    });

    test('a single long word', () => {
      const shown = publicReviewerName('b'.repeat(200)) as string;
      expect([...shown]).toHaveLength(24);
    });

    test('Arabic: counted in letters, not bytes', () => {
      const shown = publicReviewerName(`${'س'.repeat(60)} محمد`) as string;
      expect(shown).toBe(`${'س'.repeat(24)} م.`);
    });
  });

  describe('what never comes out', () => {
    // [account name, its last word]
    const accounts: Array<[string, string]> = [
      ['Sara Mohammed', 'Mohammed'],
      ['sara mohammed', 'mohammed'],
      ['SARA MOHAMMED', 'MOHAMMED'],
      ['Sara Ahmed Al-Kuwari', 'Al-Kuwari'],
      ['سارة محمد', 'محمد'],
      ['سارة بنت محمد الكواري', 'الكواري'],
      ['Sara2 M0hammed99', 'M0hammed99'],
      ['Sara Mohammed 55512345', 'Mohammed'],
      ["Aisha O'Connor", "O'Connor"],
      [`${'x'.repeat(50)} Fernandez`, 'Fernandez'],
    ];

    test.each(accounts)('%j: no "@", no digit, not the full last word', (fullName, lastWord) => {
      const shown = publicReviewerName(fullName);
      expect(shown).not.toBeNull();
      expect(shown).not.toContain('@');
      expect(shown).not.toMatch(/\p{N}/u);
      expect((shown as string).toLowerCase()).not.toContain(lastWord.toLowerCase());
      // First name, a space, one letter, a dot.
      expect(shown).toMatch(/^[\p{L}\p{M}'’-]{1,24} \p{L}\.$/u);
    });

    test.each([
      ['sara@example.com'],
      ['sara.mohammed@example.com'],
      ['Sara <sara@example.com>'],
      ['+974 5551 2345'],
      ['Sara 55512345'],
      ['55512345 Sara'],
      ['Sara Mohammed 0097455512345'],
      ['٥٥٥١٢٣٤٥ سارة'],
    ])('%j: neither the email nor the phone number', (fullName) => {
      const shown = publicReviewerName(fullName) ?? '';
      expect(shown).not.toContain('@');
      expect(shown).not.toMatch(/\p{N}/u);
      expect(shown.toLowerCase()).not.toContain('example');
    });
  });

  // A name typed with a dot where the space should be ("sara.mohammed", as in
  // an email address) is still two words: the surname must not be shown whole.
  describe('a dot between the first and the last name', () => {
    test.each([
      ['sara.mohammed', 'mohammed'],
      ['Sara.Mohammed', 'mohammed'],
      ['SARA.MOHAMMED', 'mohammed'],
    ])('%j does not show the full last name', (fullName, lastName) => {
      const shown = publicReviewerName(fullName) ?? '';
      expect(shown.toLowerCase()).not.toContain(lastName);
    });
  });

  describe('punctuation between the words splits them like a space', () => {
    test.each([
      ['sara_mohammed', 'Sara M.'],
      ['Mohammed,Sara', 'Mohammed S.'],
      ['Sara/Mohammed', 'Sara M.'],
      ['سارة.محمد', 'سارة م.'],
    ])('%j → %j', (fullName, shown) => {
      expect(publicReviewerName(fullName)).toBe(shown);
    });

    test('an apostrophe or a hyphen stays inside the word', () => {
      expect(publicReviewerName("Aisha O'Connor")).toBe('Aisha O.');
      expect(publicReviewerName('Anne-Marie Dupont')).toBe('Anne-Marie D.');
      expect(publicReviewerName('Mohammed Al-Kuwari')).toBe('Mohammed A.');
    });
  });

  describe('a title is not the first name, a suffix is not the last name', () => {
    test.each([
      ['Dr. Sara Mansour', 'Sara M.'],
      ['Dr Sara Mansour', 'Sara M.'],
      ['MR. JOHN SMITH', 'John S.'],
      ['Mrs Fatima Al-Kuwari', 'Fatima A.'],
      ['Eng. Ahmed Hassan', 'Ahmed H.'],
      ['د. سارة منصور', 'سارة م.'],
      ['م. أحمد حسن', 'أحمد ح.'],
      ['الدكتورة سارة منصور', 'سارة م.'],
      ['John Smith Jr.', 'John S.'],
      ['John Smith III', 'John S.'],
      ['Dr. John Smith PhD', 'John S.'],
    ])('%j → %j', (fullName, shown) => {
      expect(publicReviewerName(fullName)).toBe(shown);
    });

    // With only two words, dropping one would leave a surname standing alone.
    test.each([
      ['Dr. Mansour', 'Dr M.'],
      ['Mr Smith', 'Mr S.'],
      ['John Jr.', 'John J.'],
      ['د. منصور', 'د م.'],
    ])('two words are kept as they are: %j → %j', (fullName, shown) => {
      expect(publicReviewerName(fullName)).toBe(shown);
    });

    test('a word that is also a given name is not treated as a title', () => {
      expect(publicReviewerName('Sheikha Hamad Al-Thani')).toBe('Sheikha A.');
      expect(publicReviewerName('Sheikha Al-Thani')).toBe('Sheikha A.');
    });

    test('a title or a suffix alone is still a single word', () => {
      expect(publicReviewerName('Dr.')).toBe('Dr');
    });
  });
});
