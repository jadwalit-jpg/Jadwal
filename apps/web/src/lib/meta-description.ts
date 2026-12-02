/**
 * Meta / social description from free text (listing descriptions), clamped to
 * what search results show without cutting a word in half:
 *   1. the longest run of FULL sentences that fits in `max` characters;
 *   2. if not even the first sentence fits, the text up to the last full word;
 * never with an ellipsis. English and Arabic: sentences end in . ! ? or ؟
 * (Arabic question mark), followed by a space or the end of the text, so a
 * price like "QAR 1.5" is not a sentence end.
 */

export const META_DESCRIPTION_MAX = 155;

// Sentence end: terminator, optional closing quote/bracket, then space or end.
const SENTENCE_END = /[.!?؟]["'”’»)\]]*(?=\s|$)/g;
// Characters that read badly at the end of a word cut.
const TRAILING_JOINERS = /[\s,;:،؛\-–—(\[«"'“‘/]+$/;

export function metaDescription(raw: string | null | undefined, max = META_DESCRIPTION_MAX): string {
  if (!raw) return '';
  // Strip stray HTML brackets and collapse whitespace (line breaks included).
  const text = raw.replace(/[<>]/g, '').replace(/\s+/g, ' ').trim();
  if (text.length <= max) return text;

  // 1. Last full sentence that fits.
  let sentenceCut = 0;
  for (const m of text.matchAll(SENTENCE_END)) {
    const end = (m.index ?? 0) + m[0].length;
    if (end > max) break;
    sentenceCut = end;
  }
  if (sentenceCut > 0) return text.slice(0, sentenceCut).trim();

  // 2. Last full word that fits (the character after the cut is a space).
  const window = text.slice(0, max + 1);
  const lastSpace = window.lastIndexOf(' ');
  const wordCut = lastSpace > 0 ? text.slice(0, lastSpace) : text.slice(0, max);
  return wordCut.replace(TRAILING_JOINERS, '').trim();
}
