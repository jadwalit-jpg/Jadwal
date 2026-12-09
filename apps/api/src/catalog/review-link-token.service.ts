import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHmac, timingSafeEqual } from 'crypto';

/** A review link works until this many days after the activity ended. */
export const REVIEW_LINK_VALID_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TOKEN = /^v1\.([A-Za-z0-9_-]{22})\.([0-9a-z]{1,11})\.([A-Za-z0-9_-]{43})$/;

/** When the link for a booking that ended at `endDatetime` stops working (same wall-clock frame as the booking). */
export function reviewLinkExpiry(endDatetime: Date): Date {
  return new Date(endDatetime.getTime() + REVIEW_LINK_VALID_DAYS * DAY_MS);
}

export type ReviewLinkVerify =
  | { ok: true; bookingId: string; expiresAt: Date }
  | { ok: false; reason: 'malformed' | 'bad_signature' | 'disabled' };

/**
 * The signed token in a review-ask link (`/review/<ref>?t=<token>`): it lets
 * the person who received the email or the notification rate that ONE booking
 * without signing in. It is not a session: it carries only the booking id and
 * an expiry, opens no account data and cannot be used for any other booking.
 *
 * Format: `v1.<booking id>.<expiry>.<HMAC-SHA256>`, all URL-safe, no colon
 * (in-app notification links reject colons), about 80 characters.
 *
 * Key: derived from UNSUBSCRIBE_TOKEN_SECRET, the existing key for signed
 * links in emails (at least 32 characters, checked at boot in every
 * environment). The derivation label keeps the two kinds of token apart: an
 * unsubscribe token can never pass as a review token, or the other way round.
 * No new secret. Without the secret (some test rigs) no token is issued and
 * none is accepted; the link then works with sign-in, as before.
 */
@Injectable()
export class ReviewLinkTokenService {
  private readonly key: Buffer | null;

  constructor(config: ConfigService) {
    const secret = (config.get<string>('UNSUBSCRIBE_TOKEN_SECRET') ?? '').trim();
    this.key = secret.length >= 32 ? createHmac('sha256', secret).update('jadwal.review-link.v1').digest() : null;
  }

  private sign(payload: string): string {
    return createHmac('sha256', this.key as Buffer).update(payload).digest('base64url');
  }

  /** A token for this booking, or null when signing is not configured. */
  issue(bookingId: string, endDatetime: Date): string | null {
    if (!this.key || !UUID.test(bookingId)) return null;
    const id = Buffer.from(bookingId.replace(/-/g, ''), 'hex').toString('base64url');
    const exp = Math.floor(reviewLinkExpiry(endDatetime).getTime() / 1000).toString(36);
    const payload = `v1.${id}.${exp}`;
    return `${payload}.${this.sign(payload)}`;
  }

  /**
   * Checks the signature only. The caller still has to check that the booking
   * exists, matches the reference in the link, and that the link has not
   * expired.
   */
  verify(token: unknown): ReviewLinkVerify {
    if (!this.key) return { ok: false, reason: 'disabled' };
    if (typeof token !== 'string' || token.length > 128) return { ok: false, reason: 'malformed' };
    const m = TOKEN.exec(token);
    if (!m) return { ok: false, reason: 'malformed' };
    const [, id, exp, sig] = m;
    const expected = Buffer.from(this.sign(`v1.${id}.${exp}`));
    const given = Buffer.from(sig);
    if (given.length !== expected.length || !timingSafeEqual(given, expected)) return { ok: false, reason: 'bad_signature' };
    const hex = Buffer.from(id, 'base64url').toString('hex');
    if (hex.length !== 32) return { ok: false, reason: 'malformed' };
    const bookingId = `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
    const seconds = parseInt(exp, 36);
    if (!Number.isSafeInteger(seconds) || seconds <= 0) return { ok: false, reason: 'malformed' };
    return { ok: true, bookingId, expiresAt: new Date(seconds * 1000) };
  }
}
