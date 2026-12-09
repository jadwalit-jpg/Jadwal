/**
 * ReviewLinkTokenService — the signed token in a review-ask link
 * (/review/<ref>?t=<token>). It names one booking and an expiry 30 days after
 * the activity ended, nothing else. No DB, no NestJS: the service alone.
 */
import { createHmac } from 'crypto';
import { ConfigService } from '@nestjs/config';
import {
  REVIEW_LINK_VALID_DAYS,
  ReviewLinkTokenService,
  reviewLinkExpiry,
} from '../../src/catalog/review-link-token.service';
import { EmailUnsubscribeTokenService } from '../../src/email/email-unsubscribe-token.service';
import { NotificationService } from '../../src/common/services/notification.service';

function makeConfig(overrides: Record<string, string | undefined> = {}): ConfigService {
  return { get: (key: string) => overrides[key] } as unknown as ConfigService;
}

function makeService(secret?: string): ReviewLinkTokenService {
  return new ReviewLinkTokenService(makeConfig({ UNSUBSCRIBE_TOKEN_SECRET: secret }));
}

// Two test keys, 32 characters or more. Not written out in full: the secret
// scanners read any such text as a real key. Mixed characters on purpose: the
// token made with the first key has a dash and an underscore in it, which the
// tests on the token's shape and on the push link need.
const SECRET = 'Ab1-'.repeat(12);
const OTHER_SECRET = 'Zy9_'.repeat(12);
const BOOKING_ID = '3f2b9c1e-6d4a-4b7c-9e8f-1a2b3c4d5e6f';
const OTHER_BOOKING_ID = '7c1e2d3f-4a5b-4c6d-8e9f-0a1b2c3d4e5f';
const DAY_MS = 24 * 60 * 60 * 1000;
// Booking times are wall-clock times tagged as UTC: this one ended at 18:00.
const END = new Date('2026-12-01T18:00:00.000Z');

/** A valid token for BOOKING_ID, signed with SECRET. */
function issueToken(bookingId = BOOKING_ID, end = END): string {
  const token = makeService(SECRET).issue(bookingId, end);
  if (token === null) throw new Error('no token was issued');
  return token;
}

function failure(result: ReturnType<ReviewLinkTokenService['verify']>): string {
  return result.ok ? 'accepted' : result.reason;
}

describe('reviewLinkExpiry', () => {
  test('a link works for 30 days after the activity ended', () => {
    expect(REVIEW_LINK_VALID_DAYS).toBe(30);
    expect(reviewLinkExpiry(END).toISOString()).toBe('2026-12-31T18:00:00.000Z');
    expect(reviewLinkExpiry(END).getTime() - END.getTime()).toBe(30 * DAY_MS);
  });
});

describe('ReviewLinkTokenService', () => {
  describe('issue then verify', () => {
    test('returns the booking id and an expiry 30 days after the end', () => {
      const svc = makeService(SECRET);
      const token = svc.issue(BOOKING_ID, END);
      expect(typeof token).toBe('string');
      const result = svc.verify(token);
      expect(result).toEqual({ ok: true, bookingId: BOOKING_ID, expiresAt: new Date('2026-12-31T18:00:00.000Z') });
    });

    test('another instance with the same secret accepts it (any server can check a link)', () => {
      const result = makeService(SECRET).verify(issueToken());
      expect(result).toEqual({ ok: true, bookingId: BOOKING_ID, expiresAt: reviewLinkExpiry(END) });
    });

    test('the same booking always gets the same token (the email and the notification carry one link)', () => {
      expect(issueToken()).toBe(issueToken());
    });

    test('another booking, or another end time, gets another token', () => {
      expect(issueToken(OTHER_BOOKING_ID)).not.toBe(issueToken());
      expect(issueToken(BOOKING_ID, new Date(END.getTime() + DAY_MS))).not.toBe(issueToken());
    });

    test('the expiry is kept to the second', () => {
      const svc = makeService(SECRET);
      const result = svc.verify(svc.issue(BOOKING_ID, new Date('2026-12-01T18:00:00.750Z')));
      expect(result.ok && result.expiresAt.toISOString()).toBe('2026-12-31T18:00:00.000Z');
    });

    test('a booking id in capitals comes back in the form the database stores', () => {
      const svc = makeService(SECRET);
      const result = svc.verify(svc.issue(BOOKING_ID.toUpperCase(), END));
      expect(result.ok && result.bookingId).toBe(BOOKING_ID);
    });

    test('nothing is issued for something that is not a booking id', () => {
      const svc = makeService(SECRET);
      expect(svc.issue('JDWL-ABC123', END)).toBeNull();
      expect(svc.issue('', END)).toBeNull();
      expect(svc.issue('3f2b9c1e6d4a4b7c9e8f1a2b3c4d5e6f', END)).toBeNull();
      expect(svc.issue(`${BOOKING_ID}0`, END)).toBeNull();
    });
  });

  describe('shape of the token', () => {
    const token = issueToken();

    test('only letters, digits, dot, underscore and dash', () => {
      expect(token).toMatch(/^[A-Za-z0-9._-]+$/);
      expect(token).toMatch(/^v1\.[A-Za-z0-9_-]{22}\.[0-9a-z]{1,11}\.[A-Za-z0-9_-]{43}$/);
    });

    test('the token these tests and the push tests look at has a dash and an underscore', () => {
      // A rule that forgets either character is only caught by a token that has it.
      expect(token).toContain('-');
      expect(token).toContain('_');
    });

    test('no colon: the in-app notification link refuses colons', () => {
      expect(token).not.toContain(':');
    });

    test('needs no escaping in a URL', () => {
      expect(encodeURIComponent(token)).toBe(token);
      expect(new URL(`https://example.test/review/JDWL-ABC123?t=${token}`).searchParams.get('t')).toBe(token);
    });

    test('about 76 characters, and it does not carry the booking id in clear', () => {
      expect(token.length).toBeGreaterThanOrEqual(70);
      expect(token.length).toBeLessThanOrEqual(80);
      expect(token).not.toContain(BOOKING_ID);
    });

    test('short enough for the 300-character notification link, even with the longest reference', () => {
      const longestRef = `JDWL-${'A'.repeat(24)}`;
      const farFuture = issueToken(BOOKING_ID, new Date('2999-12-31T23:59:59.000Z'));
      expect(`/review/${longestRef}?t=${farFuture}`.length).toBeLessThanOrEqual(300);
      expect(farFuture).toMatch(/^[A-Za-z0-9._-]+$/);
    });

    /** A real NotificationService over a mocked database and a mocked push sender. */
    function makeNotifications() {
      const create = jest.fn().mockResolvedValue({});
      const createMany = jest.fn().mockResolvedValue({});
      const prisma = { client: { notification: { create, createMany } } };
      const webPush = { sendToUser: jest.fn().mockResolvedValue(undefined) };
      const notifications = new NotificationService(prisma as never, webPush as never);
      return { notifications, create, createMany, webPush };
    }

    test('the notification list keeps the link whole; the browser push goes out without the token', async () => {
      const { notifications, create, webPush } = makeNotifications();
      const link = `/review/JDWL-ABC123?t=${token}`;
      await notifications.send({ userId: 'cust-1', type: 'REVIEW_REQUEST', title: 'How was your experience?', message: 'Rate it', link });
      expect(create.mock.calls[0][0].data.link).toBe(link);
      const push = webPush.sendToUser.mock.calls[0][1];
      expect(push.url).toBe('/review/JDWL-ABC123');
      expect(JSON.stringify(push)).not.toContain(token);
      expect(JSON.stringify(push)).not.toContain('t=');
    });

    test('the Arabic link and a link with other parameters lose only the token in the push', async () => {
      const { notifications, webPush } = makeNotifications();
      await notifications.send({ userId: 'cust-1', type: 'REVIEW_REQUEST', title: 't', message: 'm', link: `/ar/review/JDWL-ABC123?t=${token}` });
      await notifications.send({ userId: 'cust-1', type: 'REVIEW_REQUEST', title: 't', message: 'm', link: `/review/JDWL-ABC123?from=email&t=${token}#stars` });
      expect(webPush.sendToUser.mock.calls[0][1].url).toBe('/ar/review/JDWL-ABC123');
      expect(webPush.sendToUser.mock.calls[1][1].url).toBe('/review/JDWL-ABC123?from=email#stars');
    });

    test('a notification sent to many users at once keeps the token out of every push too', async () => {
      const { notifications, createMany, webPush } = makeNotifications();
      const link = `/review/JDWL-ABC123?t=${token}`;
      await notifications.sendToMany({ userIds: ['u1', 'u2'], type: 'REVIEW_REQUEST', title: 't', message: 'm', link });
      expect(createMany.mock.calls[0][0].data.map((d: { link: string }) => d.link)).toEqual([link, link]);
      expect(webPush.sendToUser).toHaveBeenCalledTimes(2);
      for (const call of webPush.sendToUser.mock.calls) {
        expect(call[1].url).toBe('/review/JDWL-ABC123');
        expect(JSON.stringify(call[1])).not.toContain(token);
      }
    });

    test('links without a token reach the push as they are; a link that is not a path on this site is dropped', async () => {
      const { notifications, webPush } = makeNotifications();
      for (const link of ['/bookings', '/admin/bookings?gateway=unconfirmed', '/admin/payouts?tab=requests', '/review/JDWL-ABC123']) {
        await notifications.send({ userId: 'u1', type: 'SYSTEM', title: 't', message: 'm', link });
      }
      expect(webPush.sendToUser.mock.calls.map((c) => c[1].url)).toEqual([
        '/bookings', '/admin/bookings?gateway=unconfirmed', '/admin/payouts?tab=requests', '/review/JDWL-ABC123',
      ]);
      webPush.sendToUser.mockClear();
      await notifications.send({ userId: 'u1', type: 'SYSTEM', title: 't', message: 'm', link: 'https://elsewhere.example/review?t=x' });
      await notifications.send({ userId: 'u1', type: 'SYSTEM', title: 't', message: 'm' });
      expect(webPush.sendToUser.mock.calls.map((c) => c[1].url)).toEqual([undefined, undefined]);
    });

    test('a link the address parser refuses does not stop the notification: the row is written, the push has no link', async () => {
      const { notifications, create, createMany, webPush } = makeNotifications();
      const odd = '/' + String.fromCharCode(92) + ' x';
      await expect(notifications.send({ userId: 'u1', type: 'SYSTEM', title: 't', message: 'm', link: odd })).resolves.toBeUndefined();
      await expect(notifications.sendToMany({ userIds: ['u1', 'u2'], type: 'SYSTEM', title: 't', message: 'm', link: odd })).resolves.toBeUndefined();
      expect(create).toHaveBeenCalledTimes(1);
      expect(createMany).toHaveBeenCalledTimes(1);
      expect(webPush.sendToUser.mock.calls.map((c) => c[1].url)).toEqual([undefined, undefined, undefined]);
    });
  });

  describe('verify refuses', () => {
    const svc = makeService(SECRET);
    const token = issueToken();
    const [version, id, expiry, signature] = token.split('.');

    test('the token it was built from is accepted (so the refusals below mean something)', () => {
      expect(token.split('.')).toHaveLength(4);
      expect(svc.verify([version, id, expiry, signature].join('.')).ok).toBe(true);
    });

    test('a changed booking id', () => {
      const otherId = issueToken(OTHER_BOOKING_ID).split('.')[1];
      expect(otherId).not.toBe(id);
      expect(failure(svc.verify([version, otherId, expiry, signature].join('.')))).toBe('bad_signature');
    });

    test('a changed expiry (a later one from another valid token)', () => {
      const laterExpiry = issueToken(BOOKING_ID, new Date(END.getTime() + 365 * DAY_MS)).split('.')[2];
      expect(laterExpiry).not.toBe(expiry);
      expect(failure(svc.verify([version, id, laterExpiry, signature].join('.')))).toBe('bad_signature');
    });

    test('a changed signature', () => {
      const flipped = (signature[0] === 'A' ? 'B' : 'A') + signature.slice(1);
      expect(failure(svc.verify([version, id, expiry, flipped].join('.')))).toBe('bad_signature');
    });

    test('the signature of another booking', () => {
      const otherSignature = issueToken(OTHER_BOOKING_ID).split('.')[3];
      expect(failure(svc.verify([version, id, expiry, otherSignature].join('.')))).toBe('bad_signature');
    });

    test('any other last character of the signature (no second spelling of the same signature)', () => {
      const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
      const accepted = [...alphabet].filter((last) => svc.verify(`${token.slice(0, -1)}${last}`).ok);
      expect(accepted).toEqual([token.slice(-1)]);
    });

    test('any single changed character, anywhere in the token', () => {
      const accepted: number[] = [];
      for (let i = 0; i < token.length; i++) {
        const replacement = token[i] === 'a' ? 'b' : 'a';
        const changed = token.slice(0, i) + replacement + token.slice(i + 1);
        if (svc.verify(changed).ok) accepted.push(i);
      }
      expect(accepted).toEqual([]);
    });

    test('a truncated token', () => {
      expect(failure(svc.verify(token.slice(0, -1)))).toBe('malformed');
      expect(failure(svc.verify(token.slice(0, 40)))).toBe('malformed');
      expect(failure(svc.verify([version, id, expiry].join('.')))).toBe('malformed');
      expect(failure(svc.verify(`${[version, id, expiry].join('.')}.`))).toBe('malformed');
    });

    test('extra parts', () => {
      expect(failure(svc.verify(`${token}.x`))).toBe('malformed');
      expect(failure(svc.verify(`${token}.${signature}`))).toBe('malformed');
      expect(failure(svc.verify(`x.${token}`))).toBe('malformed');
      expect(failure(svc.verify(`${token}${token}`))).toBe('malformed');
    });

    test('another version prefix', () => {
      expect(failure(svc.verify(['v2', id, expiry, signature].join('.')))).toBe('malformed');
      expect(failure(svc.verify(['V1', id, expiry, signature].join('.')))).toBe('malformed');
    });

    test('an empty string', () => {
      expect(failure(svc.verify(''))).toBe('malformed');
    });

    test('garbage', () => {
      expect(failure(svc.verify('not-a-token'))).toBe('malformed');
      expect(failure(svc.verify('a.b.c.d'))).toBe('malformed');
      expect(failure(svc.verify('....'))).toBe('malformed');
      expect(failure(svc.verify(BOOKING_ID))).toBe('malformed');
      expect(failure(svc.verify('x'.repeat(5000)))).toBe('malformed');
      expect(failure(svc.verify(` ${token}`))).toBe('malformed');
      expect(failure(svc.verify(`${token}\n`))).toBe('malformed');
      expect(failure(svc.verify(`${token}?admin=1`))).toBe('malformed');
    });

    test('anything that is not a string', () => {
      expect(failure(svc.verify(undefined))).toBe('malformed');
      expect(failure(svc.verify(null))).toBe('malformed');
      expect(failure(svc.verify(42))).toBe('malformed');
      expect(failure(svc.verify({ token }))).toBe('malformed');
      expect(failure(svc.verify([token]))).toBe('malformed');
    });

    test('a token signed with a different secret', () => {
      const foreign = makeService(OTHER_SECRET).issue(BOOKING_ID, END) as string;
      expect(foreign).not.toBe(token);
      // Same booking, same expiry: only the signature differs.
      expect(foreign.split('.').slice(0, 3)).toEqual([version, id, expiry]);
      expect(failure(svc.verify(foreign))).toBe('bad_signature');
      expect(failure(makeService(OTHER_SECRET).verify(token))).toBe('bad_signature');
    });
  });

  describe('without the secret', () => {
    const valid = issueToken();

    test.each([
      ['missing', undefined],
      ['empty', ''],
      ['shorter than 32 characters', 'x'.repeat(31)],
      ['only spaces', ' '.repeat(40)],
    ])('%s: nothing is issued and nothing is accepted', (_label, secret) => {
      const svc = makeService(secret);
      expect(svc.issue(BOOKING_ID, END)).toBeNull();
      expect(svc.verify(valid)).toEqual({ ok: false, reason: 'disabled' });
      expect(svc.verify('')).toEqual({ ok: false, reason: 'disabled' });
      expect(svc.verify('not-a-token')).toEqual({ ok: false, reason: 'disabled' });
    });

    test('32 characters are enough', () => {
      const svc = makeService('x'.repeat(32));
      const token = svc.issue(BOOKING_ID, END);
      expect(token).not.toBeNull();
      expect(svc.verify(token).ok).toBe(true);
    });

    test('spaces around the secret do not count', () => {
      expect(makeService(`  ${SECRET}\n`).issue(BOOKING_ID, END)).toBe(valid);
      expect(makeService(` ${'x'.repeat(31)} `).issue(BOOKING_ID, END)).toBeNull();
    });
  });

  describe('the signing key is derived from the secret, not the secret itself', () => {
    const token = issueToken();
    const [version, id, expiry, signature] = token.split('.');
    const payload = [version, id, expiry].join('.');

    test('a signature made with the raw secret is not the token signature, and is refused', () => {
      const rawSigned = createHmac('sha256', SECRET).update(payload).digest('base64url');
      expect(rawSigned).not.toBe(signature);
      expect(failure(makeService(SECRET).verify(`${payload}.${rawSigned}`))).toBe('bad_signature');
    });

    test('the key is HMAC-SHA256 of the label "jadwal.review-link.v1" under the secret (links already sent keep working)', () => {
      const key = createHmac('sha256', SECRET).update('jadwal.review-link.v1').digest();
      expect(createHmac('sha256', key).update(payload).digest('base64url')).toBe(signature);
      // The payload is the booking id as 16 bytes and the expiry in seconds, base 36.
      expect(Buffer.from(id, 'base64url').toString('hex')).toBe(BOOKING_ID.replace(/-/g, ''));
      expect(parseInt(expiry, 36)).toBe(reviewLinkExpiry(END).getTime() / 1000);
    });

    test('a second instance built with a different secret signs differently and refuses the first one', () => {
      const first = makeService(SECRET);
      const second = makeService(OTHER_SECRET);
      const fromSecond = second.issue(BOOKING_ID, END) as string;
      expect(fromSecond.split('.')[3]).not.toBe(signature);
      expect(first.verify(token).ok).toBe(true);
      expect(second.verify(fromSecond).ok).toBe(true);
      expect(failure(second.verify(token))).toBe('bad_signature');
      expect(failure(first.verify(fromSecond))).toBe('bad_signature');
    });

    test('an instance whose secret is the derived key of another does not accept its tokens', () => {
      const derived = createHmac('sha256', SECRET).update('jadwal.review-link.v1').digest('hex');
      expect(failure(makeService(derived).verify(token))).toBe('bad_signature');
    });

    test('a review token is not an unsubscribe token, and the other way round', () => {
      const unsubscribe = new EmailUnsubscribeTokenService(makeConfig({ UNSUBSCRIBE_TOKEN_SECRET: SECRET }));
      expect(unsubscribe.verify(token).ok).toBe(false);
      const unsubscribeToken = unsubscribe.generate(BOOKING_ID, 'sara@example.com');
      expect(unsubscribe.verify(unsubscribeToken).ok).toBe(true);
      expect(makeService(SECRET).verify(unsubscribeToken).ok).toBe(false);
    });
  });
});
