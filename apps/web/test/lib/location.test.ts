import { addressParts, displayableAddress } from '@/lib/location';

/**
 * Guards the fix for the 2026-09-07 report that the explore page showed
 * "Public Al Safliya Island Water Sports / 25.2973927, 51.5500061" instead of
 * a place name. Every activity on that page was affected, not just the one.
 *
 * The risk in a regex like this is over-matching: suppressing a real address
 * that happens to contain numbers would silently hide genuine location info
 * from customers, which is a worse bug than the one being fixed. Most of the
 * cases below exist to pin that down.
 */
describe('displayableAddress', () => {
  describe('suppresses bare coordinate pairs', () => {
    it.each([
      ['25.2973927, 51.5500061', 'the exact value seen live on explore'],
      ['25.2972, 51.5506', 'the value on the other five cards'],
      ['25.2972,51.5506', 'no space after the comma'],
      ['25.2972 , 51.5506', 'spaces either side of the comma'],
      ['  25.2972, 51.5506  ', 'surrounding whitespace'],
      ['-33.8688, 151.2093', 'negative latitude'],
      ['25, 51', 'integer pair with no decimal part'],
    ])('%s (%s)', (input) => {
      expect(displayableAddress(input)).toBeNull();
    });
  });

  describe('keeps anything a human would read as a place', () => {
    it.each([
      ['Box Park', 'the city name this page should have shown'],
      ['Building 25, Street 51', 'starts with a word, so not a coordinate'],
      ['12, 34 Al Sadd Street', 'trailing text defeats the end anchor'],
      ['Villa 12, Zone 3, Doha', 'numbers inside a real address'],
      ['Gate 4, Lusail Marina', 'a genuine meeting point'],
      ['ميناء الدوحة القديم', 'Arabic address text'],
      ['25.2972', 'a lone number is not a pair — leave it alone'],
      ['1234.5, 51.5', 'four integer digits is out of latitude range'],
    ])('%s (%s)', (input) => {
      expect(displayableAddress(input)).toBe(input);
    });
  });

  describe('handles absent values', () => {
    it.each([
      ['null', null],
      ['undefined', undefined],
      ['empty string', ''],
    ])('%s becomes null', (_label, input) => {
      expect(displayableAddress(input)).toBeNull();
    });
  });
});

describe('addressParts', () => {
  it('leaves a plain address as text, exactly as before', () => {
    expect(addressParts('Al Ruwais, north coast')).toEqual({
      text: 'Al Ruwais, north coast',
      url: null,
      isGoogleMaps: false,
    });
  });

  it('turns a pasted Google Maps short link into a link with no text', () => {
    expect(addressParts('https://maps.app.goo.gl/N2aorBsQz9wB57iE8')).toEqual({
      text: null,
      url: 'https://maps.app.goo.gl/N2aorBsQz9wB57iE8',
      isGoogleMaps: true,
    });
  });

  it('handles the long google.com/maps link that widened the page', () => {
    const long =
      'https://www.google.com/maps/place/North+Villa/@26.1,51.2,17z/data=' + '!3m1!4b1!4m6!3m5'.repeat(15);
    const parts = addressParts(long);
    expect(parts.text).toBeNull();
    expect(parts.url).toBe(long);
    expect(parts.isGoogleMaps).toBe(true);
  });

  it('keeps the words and lifts the link out when both are present', () => {
    expect(addressParts('Gate 3, Al Khor - https://goo.gl/maps/abc123.')).toEqual({
      text: 'Gate 3, Al Khor',
      url: 'https://goo.gl/maps/abc123',
      isGoogleMaps: true,
    });
    expect(addressParts('الرويس، شمال قطر: https://maps.google.com/?q=26.1,51.2')).toEqual({
      text: 'الرويس، شمال قطر',
      url: 'https://maps.google.com/?q=26.1,51.2',
      isGoogleMaps: true,
    });
  });

  it('accepts links typed without a scheme', () => {
    expect(addressParts('www.google.com/maps/place/Doha')).toEqual({
      text: null,
      url: 'https://www.google.com/maps/place/Doha',
      isGoogleMaps: true,
    });
    expect(addressParts('maps.app.goo.gl/abc')).toEqual({
      text: null,
      url: 'https://maps.app.goo.gl/abc',
      isGoogleMaps: true,
    });
  });

  it('does not call a non-Google link Google Maps', () => {
    const parts = addressParts('https://example.com/where-we-are');
    expect(parts.url).toBe('https://example.com/where-we-are');
    expect(parts.isGoogleMaps).toBe(false);
    // google.com that is not /maps is not a map either
    expect(addressParts('https://www.google.com/search?q=villa').isGoogleMaps).toBe(false);
  });

  it('never returns a link with a scheme other than http or https', () => {
    for (const bad of ['javascript:alert(1)', 'data:text/html,<b>x</b>', 'ftp://example.com/x']) {
      expect(addressParts(bad).url).toBeNull();
    }
  });

  it('returns nothing for empty values and bare coordinates', () => {
    for (const v of [null, undefined, '', '25.2973927, 51.5500061']) {
      expect(addressParts(v)).toEqual({ text: null, url: null, isGoogleMaps: false });
    }
  });

  it('drops coordinates left over next to a link', () => {
    expect(addressParts('25.29, 51.55 https://maps.app.goo.gl/abc')).toEqual({
      text: null,
      url: 'https://maps.app.goo.gl/abc',
      isGoogleMaps: true,
    });
  });
});
