/**
 * Review comments: the optional text a customer adds under the stars.
 *
 * A comment is plain text, at most 500 characters, English or Arabic. It is
 * stored as typed (after cleaning) and shown publicly only once an admin
 * approves it; the stars count straight away whatever happens to the comment.
 * Nothing here ever turns text into a link: links, emails and phone numbers
 * are only flagged so the admin sees them before approving.
 */
export const REVIEW_COMMENT_MAX = 500;

export const COMMENT_PENDING = 'PENDING';
export const COMMENT_APPROVED = 'APPROVED';
export const COMMENT_HIDDEN = 'HIDDEN';
export type CommentStatus = typeof COMMENT_PENDING | typeof COMMENT_APPROVED | typeof COMMENT_HIDDEN;

export type CommentFlag = 'link' | 'email' | 'phone';
const FLAG_ORDER: CommentFlag[] = ['link', 'email', 'phone'];

/**
 * Invisible characters that can disguise or reorder text: control characters
 * (newline and tab are handled apart), bidi embeddings, overrides and
 * isolates, zero-width space, word joiner and the byte-order mark.
 */
const INVISIBLE = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F\u200B\u202A-\u202E\u2060\u2066-\u2069\uFEFF]/g;

/**
 * Characters that draw nothing: format characters (zero-width joiners, soft
 * hyphen, direction marks) and the blank filler letters. Joiners are kept in
 * the stored text (emoji and Persian need them) but never count as content
 * and are ignored when looking for links and phone numbers.
 */
const DRAWS_NOTHING = /[\p{Cf}\u115F\u1160\u3164\uFFA0\u2800]/gu;

/**
 * Combining marks: the variation selectors and the keycap box of an emoji
 * digit, or an accent put on a digit. Kept in the stored text, ignored when
 * looking for links and phone numbers.
 */
const MARKS = /[\p{Mn}\p{Me}]/gu;

/** The comment as stored: trimmed, invisible characters removed, blank runs collapsed. Null when empty. */
export function cleanReviewComment(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const text = raw
    .normalize('NFC')
    .replace(/\r\n?|[\u2028\u2029]/g, '\n')
    .replace(INVISIBLE, '')
    .replace(/[\t\u00A0]/g, ' ')
    .replace(/ {2,}/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  // Only zero-width or blank filler characters: nothing a reader could see, so no comment.
  return text.replace(DRAWS_NOTHING, '').trim().length > 0 ? text : null;
}

/** Length the way a person counts it: one emoji or one Arabic letter is one character. */
export function commentLength(text: string): number {
  return [...text].length;
}

/** An address is looked for from the start of a word only, so a long run of letters is read once, not once per letter. */
const EMAIL = /(?<![^\s@])[^\s@]+@[^\s@]+\.[^\s@]{2,}/g;
const URL_LIKE = /(?:https?:\/\/|www\.)\S+/i;
const BARE_DOMAIN =
  /(?:^|[^\p{L}\p{N}.@-])(?:[a-z0-9-]+\.)+(?:com|net|org|qa|ae|sa|kw|bh|om|io|co|me|ly|info|biz|app|shop|store|online|site|xyz|link|live|tv|uk|us|tours|travel|club|vip|page|bio|gl|ee|cc|gg|ai|eg|jo|lb|tr|pk|eu|de|fr|ru|nl|dev)(?![\p{L}\p{N}-])/iu;
/** A dotted name followed by a path ("youtu.be/abc", "linktr.ee/sara") is a link whatever it ends in. */
const DOMAIN_WITH_PATH = /(?:^|[^\p{L}\p{N}.@-])(?:[a-z0-9-]+\.)+[a-z]{2,}\/\S/iu;
/**
 * What may sit between the digits of a phone number: spaces, brackets, dots,
 * underscores and every kind of dash (hyphen, non-breaking hyphen, en dash,
 * em dash, minus).
 */
const PHONE_SEP = '[\\s()._\u2010-\u2015\u2212-]';
/**
 * 7 to 15 digits, with up to three of those separators between them
 * ("5551 - 2345", "55-12-23-45"), optional + or 00 in front. A slash is not a
 * separator here, so a date written 05/12/2026 is not taken for a phone
 * number. When in doubt the flag is shown: it is a hint for the admin, so a
 * price range (1500 - 2000 QAR) or two short dates joined by a dash get it
 * too, and a phone number followed by a price is never missed.
 */
const PHONE = new RegExp(`(?:\\+|00)?\\d(?:${PHONE_SEP}{0,3}\\d){6,14}`);
/**
 * A date with a four-digit year (20-11-2026, 2026.11.20, 20 - 11 - 2026) is
 * not a phone number: taken out before the digits are counted. A date with a
 * two-digit year needs no rule: alone it has six digits at most, and joined
 * to more digits ("55-12-23-45") it has to be counted.
 */
const DAY_OR_MONTH = '(?:0?[1-9]|[12]\\d|3[01])';
const DATE_SEP = '\\s?[./-]\\s?';
const DATE_LIKE = new RegExp(
  `(?<!\\d)(?:${DAY_OR_MONTH}${DATE_SEP}${DAY_OR_MONTH}${DATE_SEP}(?:19|20)\\d{2}` +
    `|(?:19|20)\\d{2}${DATE_SEP}${DAY_OR_MONTH}${DATE_SEP}${DAY_OR_MONTH})(?!\\d)`,
  'g',
);
/** A range of years standing on its own (2025 - 2026) is not a phone number either. */
const YEAR_RANGE = new RegExp(
  `(?<!\\d${PHONE_SEP}{0,3})(?:19|20)\\d{2}\\s?[-\u2013\u2014]\\s?(?:19|20)\\d{2}(?!${PHONE_SEP}{0,3}\\d)`,
  'g',
);

/** Arabic-Indic (٠-٩) and Persian (۰-۹) digits as 0-9, so "٥٥٥١٢٣٤٥" is seen as a number. */
function asciiDigits(text: string): string {
  return text.replace(/[\u0660-\u0669\u06F0-\u06F9]/g, (d) => String(d.charCodeAt(0) & 0xf));
}

/**
 * What an admin should look at before approving: a link, an email address, a
 * phone number. Worked out from the text each time it is shown to the admin,
 * never stored, so every comment is checked by the rules as they are today.
 */
export function reviewCommentFlags(text: string): CommentFlag[] {
  // Looked for on a copy: full-width letters and digits as plain ones, Arabic
  // digits as 0-9, and nothing invisible and no combining mark left between
  // the characters.
  const t = asciiDigits(text.normalize('NFKC').replace(DRAWS_NOTHING, '').replace(MARKS, ''));
  const found = new Set<CommentFlag>();
  if (new RegExp(EMAIL.source).test(t)) found.add('email');
  // Links are looked for with the emails taken out, so "a@b.com" is one flag, not two.
  const withoutEmails = t.replace(EMAIL, ' ');
  if (URL_LIKE.test(withoutEmails) || BARE_DOMAIN.test(withoutEmails) || DOMAIN_WITH_PATH.test(withoutEmails)) found.add('link');
  if (PHONE.test(withoutEmails.replace(DATE_LIKE, ' ').replace(YEAR_RANGE, ' '))) found.add('phone');
  return FLAG_ORDER.filter((f) => found.has(f));
}

/**
 * The moderation state of a stored review. A comment saved before moderation
 * existed (text, no status) waits for a decision like any new one.
 */
export function effectiveCommentStatus(review: { text: string | null; commentStatus: string | null }): CommentStatus | null {
  if (!review.text || review.text.trim().length === 0) return null;
  if (review.commentStatus === COMMENT_APPROVED || review.commentStatus === COMMENT_HIDDEN) return review.commentStatus;
  return COMMENT_PENDING;
}

/** The comment as the public (and the vendor) may see it: only when approved. */
export function publicComment(review: { text: string | null; commentStatus: string | null }): string | null {
  return effectiveCommentStatus(review) === COMMENT_APPROVED ? review.text : null;
}
