/**
 * The review-ask email: first ask and reminder, English and Arabic, with the
 * stable review link for the booking and no raw HTML from user data. With the
 * booking's signed token the link carries it (?t=) and opens without sign-in.
 */
import { reviewRequestTemplate } from '../../src/email/templates/review-request';
import { GOOGLE_REVIEW_URL } from '../../src/common/google-review';
import { escapeHtml } from '../../src/email/templates/base';

const data = {
  customerName: 'Sara <b>x</b>',
  activityTitle: 'Desert Safari & Camp',
  activityTitleAr: 'سفاري الصحراء',
  endDate: '2026-11-20T18:00:00.000Z',
  bookingRef: 'JDWL-E2ECMP',
};

describe('reviewRequestTemplate', () => {
  it('English first ask: subject, body, button link and the booking row', () => {
    const r = reviewRequestTemplate(data, 'EN');
    expect(r.subject).toBe('How was Desert Safari & Camp? Rate your experience — AL Jadwal');
    expect(r.html).toContain('How was your experience?');
    expect(r.html).toContain('{{APP_URL}}/review/JDWL-E2ECMP');
    expect(r.html).toContain('Rate your experience');
    expect(r.html).toContain('Desert Safari &amp; Camp');
    expect(r.html).toContain('20 November 2026');
    expect(r.html).not.toContain('<b>x</b>'); // user-supplied text is escaped
    expect(r.text).toContain('Rate your experience: {{APP_URL}}/review/JDWL-E2ECMP');
    expect(r.text).toContain('Reference: JDWL-E2ECMP');
    expect(r.html).toContain('lang="en"');
  });

  it('English reminder: reminder subject and wording', () => {
    const r = reviewRequestTemplate({ ...data, reminder: true }, 'EN');
    expect(r.subject).toBe('A quick rating for Desert Safari & Camp? — AL Jadwal');
    expect(r.html).toContain('Still time for a quick rating');
    expect(r.text).toContain('A few days ago we asked how Desert Safari & Camp went.');
  });

  it('Arabic: Arabic title, Arabic link under /ar, RTL document', () => {
    const r = reviewRequestTemplate(data, 'AR');
    expect(r.subject).toContain('سفاري الصحراء');
    expect(r.html).toContain('{{APP_URL}}/ar/review/JDWL-E2ECMP');
    expect(r.html).toContain('قيّم تجربتك');
    expect(r.html).toContain('dir="rtl"');
    expect(r.text).toContain('المرجع: JDWL-E2ECMP');
    const reminder = reviewRequestTemplate({ ...data, reminder: true }, 'AR');
    expect(reminder.subject).toContain('تقييم سريع');
  });

  it('falls back to the English title when the Arabic one is missing', () => {
    const r = reviewRequestTemplate({ ...data, activityTitleAr: undefined }, 'AR');
    expect(r.subject).toContain('Desert Safari & Camp');
  });

  describe('review link with the signed token (no sign-in)', () => {
    // Shaped like a real token: letters, digits, dot, underscore and dash only.
    // Built from parts: the secret scanners read any key-like text written out in full as a real key.
    const token = ['v1', 'Ab1_'.repeat(5) + 'Zz', 's6kzy0', 'q0W9-'.repeat(8) + 'x0c'].join('.');

    it('English: /review/<ref>?t=<token>, in the button and in the text', () => {
      const r = reviewRequestTemplate({ ...data, reviewToken: token }, 'EN');
      expect(r.html).toContain(`href="{{APP_URL}}/review/JDWL-E2ECMP?t=${token}"`);
      expect(r.text).toContain(`Rate your experience: {{APP_URL}}/review/JDWL-E2ECMP?t=${token}\n`);
    });

    it('Arabic: /ar/review/<ref>?t=<token>', () => {
      const r = reviewRequestTemplate({ ...data, reviewToken: token }, 'AR');
      expect(r.html).toContain(`href="{{APP_URL}}/ar/review/JDWL-E2ECMP?t=${token}"`);
      expect(r.text).toContain(`قيّم تجربتك: {{APP_URL}}/ar/review/JDWL-E2ECMP?t=${token}\n`);
    });

    it.each(['EN', 'AR'] as const)('the reminder carries the token too (%s)', (locale) => {
      const r = reviewRequestTemplate({ ...data, reminder: true, reviewToken: token }, locale);
      const path = locale === 'AR' ? '/ar/review' : '/review';
      expect(r.html).toContain(`href="{{APP_URL}}${path}/JDWL-E2ECMP?t=${token}"`);
      expect(r.text).toContain(`{{APP_URL}}${path}/JDWL-E2ECMP?t=${token}`);
    });

    it('a real token needs no encoding and arrives unchanged', () => {
      expect(encodeURIComponent(token)).toBe(token);
    });

    it('the token is URL-encoded', () => {
      const r = reviewRequestTemplate({ ...data, reviewToken: 'a b&c=d/e?f#g"<h>' }, 'EN');
      const encoded = 'a%20b%26c%3Dd%2Fe%3Ff%23g%22%3Ch%3E';
      expect(r.html).toContain(`href="{{APP_URL}}/review/JDWL-E2ECMP?t=${encoded}"`);
      expect(r.text).toContain(`Rate your experience: {{APP_URL}}/review/JDWL-E2ECMP?t=${encoded}\n`);
      // Nothing of the raw value is left to break out of the link or add a parameter.
      expect(r.html).not.toContain('a b&c=d');
      expect(r.html).not.toContain('<h>');
      expect(r.text).not.toContain('&c=d');
    });

    it.each(['EN', 'AR'] as const)('without a token the link is unchanged (%s)', (locale) => {
      const path = locale === 'AR' ? '/ar/review' : '/review';
      for (const reviewToken of [undefined, '']) {
        const r = reviewRequestTemplate({ ...data, reviewToken }, locale);
        expect(r.html).toContain(`href="{{APP_URL}}${path}/JDWL-E2ECMP"`);
        expect(r.text).toContain(`: {{APP_URL}}${path}/JDWL-E2ECMP\n`);
        expect(r.html).not.toContain('?t=');
        expect(r.text).not.toContain('?t=');
      }
      // Same email as before the token existed.
      expect(reviewRequestTemplate({ ...data, reviewToken: undefined }, locale)).toEqual(reviewRequestTemplate(data, locale));
    });

    it('the token changes the link and nothing else in the email', () => {
      const without = reviewRequestTemplate(data, 'EN');
      const withToken = reviewRequestTemplate({ ...data, reviewToken: token }, 'EN');
      expect(withToken.subject).toBe(without.subject);
      expect(withToken.html.split(`?t=${token}`).join('')).toBe(without.html);
      expect(withToken.text.split(`?t=${token}`).join('')).toBe(without.text);
      // Once in the button, once in the text version; never in the subject.
      expect(withToken.html.split(token)).toHaveLength(2);
      expect(withToken.text.split(token)).toHaveLength(2);
      expect(withToken.subject).not.toContain(token);
    });
  });

  describe('Google review line (one line for everyone, never gated on a rating)', () => {
    const href = `href="${escapeHtml(GOOGLE_REVIEW_URL)}"`;

    it('is the AL Jadwal Google Business Profile review link', () => {
      expect(GOOGLE_REVIEW_URL).toBe('https://search.google.com/local/writereview?placeid=ChIJy7RDC27bRT4R2fRwrnbtxYo');
    });

    it.each([false, true])('English (reminder=%s): line and link under the rating button, in HTML and text', (reminder) => {
      const r = reviewRequestTemplate({ ...data, reminder }, 'EN');
      expect(r.html).toContain('Enjoyed it? A Google review helps other families find us.');
      expect(r.html).toContain(href);
      expect(r.html).toMatch(/Review us on Google<\/a>/);
      // Under the star-rating button.
      expect(r.html.indexOf('Review us on Google')).toBeGreaterThan(r.html.indexOf('{{APP_URL}}/review/JDWL-E2ECMP'));
      expect(r.text).toContain(`Enjoyed it? A Google review helps other families find us. Review us on Google: ${GOOGLE_REVIEW_URL}`);
    });

    it.each([false, true])('Arabic (reminder=%s)', (reminder) => {
      const r = reviewRequestTemplate({ ...data, reminder }, 'AR');
      expect(r.html).toContain('استمتعت بالتجربة؟ تقييمك على Google يساعد العائلات الأخرى في العثور علينا.');
      expect(r.html).toContain(href);
      expect(r.html).toMatch(/قيّمنا على Google<\/a>/);
      expect(r.text).toContain(`قيّمنا على Google: ${GOOGLE_REVIEW_URL}`);
    });

    it('opens in a new tab without leaking the opener', () => {
      const r = reviewRequestTemplate(data, 'EN');
      expect(r.html).toContain(`${href} target="_blank" rel="noopener noreferrer"`);
    });
  });
});
