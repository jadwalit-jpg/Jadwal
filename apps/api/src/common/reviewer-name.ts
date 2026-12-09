/**
 * The name shown beside a public review: the first name and the first letter
 * of the last name, "Sara M." / "سارة م.". Built from the account's full name
 * each time a review is read, so it applies to every review, old and new.
 *
 * Returns null when the account has no usable name (empty, an email typed as
 * a name, digits only, an anonymised account); the web then shows "Guest" /
 * "ضيف". The full surname, the email and the phone number never leave here.
 */

/**
 * Punctuation and symbols end a word, like a space does: "Sara.Mansour" and
 * "sara_mansour" are two words, so the surname is never shown in full.
 * Apostrophes and hyphens stay inside a word ("O'Brien", "Al-Kuwari").
 */
const WORD_BREAK = /[^\p{L}\p{M}\p{N}\p{Cf}\s'’-]+/gu;
/** Inside a word, everything except letters, their combining marks, apostrophes and hyphens is dropped (digits, invisible characters). */
const NOT_NAME_CHARS = /[^\p{L}\p{M}'’-]/gu;
const EDGE_PUNCTUATION = /^['’-]+|['’-]+$/g;
const MAX_FIRST_NAME_CHARS = 24;

/**
 * A title in front of the name is not the first name ("Dr. Sara Mansour" is
 * "Sara M.") and a suffix after it is not the surname ("John Smith Jr." is
 * "John S."). Each is skipped only while two words are left without it, so
 * a surname is never left standing alone. Words that are also given names
 * ("Sheikha") are not in the list.
 */
const TITLES = new Set([
  ...['dr', 'mr', 'mrs', 'ms', 'miss', 'eng', 'prof', 'capt'],
  ...['د', 'م', 'أ', 'الدكتور', 'الدكتورة', 'المهندس', 'المهندسة'],
  ...['الأستاذ', 'الأستاذة', 'السيد', 'السيدة', 'الشيخ', 'الشيخة'],
]);
const SUFFIXES = new Set(['jr', 'sr', 'ii', 'iii', 'iv', 'phd']);

/** "SARA" / "sara" → "Sara"; mixed case ("McKay") and scripts without case stay as typed. */
function tidyCase(word: string): string {
  const lower = word.toLocaleLowerCase('en');
  const upper = word.toLocaleUpperCase('en');
  if (lower === upper) return word;
  if (word !== lower && word !== upper) return word;
  return lower
    .split('-')
    .map((part) => {
      const [head, ...rest] = [...part];
      return head ? head.toLocaleUpperCase('en') + rest.join('') : part;
    })
    .join('-');
}

export function publicReviewerName(fullName: string | null | undefined): string | null {
  if (typeof fullName !== 'string') return null;
  const raw = fullName.normalize('NFC');
  // An email or a link typed into the name field is not a name.
  if (raw.includes('@') || /https?:|www\./i.test(raw)) return null;
  // Anonymised accounts (admin "delete user") keep this placeholder name.
  if (/^\s*deleted user\s*$/i.test(raw)) return null;

  const words = raw
    .replace(WORD_BREAK, ' ')
    .split(/\s+/u)
    .map((w) => w.replace(NOT_NAME_CHARS, '').replace(EDGE_PUNCTUATION, ''))
    .filter((w) => /\p{L}/u.test(w));
  while (words.length > 2 && TITLES.has(words[0].toLocaleLowerCase('en'))) words.shift();
  while (words.length > 2 && SUFFIXES.has(words[words.length - 1].toLocaleLowerCase('en'))) words.pop();
  if (words.length === 0) return null;

  const first = tidyCase([...words[0]].slice(0, MAX_FIRST_NAME_CHARS).join(''));
  if (words.length === 1) return first;
  const initial = [...words[words.length - 1]].find((ch) => /\p{L}/u.test(ch));
  return initial ? `${first} ${initial.toLocaleUpperCase('en')}.` : first;
}
