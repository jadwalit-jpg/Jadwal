/**
 * Display helpers for activity location text.
 *
 * WHY THIS EXISTS
 * ---------------
 * `Activity.locationAddress` is free text the vendor types. In practice many
 * vendors paste the raw coordinates straight out of the map picker, so the
 * stored value is literally "25.2973927, 51.5500061". On 2026-09-07 every
 * activity on the Qatar explore page rendered that way: six cards, six pairs
 * of numbers, no place name anywhere.
 *
 * It is also a SINGLE string with no Arabic counterpart, so it can never be
 * localized — an Arabic visitor saw the English (or numeric) value either way.
 * `Activity.city` carries `nameEn`/`nameAr` and is the field that translates,
 * which is why the shared ActivityCard on the home page has always shown the
 * city and looked correct while the pages with their own inline card markup
 * did not.
 *
 * So: prefer `city` for a short card label, prefer a REAL address on a detail
 * page (where precision is the point), and in both cases refuse to print a
 * bare coordinate pair at a customer.
 */

/**
 * Matches a string that is nothing but a "lat, lng" pair.
 *
 * Anchored at both ends and capped at three integer digits, so it only ever
 * fires on a bare coordinate pair and leaves real addresses that merely
 * contain numbers alone:
 *
 *   "25.2973927, 51.5500061" -> suppressed (this is the bug)
 *   "25.2972, 51.5506"       -> suppressed
 *   "Box Park"               -> kept
 *   "Building 25, Street 51" -> kept (does not start with a number)
 *   "12, 34 Al Sadd Street"  -> kept (trailing text defeats the end anchor)
 */
const COORDINATE_PAIR = /^\s*-?\d{1,3}(\.\d+)?\s*,\s*-?\d{1,3}(\.\d+)?\s*$/;

/**
 * Returns the address only if it is something a human can read as a place.
 * A bare coordinate pair comes back as `null` so callers can fall through to
 * the city name (or, on the detail page, to the map that is already there).
 */
export function displayableAddress(value: string | null | undefined): string | null {
  if (!value) return null;
  return COORDINATE_PAIR.test(value) ? null : value;
}

/**
 * What a customer should see for a listing's address.
 *
 * WHY THIS EXISTS
 * ---------------
 * Vendors also paste a map LINK into the address box. One listing's address was
 * a Google Maps link of about 300 characters: a single "word" with nowhere to
 * break, so the listing page became wider than the phone and iOS zoomed the
 * whole page out. A link is not something a person reads anyway, so it is shown
 * as a short "Open in Google Maps" link and never as raw text.
 */
export interface AddressParts {
  /** The readable part of the address, or null when there is none. */
  text: string | null;
  /** A safe http(s) link found in the address, or null. */
  url: string | null;
  /** True when `url` points at Google Maps (the label names it). */
  isGoogleMaps: boolean;
}

// A link with a scheme, a bare "www." link, or one of the short Google Maps
// hosts typed without a scheme. Stops at whitespace and at characters that
// cannot be part of a pasted link.
const LINK_IN_TEXT =
  /(?:https?:\/\/|www\.|maps\.app\.goo\.gl\/|goo\.gl\/maps\/|maps\.google\.)[^\s<>"'،؛]+/gi;

// Punctuation that follows a link in a sentence but is not part of it.
const TRAILING_PUNCTUATION = /[.,;:!?)\]}»]+$/;

function isGoogleMapsUrl(url: URL): boolean {
  const host = url.hostname.toLowerCase().replace(/^www\./, '');
  if (host === 'maps.app.goo.gl') return true;
  if (host === 'goo.gl' || host === 'g.co') return url.pathname.startsWith('/maps');
  if (/^maps\.google\.[a-z.]+$/.test(host)) return true;
  if (/^google\.[a-z.]+$/.test(host)) return url.pathname.startsWith('/maps');
  return false;
}

/** Parses a pasted link; only http(s) links to a real host are accepted. */
function safeLink(raw: string): URL | null {
  const trimmed = raw.replace(TRAILING_PUNCTUATION, '');
  const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  try {
    const url = new URL(withScheme);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
    if (!url.hostname.includes('.')) return null;
    return url;
  } catch {
    return null;
  }
}

/**
 * Splits an address into the part to read and the link to tap.
 *
 *   "Al Ruwais, north coast"                    -> text only (shown as today)
 *   "https://maps.app.goo.gl/abc"               -> link only, Google Maps
 *   "Gate 3, Al Khor https://goo.gl/maps/abc"   -> text "Gate 3, Al Khor" + link
 *   "25.2973927, 51.5500061"                    -> nothing (see displayableAddress)
 */
export function addressParts(value: string | null | undefined): AddressParts {
  const none: AddressParts = { text: null, url: null, isGoogleMaps: false };
  const readable = displayableAddress(value);
  if (!readable) return none;

  let link: URL | null = null;
  const rest = readable.replace(LINK_IN_TEXT, (match) => {
    const parsed = safeLink(match);
    if (!parsed) return match;
    link = link ?? parsed;
    return ' ';
  });

  // What is left once links are removed: tidy the separators around the gap.
  const tidied = rest
    .replace(/\s+/g, ' ')
    .replace(/^[\s\-–—|:،,;]+|[\s\-–—|:،,;]+$/g, '')
    .trim();
  const text = tidied && displayableAddress(tidied) ? tidied : null;

  if (!link) return { text, url: null, isGoogleMaps: false };
  const found: URL = link;
  return { text, url: found.toString(), isGoogleMaps: isGoogleMapsUrl(found) };
}
