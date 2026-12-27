/**
 * Meta descriptions on activity pages were cut at a fixed length with "…" in
 * the middle of a word (live: "...from Sealine Beac…"). They now end at the
 * last full sentence within 155 characters, else at the last full word, with
 * no ellipsis — in English and Arabic.
 */
import { META_DESCRIPTION_MAX, metaDescription } from '@/lib/meta-description';

const S1 = 'Spend the night in the dunes at Sealine Camp with dinner, a bonfire and a sky full of stars.'; // 92
const S2 = 'Pickup is from Sealine Beach Resort at 3pm.'; // 43 → 136 with the space
const S3 = 'Children under three go free and families get a private tent with air conditioning.';

describe('metaDescription', () => {
  it('max is 155', () => expect(META_DESCRIPTION_MAX).toBe(155));

  it('short text is returned whole, tidied', () => {
    expect(metaDescription('  Desert   safari\nwith <b>dinner</b>. ')).toBe('Desert safari with bdinner/b.');
    expect(metaDescription(null)).toBe('');
    expect(metaDescription('')).toBe('');
  });

  it('text of exactly 155 characters is untouched', () => {
    const t = 'a'.repeat(150) + ' bcd.';
    expect(t).toHaveLength(155);
    expect(metaDescription(t)).toBe(t);
  });

  it('cuts after the last full sentence that fits (the live "Sealine Beac…" case)', () => {
    const out = metaDescription(`${S1} ${S2} ${S3}`);
    expect(out).toBe(`${S1} ${S2}`);
    expect(out.length).toBeLessThanOrEqual(155);
    expect(out).not.toContain('…');
  });

  it('a sentence ending exactly at 155 is kept', () => {
    const first = 'x'.repeat(150) + ' abc.'; // 155
    expect(metaDescription(`${first} Next sentence.`)).toBe(first);
  });

  it('! and ? end sentences too, and closing quotes stay with them', () => {
    expect(metaDescription(`${S1.replace(/\.$/, '!')} ${S2} ${S3}`)).toBe(`${S1.replace(/\.$/, '!')} ${S2}`);
    const quoted = `${S1} Guests call it "the best night in Qatar." ${S3}`;
    expect(metaDescription(quoted)).toBe(`${S1} Guests call it "the best night in Qatar."`);
  });

  it('a decimal or a domain is not a sentence end', () => {
    const t = `Rates from QAR 1.5k per group on jadwal.qa for up to twenty people with a private guide, dinner and drinks included and pickup ${'from Doha '.repeat(5)}today.`;
    const out = metaDescription(t);
    expect(out).not.toMatch(/QAR 1\.$/);
    expect(out).not.toMatch(/jadwal\.$/);
    expect(out.length).toBeLessThanOrEqual(155);
  });

  it('no sentence fits → last full word, no ellipsis, no dangling comma', () => {
    const words = 'Desert safari with dune bashing, sandboarding, camel rides, a barbecue dinner under the stars, henna, shisha, belly dancing and a stop at the Inland Sea, all in one trip';
    expect(words.length).toBeGreaterThan(155);
    const out = metaDescription(words);
    expect(out.length).toBeLessThanOrEqual(155);
    expect(words.startsWith(out)).toBe(true);
    expect(words[out.length]).toMatch(/[\s,]/); // ended on a whole word
    expect(out).not.toMatch(/[,…]$/);
  });

  it('one enormous word is cut hard at 155, still without an ellipsis', () => {
    const out = metaDescription('x'.repeat(400));
    expect(out).toBe('x'.repeat(155));
  });

  describe('Arabic', () => {
    const A1 = 'اقضِ ليلة في الكثبان الرملية في مخيم سيلين مع العشاء والنار والسماء المليئة بالنجوم.';
    const A2 = 'هل تبحث عن تجربة عائلية؟';
    const A3 = 'الأطفال دون الثالثة مجاناً، وتحصل العائلات على خيمة خاصة مكيّفة مع حمام خاص وإطلالة على البحر الداخلي.';

    it('cuts after the last full sentence, including one ending in ؟', () => {
      const out = metaDescription(`${A1} ${A2} ${A3}`);
      expect(out).toBe(`${A1} ${A2}`);
      expect(out.length).toBeLessThanOrEqual(155);
    });

    it('no sentence fits → last full word, no trailing Arabic comma', () => {
      const long = 'سفاري صحراوي مع التطعيس والتزلج على الرمال وركوب الجمال، وعشاء شواء تحت النجوم، والحناء، والشيشة، وعرض رقص، وتوقف عند البحر الداخلي، كل ذلك في رحلة واحدة مع مرشد خبير';
      expect(long.length).toBeGreaterThan(155);
      const out = metaDescription(long);
      expect(out.length).toBeLessThanOrEqual(155);
      expect(long.startsWith(out)).toBe(true);
      expect(long[out.length]).toMatch(/[\s،]/);
      expect(out).not.toMatch(/[،…]$/);
    });
  });
});
