/**
 * The review DTOs through class-validator, with the same options as the
 * global ValidationPipe (whitelist + forbidNonWhitelisted):
 *   ReviewLinkDto / ReviewLinkSubmitDto — the review link without sign-in
 *   CreateReviewDto                     — POST /customer/reviews
 *   ModerateReviewCommentDto            — PATCH /admin/reviews/:id/comment
 *   AdminReviewsQueryDto                — GET /admin/reviews?comment=pending
 */
import 'reflect-metadata'; // class-transformer @Type() needs the metadata reflector
import { validate } from 'class-validator';
import { plainToInstance, type ClassConstructor } from 'class-transformer';
import { ReviewLinkDto, ReviewLinkSubmitDto } from '../../src/catalog/dto/review-link.dto';
import { CreateReviewDto } from '../../src/catalog/dto/create-review.dto';
import { AdminReviewsQueryDto, ModerateReviewCommentDto } from '../../src/admin/dto/review-moderation.dto';
import { REVIEW_COMMENT_MAX } from '../../src/catalog/review-comment';

const REF = 'JDWL-ABC123';
// Shaped and sized like a real token (v1.<22>.<expiry>.<43>). Built from parts: the secret scanners read any key-like text written out in full as a real key.
const TOKEN = ['v1', 'Ab1_'.repeat(5) + 'Zz', 's6kzy0', 'q0W9-'.repeat(8) + 'x0c'].join('.');
const ACTIVITY_ID = '7c1e2d3f-4a5b-4c6d-8e9f-0a1b2c3d4e5f';
const EMOJI = String.fromCodePoint(0x1f600);

/** Names of the properties class-validator refuses, sorted. */
async function errorsFor<T extends object>(cls: ClassConstructor<T>, body: unknown): Promise<string[]> {
  const dto = plainToInstance(cls, body);
  const errors = await validate(dto, { whitelist: true, forbidNonWhitelisted: true });
  return errors.map((e) => e.property).sort();
}

describe('ReviewLinkDto (open and dismiss)', () => {
  test('accepts a reference and a token', async () => {
    expect(await errorsFor(ReviewLinkDto, { ref: REF, token: TOKEN })).toEqual([]);
  });

  test('the reference is a string of at most 100 characters', async () => {
    expect(await errorsFor(ReviewLinkDto, { ref: 'x'.repeat(100), token: TOKEN })).toEqual([]);
    expect(await errorsFor(ReviewLinkDto, { ref: 'x'.repeat(101), token: TOKEN })).toEqual(['ref']);
  });

  test('the token is a string of at most 500 characters', async () => {
    expect(await errorsFor(ReviewLinkDto, { ref: REF, token: 'x'.repeat(500) })).toEqual([]);
    expect(await errorsFor(ReviewLinkDto, { ref: REF, token: 'x'.repeat(501) })).toEqual(['token']);
  });

  // Whether the two are well formed is for the service: a malformed link gets
  // the same answer as a tampered one, so the DTO lets any short string in.
  test('any short string passes the DTO, well formed or not', async () => {
    expect(await errorsFor(ReviewLinkDto, { ref: 'not-a-ref', token: 'not-a-token' })).toEqual([]);
  });

  test.each([
    ['missing', undefined],
    ['null', null],
    ['a number', 12345],
    ['an array', [REF]],
    ['an object', { $ne: '' }],
    ['a boolean', true],
  ])('a reference that is %s is refused', async (_label, ref) => {
    expect(await errorsFor(ReviewLinkDto, { ref, token: TOKEN })).toEqual(['ref']);
  });

  test.each([
    ['missing', undefined],
    ['null', null],
    ['a number', 12345],
    ['an array', [TOKEN]],
    ['an object', { $ne: '' }],
    ['a boolean', true],
  ])('a token that is %s is refused', async (_label, token) => {
    expect(await errorsFor(ReviewLinkDto, { ref: REF, token })).toEqual(['token']);
  });

  test('an empty body is refused', async () => {
    expect(await errorsFor(ReviewLinkDto, {})).toEqual(['ref', 'token']);
  });

  test.each([['customerId'], ['bookingId'], ['rating'], ['comment'], ['mode']])(
    'the extra field "%s" is refused',
    async (field) => {
      expect(await errorsFor(ReviewLinkDto, { ref: REF, token: TOKEN, [field]: 1 })).toEqual([field]);
    },
  );
});

describe('ReviewLinkSubmitDto', () => {
  const base = { ref: REF, token: TOKEN };

  test.each([[1], [2], [3], [4], [5]])('accepts a rating of %i', async (rating) => {
    expect(await errorsFor(ReviewLinkSubmitDto, { ...base, rating })).toEqual([]);
  });

  test.each([
    ['zero', 0],
    ['six', 6],
    ['a negative number', -1],
    ['a half star', 4.5],
    ['a string', '5'],
    ['null', null],
    ['missing', undefined],
    ['not a number', NaN],
    ['infinity', Infinity],
    ['an array', [5]],
    ['a boolean', true],
  ])('a rating that is %s is refused', async (_label, rating) => {
    expect(await errorsFor(ReviewLinkSubmitDto, { ...base, rating })).toEqual(['rating']);
  });

  test('the comment is optional', async () => {
    expect(await errorsFor(ReviewLinkSubmitDto, { ...base, rating: 5 })).toEqual([]);
    expect(await errorsFor(ReviewLinkSubmitDto, { ...base, rating: 5, comment: undefined })).toEqual([]);
    expect(await errorsFor(ReviewLinkSubmitDto, { ...base, rating: 5, comment: null })).toEqual([]);
    expect(await errorsFor(ReviewLinkSubmitDto, { ...base, rating: 5, comment: '' })).toEqual([]);
  });

  test('a comment in English or Arabic is accepted', async () => {
    expect(await errorsFor(ReviewLinkSubmitDto, { ...base, rating: 5, comment: 'Great trip, thank you!' })).toEqual([]);
    expect(await errorsFor(ReviewLinkSubmitDto, { ...base, rating: 5, comment: 'رحلة رائعة، شكرًا لكم' })).toEqual([]);
  });

  test('a comment is at most 500 characters', async () => {
    expect(REVIEW_COMMENT_MAX).toBe(500);
    expect(await errorsFor(ReviewLinkSubmitDto, { ...base, rating: 5, comment: 'x'.repeat(500) })).toEqual([]);
    expect(await errorsFor(ReviewLinkSubmitDto, { ...base, rating: 5, comment: 'x'.repeat(501) })).toEqual(['comment']);
    expect(await errorsFor(ReviewLinkSubmitDto, { ...base, rating: 5, comment: 'س'.repeat(500) })).toEqual([]);
    expect(await errorsFor(ReviewLinkSubmitDto, { ...base, rating: 5, comment: 'س'.repeat(501) })).toEqual(['comment']);
  });

  test('an emoji counts as one character', async () => {
    expect(await errorsFor(ReviewLinkSubmitDto, { ...base, rating: 5, comment: EMOJI.repeat(500) })).toEqual([]);
    expect(await errorsFor(ReviewLinkSubmitDto, { ...base, rating: 5, comment: EMOJI.repeat(501) })).toEqual(['comment']);
  });

  test.each([
    ['a number', 42],
    ['an array', ['Great trip']],
    ['an object', { text: 'Great trip' }],
    ['a boolean', true],
  ])('a comment that is %s is refused', async (_label, comment) => {
    expect(await errorsFor(ReviewLinkSubmitDto, { ...base, rating: 5, comment })).toEqual(['comment']);
  });

  test('the reference and the token keep their limits', async () => {
    expect(await errorsFor(ReviewLinkSubmitDto, { rating: 5 })).toEqual(['ref', 'token']);
    expect(await errorsFor(ReviewLinkSubmitDto, { ref: 'x'.repeat(101), token: 'x'.repeat(501), rating: 5 })).toEqual(['ref', 'token']);
  });

  test.each([['text'], ['commentStatus'], ['commentFlags'], ['customerId'], ['activityId'], ['bookingId'], ['vendorReply']])(
    'the extra field "%s" is refused: the link sets the stars and the comment, nothing else',
    async (field) => {
      expect(await errorsFor(ReviewLinkSubmitDto, { ...base, rating: 5, [field]: 'APPROVED' })).toEqual([field]);
    },
  );
});

describe('CreateReviewDto (signed-in customer)', () => {
  const base = { activityId: ACTIVITY_ID };

  test.each([[1], [2], [3], [4], [5]])('accepts a rating of %i', async (rating) => {
    expect(await errorsFor(CreateReviewDto, { ...base, rating })).toEqual([]);
  });

  test.each([
    ['zero', 0],
    ['six', 6],
    ['a half star', 3.5],
    ['a string', '4'],
    ['null', null],
    ['missing', undefined],
  ])('a rating that is %s is refused', async (_label, rating) => {
    expect(await errorsFor(CreateReviewDto, { ...base, rating })).toEqual(['rating']);
  });

  test.each([
    ['missing', undefined],
    ['not a UUID', 'desert-safari'],
    ['a number', 7],
    ['a UUID of another version', '7c1e2d3f-4a5b-1c6d-8e9f-0a1b2c3d4e5f'],
  ])('an activity id that is %s is refused', async (_label, activityId) => {
    expect(await errorsFor(CreateReviewDto, { activityId, rating: 5 })).toEqual(['activityId']);
  });

  test('the comment is optional and at most 500 characters', async () => {
    expect(await errorsFor(CreateReviewDto, { ...base, rating: 5 })).toEqual([]);
    expect(await errorsFor(CreateReviewDto, { ...base, rating: 5, comment: 'Great trip' })).toEqual([]);
    expect(await errorsFor(CreateReviewDto, { ...base, rating: 5, comment: 'رحلة رائعة' })).toEqual([]);
    expect(await errorsFor(CreateReviewDto, { ...base, rating: 5, comment: 'x'.repeat(500) })).toEqual([]);
    expect(await errorsFor(CreateReviewDto, { ...base, rating: 5, comment: EMOJI.repeat(500) })).toEqual([]);
    expect(await errorsFor(CreateReviewDto, { ...base, rating: 5, comment: 'x'.repeat(501) })).toEqual(['comment']);
    expect(await errorsFor(CreateReviewDto, { ...base, rating: 5, comment: 42 })).toEqual(['comment']);
  });

  test.each([['text'], ['commentStatus'], ['commentFlags'], ['commentModeratedAt'], ['customerId'], ['vendorReply']])(
    'the extra field "%s" is refused: a customer cannot set the stored text or the moderation state',
    async (field) => {
      expect(await errorsFor(CreateReviewDto, { ...base, rating: 5, [field]: 'APPROVED' })).toEqual([field]);
    },
  );
});

describe('ModerateReviewCommentDto (admin approve / hide)', () => {
  test.each([['approve'], ['hide']])('accepts "%s"', async (action) => {
    expect(await errorsFor(ModerateReviewCommentDto, { action })).toEqual([]);
  });

  test.each([
    ['another word', 'delete'],
    ['a status instead of an action', 'APPROVED'],
    ['capitals', 'Approve'],
    ['pending', 'pending'],
    ['an empty string', ''],
    ['spaces around it', ' approve '],
    ['null', null],
    ['missing', undefined],
    ['a number', 1],
    ['a boolean', true],
    ['an array', ['approve']],
  ])('an action that is %s is refused', async (_label, action) => {
    expect(await errorsFor(ModerateReviewCommentDto, { action })).toEqual(['action']);
  });

  test.each([['text'], ['commentStatus'], ['rating'], ['commentFlags']])(
    'the extra field "%s" is refused: an admin approves or hides, never rewrites',
    async (field) => {
      expect(await errorsFor(ModerateReviewCommentDto, { action: 'approve', [field]: 'x' })).toEqual([field]);
    },
  );
});

describe('AdminReviewsQueryDto (admin list)', () => {
  test('no filter: every review', async () => {
    expect(await errorsFor(AdminReviewsQueryDto, {})).toEqual([]);
  });

  test('comment=pending is the only filter value', async () => {
    expect(await errorsFor(AdminReviewsQueryDto, { comment: 'pending' })).toEqual([]);
  });

  test.each([['approved'], ['hidden'], ['all'], ['PENDING'], ['Pending'], ['pending,approved'], ['1'], ['']])(
    'comment=%j is refused',
    async (comment) => {
      expect(await errorsFor(AdminReviewsQueryDto, { comment })).toEqual(['comment']);
    },
  );

  test('a repeated parameter (an array) is refused', async () => {
    expect(await errorsFor(AdminReviewsQueryDto, { comment: ['pending', 'pending'] })).toEqual(['comment']);
  });

  test('paging and search still work beside the filter', async () => {
    // Query strings arrive as text; page and limit are turned into numbers.
    const dto = plainToInstance(AdminReviewsQueryDto, { comment: 'pending', page: '2', limit: '50', search: 'safari' });
    expect(await validate(dto, { whitelist: true, forbidNonWhitelisted: true })).toEqual([]);
    expect(dto).toMatchObject({ comment: 'pending', page: 2, limit: 50, search: 'safari' });
    expect(await errorsFor(AdminReviewsQueryDto, { comment: 'pending', limit: '500' })).toEqual(['limit']);
  });
});
