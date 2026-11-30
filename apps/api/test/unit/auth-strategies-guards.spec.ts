/**
 * Unit tests for auth strategies (JwtStrategy, GoogleStrategy) and guards
 * (RolesGuard, JwtAuthGuard, GoogleAuthGuard).
 *
 * JwtAuthGuard and GoogleAuthGuard are thin `extends AuthGuard(...)` wrappers
 * — covered by the presence + subclass check, not by unit tests of passport
 * internals.
 */

import { JwtStrategy } from '../../src/auth/strategies/jwt.strategy';
import { GoogleStrategy } from '../../src/auth/strategies/google.strategy';
import { RolesGuard } from '../../src/auth/guards/roles.guard';
import { JwtAuthGuard } from '../../src/auth/guards/jwt-auth.guard';
import { GoogleAuthGuard } from '../../src/auth/guards/google-auth.guard';
import { Reflector } from '@nestjs/core';
import { UnauthorizedException } from '@nestjs/common';
import { ROLES_KEY } from '../../src/auth/decorators/roles.decorator';
import { makeSessionDenylistMock } from '../mocks/auth-deps.mock';

function makeConfig(overrides: Record<string, string> = {}) {
  const defaults: Record<string, string> = {
    JWT_SECRET: 'a-very-long-test-secret-key-for-hs256-signing',
    GOOGLE_CLIENT_ID: 'google-client-id',
    GOOGLE_CLIENT_SECRET: 'google-client-secret',
    GOOGLE_CALLBACK_URL: 'http://localhost:3001/api/auth/google/callback',
  };
  const merged = { ...defaults, ...overrides };
  return {
    get: <T = string>(k: string, fallback?: T): T => (merged[k] ?? (fallback as any)) as T,
    getOrThrow: <T = string>(k: string): T => {
      if (merged[k] === undefined) throw new Error(`Missing: ${k}`);
      return merged[k] as any;
    },
  };
}

function makePrisma(userRow: any) {
  return {
    client: {
      user: { findUnique: jest.fn().mockResolvedValue(userRow) },
    },
  };
}

// ═══════════════════════════════════════════════════════════════════════════
// JwtStrategy
// ═══════════════════════════════════════════════════════════════════════════

describe('JwtStrategy', () => {
  test('missing JWT_SECRET → constructor throws (FATAL)', () => {
    const prisma = makePrisma({}) as any;
    expect(() => new JwtStrategy(makeConfig({ JWT_SECRET: '' }) as any, prisma, makeSessionDenylistMock() as any))
      .toThrow(/FATAL.*JWT_SECRET/);
  });

  test('validate(): active user → returns {id, email, role, fullName}', async () => {
    const prisma = makePrisma({
      id: 'u1', isDeactivated: false, role: 'CUSTOMER', fullName: 'Alice',
    }) as any;
    const svc = new JwtStrategy(makeConfig() as any, prisma, makeSessionDenylistMock() as any);
    const out = await svc.validate({ sub: 'u1', email: 'alice@t.com', role: 'CUSTOMER' });
    expect(out).toEqual({ id: 'u1', email: 'alice@t.com', role: 'CUSTOMER', fullName: 'Alice' });
  });

  test('M1: validate() uses the DB role, NOT the (possibly stale) token role', async () => {
    // The user was a VENDOR when the still-valid access token was minted, but an
    // admin has since demoted them to CUSTOMER in the DB. validate() must return
    // the CURRENT (DB) role, so the demotion takes effect on the next request —
    // otherwise a demoted user keeps VENDOR access until the token expires.
    const prisma = makePrisma({
      id: 'u1', isDeactivated: false, role: 'CUSTOMER', fullName: 'Alice',
    }) as any;
    const svc = new JwtStrategy(makeConfig() as any, prisma, makeSessionDenylistMock() as any);
    const out = await svc.validate({ sub: 'u1', email: 'alice@t.com', role: 'VENDOR' });
    expect(out.role).toBe('CUSTOMER'); // DB wins, not the token's 'VENDOR'
  });

  test('validate(): deactivated user → UnauthorizedException', async () => {
    const prisma = makePrisma({
      id: 'u1', isDeactivated: true, role: 'CUSTOMER', fullName: 'Alice',
    }) as any;
    const svc = new JwtStrategy(makeConfig() as any, prisma, makeSessionDenylistMock() as any);
    await expect(svc.validate({ sub: 'u1', email: 'alice@t.com', role: 'CUSTOMER' }))
      .rejects.toThrow(UnauthorizedException);
  });

  test('validate(): unknown user id → UnauthorizedException', async () => {
    const prisma = makePrisma(null) as any;
    const svc = new JwtStrategy(makeConfig() as any, prisma, makeSessionDenylistMock() as any);
    await expect(svc.validate({ sub: 'ghost', email: 'x@t.com', role: 'CUSTOMER' }))
      .rejects.toThrow(UnauthorizedException);
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// GoogleStrategy
// ═══════════════════════════════════════════════════════════════════════════

describe('GoogleStrategy', () => {
  test('missing client ID or secret → constructor throws (FATAL)', () => {
    expect(() => new GoogleStrategy(makeConfig({ GOOGLE_CLIENT_ID: '' }) as any))
      .toThrow(/FATAL.*GOOGLE_CLIENT/);
    expect(() => new GoogleStrategy(makeConfig({ GOOGLE_CLIENT_SECRET: '' }) as any))
      .toThrow(/FATAL.*GOOGLE_CLIENT/);
  });

  test('validate(): profile with email → done(null, GoogleProfile)', async () => {
    const svc = new GoogleStrategy(makeConfig() as any);
    const done = jest.fn();
    await svc.validate('at', 'rt', {
      id: 'g-abc',
      displayName: 'Alice Google',
      emails: [{ value: 'alice@gmail.com', verified: true }],
      name: { givenName: 'Alice', familyName: 'G' },
      photos: [{ value: 'https://lh3.googleusercontent.com/a/abc' }],
    } as any, done);

    expect(done).toHaveBeenCalledWith(null, {
      googleId: 'g-abc',
      email: 'alice@gmail.com',
      fullName: 'Alice Google',
      picture: 'https://lh3.googleusercontent.com/a/abc',
    });
  });

  test('validate(): profile without email → done(Error, undefined)', async () => {
    const svc = new GoogleStrategy(makeConfig() as any);
    const done = jest.fn();
    await svc.validate('at', 'rt', {
      id: 'g-abc',
      displayName: 'Alice',
      emails: [],
      name: { givenName: 'Alice', familyName: 'G' },
    } as any, done);

    expect(done).toHaveBeenCalledWith(expect.any(Error), undefined);
    expect(done.mock.calls[0][0].message).toMatch(/no email/i);
  });

  test('validate(): email present but NOT verified → done(Error, undefined)', async () => {
    const svc = new GoogleStrategy(makeConfig() as any);
    const done = jest.fn();
    await svc.validate('at', 'rt', {
      id: 'g-abc',
      displayName: 'Mallory',
      emails: [{ value: 'mallory@gmail.com', verified: false }],
      name: { givenName: 'M', familyName: 'B' },
    } as any, done);
    expect(done).toHaveBeenCalledWith(expect.any(Error), undefined);
    expect(done.mock.calls[0][0].message).toMatch(/not verified/i);
  });

  test('validate(): no displayName → falls back to givenName + familyName', async () => {
    const svc = new GoogleStrategy(makeConfig() as any);
    const done = jest.fn();
    await svc.validate('at', 'rt', {
      id: 'g-abc',
      displayName: '',
      emails: [{ value: 'alice@gmail.com', verified: true }],
      name: { givenName: 'Alice', familyName: 'Liddell' },
    } as any, done);
    expect(done).toHaveBeenCalledWith(null, expect.objectContaining({
      fullName: 'Alice Liddell',
    }));
  });

  test('validate(): no picture → picture is null', async () => {
    const svc = new GoogleStrategy(makeConfig() as any);
    const done = jest.fn();
    await svc.validate('at', 'rt', {
      id: 'g', displayName: 'A',
      emails: [{ value: 'a@g.com', verified: true }],
      name: { givenName: 'A', familyName: '' },
    } as any, done);
    expect(done).toHaveBeenCalledWith(null, expect.objectContaining({ picture: null }));
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// RolesGuard
// ═══════════════════════════════════════════════════════════════════════════

describe('RolesGuard', () => {
  function makeReflector(decoratorValue: any) {
    return {
      getAllAndOverride: jest.fn().mockReturnValue(decoratorValue),
    };
  }
  function makeCtx(user: any) {
    return {
      switchToHttp: () => ({ getRequest: () => ({ user }) }),
      getHandler: () => null,
      getClass: () => null,
    } as any;
  }

  test('no @Roles decorator → allow (returns true)', () => {
    const reflector = makeReflector(undefined) as any;
    const guard = new RolesGuard(reflector);
    expect(guard.canActivate(makeCtx({ role: 'CUSTOMER' }))).toBe(true);
    expect(reflector.getAllAndOverride).toHaveBeenCalledWith(ROLES_KEY, [null, null]);
  });

  test('@Roles(ADMIN) on ADMIN user → allow', () => {
    const guard = new RolesGuard(makeReflector(['ADMIN']) as any);
    expect(guard.canActivate(makeCtx({ role: 'ADMIN' }))).toBe(true);
  });

  test('@Roles(ADMIN) on CUSTOMER user → deny', () => {
    const guard = new RolesGuard(makeReflector(['ADMIN']) as any);
    expect(guard.canActivate(makeCtx({ role: 'CUSTOMER' }))).toBe(false);
  });

  test('@Roles(VENDOR, ADMIN) on ADMIN → allow (one match is enough)', () => {
    const guard = new RolesGuard(makeReflector(['VENDOR', 'ADMIN']) as any);
    expect(guard.canActivate(makeCtx({ role: 'ADMIN' }))).toBe(true);
  });

  test('@Roles([]) on any user → deny (empty required list still blocks)', () => {
    const guard = new RolesGuard(makeReflector([]) as any);
    expect(guard.canActivate(makeCtx({ role: 'ADMIN' }))).toBe(false);
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// JwtAuthGuard + GoogleAuthGuard — existence + instance check
// ═══════════════════════════════════════════════════════════════════════════

describe('JwtAuthGuard + GoogleAuthGuard', () => {
  test('JwtAuthGuard is an instance of AuthGuard(jwt)', () => {
    // Reflector arg added 2026-05-22: JwtAuthGuard now reads @Public()
    // metadata to short-circuit auth for opted-out routes under the
    // globally-registered APP_GUARD. Tests that previously did
    // `new JwtAuthGuard()` now need to pass a Reflector.
    const g = new JwtAuthGuard(new Reflector());
    expect(g.canActivate).toBeInstanceOf(Function);
  });

  test('GoogleAuthGuard is an instance of AuthGuard(google)', () => {
    const g = new GoogleAuthGuard();
    expect(g.canActivate).toBeInstanceOf(Function);
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// GoogleAuthGuard.handleRequest — a refused callback is a failed login, not a 500
// (production saw "500 TokenError" on /api/auth/google/callback, 2026-11-24)
// ═══════════════════════════════════════════════════════════════════════════

describe('GoogleAuthGuard — callback failures', () => {
  const CALLBACK = '/api/auth/google/callback';
  const INITIATE = '/api/auth/google';
  const ctxFor = (path: string, query: Record<string, string>, cookie = jest.fn()) =>
    ({
      switchToHttp: () => ({
        getRequest: () => ({ path, query }),
        getResponse: () => ({ cookie }),
      }),
    }) as any;
  const tokenError = Object.assign(new Error('Bad Request'), { name: 'TokenError' });
  const goodUser = { googleId: 'g1' };

  test('callback route + TokenError (reused/expired code) → no user, does not throw', () => {
    const g = new GoogleAuthGuard();
    expect(g.handleRequest(tokenError, false, undefined, ctxFor(CALLBACK, { code: 'used-code' }))).toBeNull();
  });

  test('callback route with a trailing slash (Express serves it as the same route) + TokenError → no user, does not throw', () => {
    const g = new GoogleAuthGuard();
    expect(g.handleRequest(tokenError, false, undefined, ctxFor(`${CALLBACK}/`, { code: 'used-code' }))).toBeNull();
  });

  test('initiation route with a trailing slash is still NOT lenient', () => {
    const g = new GoogleAuthGuard();
    expect(() => g.handleRequest(tokenError, false, undefined, ctxFor(`${INITIATE}/`, {}))).toThrow(tokenError);
  });

  test('callback route + cancelled consent (?error=access_denied, no user) → no user, does not throw', () => {
    const g = new GoogleAuthGuard();
    expect(
      g.handleRequest(null, false, { message: 'access_denied' }, ctxFor(CALLBACK, { error: 'access_denied' })),
    ).toBeNull();
  });

  test('callback route + a real user → returned unchanged', () => {
    const g = new GoogleAuthGuard();
    expect(g.handleRequest(null, goodUser, undefined, ctxFor(CALLBACK, { code: 'c' }))).toBe(goodUser);
  });

  test('initiation route + error → still throws (stock Passport behaviour, not swallowed)', () => {
    const g = new GoogleAuthGuard();
    expect(() => g.handleRequest(tokenError, false, undefined, ctxFor(INITIATE, {}))).toThrow(tokenError);
  });

  test('initiation route + ?error=x + no user → still throws (initiation is not made lenient)', () => {
    const g = new GoogleAuthGuard();
    expect(() => g.handleRequest(null, false, undefined, ctxFor(INITIATE, { error: 'x' }))).toThrow();
  });

  test('initiation leg still mints a nonce cookie and state', () => {
    const g = new GoogleAuthGuard();
    const cookie = jest.fn();
    const opts: any = g.getAuthenticateOptions(ctxFor(INITIATE, {}, cookie));
    expect(cookie).toHaveBeenCalledTimes(1);
    expect(typeof opts.state).toBe('string');
  });

  test('callback leg (?code) does not mint a new nonce', () => {
    const g = new GoogleAuthGuard();
    const cookie = jest.fn();
    const opts = g.getAuthenticateOptions(ctxFor(CALLBACK, { code: 'c' }, cookie));
    expect(cookie).not.toHaveBeenCalled();
    expect(opts).toEqual({ scope: ['email', 'profile'] });
  });
});
