/**
 * Error reports: the request body is redacted before it leaves the server,
 * also when the SDK holds it as raw text (a JSON string), which is how a
 * review-link token or a password typed at sign-in would otherwise get out.
 */
import { scrubRequestData } from '../../src/instrument';

describe('scrubRequestData', () => {
  test('a JSON body held as text: secrets are redacted, the rest is kept', () => {
    const out = scrubRequestData(JSON.stringify({ ref: 'JDWL-ABC123', token: 'v1.secret.part', rating: 5 }));
    expect(typeof out).toBe('string');
    const parsed = JSON.parse(out as string);
    expect(parsed.ref).toBe('JDWL-ABC123');
    expect(parsed.rating).toBe(5);
    expect(parsed.token).not.toBe('v1.secret.part');
    expect(out as string).not.toContain('v1.secret.part');
  });

  test('a password in a sign-in body held as text is redacted', () => {
    const out = scrubRequestData(JSON.stringify({ email: 'sara@example.com', password: 'S3cure!Pass1' })) as string;
    expect(out).not.toContain('S3cure!Pass1');
  });

  test('nested secrets are redacted too', () => {
    const out = scrubRequestData(JSON.stringify({ review: { token: 'v1.secret.part', comment: 'Great trip' } })) as string;
    expect(out).not.toContain('v1.secret.part');
    expect(out).toContain('Great trip');
  });

  test.each([['not json at all token=v1.secret.part'], ['"just a string"'], ['42'], ['null'], ['']])(
    'text that is not a JSON object is dropped whole: %j',
    (body) => {
      expect(scrubRequestData(body)).toBe('[redacted]');
    },
  );

  test('a body already held as an object goes through the same redaction', () => {
    const out = scrubRequestData({ token: 'v1.secret.part', rating: 4 }) as Record<string, unknown>;
    expect(out.rating).toBe(4);
    expect(out.token).not.toBe('v1.secret.part');
  });

  test('no body stays no body', () => {
    expect(scrubRequestData(undefined)).toBeUndefined();
  });
});
