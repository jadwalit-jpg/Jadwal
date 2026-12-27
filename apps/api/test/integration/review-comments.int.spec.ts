/**
 * Review comments against a real DB — the optional text under the stars.
 *
 *   - a comment is stored PENDING; the stars count at once in the listing's
 *     average and count, the comment is not in the public response
 *   - admin Approve shows it on the listing (newest first); Hide removes it
 *     again; the stars count either way
 *   - links, emails and phone numbers are flagged for the admin
 *   - the admin list: the `comment=pending` filter and the `pendingComments`
 *     count; approve/hide refused (400) without a comment, 404 when missing
 *   - more than 500 characters is refused
 *   - the vendor list shows a comment only once it is approved, and a reply
 *     to a review does not return one that is not
 *   - a comment saved before moderation existed (text, no state) waits for a
 *     decision like a new one
 *
 * Through the real services (ReviewsService, AdminService, VendorService,
 * CatalogController) and, for the DTOs and the roles, through HTTP with the
 * production pipes.
 */
import { Test } from '@nestjs/testing';
import { BadRequestException, INestApplication, NotFoundException, ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as request from 'supertest';
import * as crypto from 'crypto';
import { getTestContext, seedReference } from './_setup';
import { AdminController } from '../../src/admin/admin.controller';
import { AdminService } from '../../src/admin/admin.service';
import { CleanupService } from '../../src/common/services/cleanup.service';
import { VendorService } from '../../src/vendor/vendor.service';
import { CatalogController } from '../../src/catalog/catalog.controller';
import { CustomerInteractionController } from '../../src/catalog/customer-interaction.controller';
import { ReviewsService } from '../../src/catalog/reviews.service';
import { ReviewRequestService } from '../../src/catalog/review-request.service';
import { ReviewLinkTokenService } from '../../src/catalog/review-link-token.service';
import { REVIEW_COMMENT_MAX } from '../../src/catalog/review-comment';
import { LoyaltyService } from '../../src/common/services/loyalty.service';
import { UploadService } from '../../src/common/services/upload.service';
import { EmailSuppressionService } from '../../src/email/email-suppression.service';
import { PrismaService } from '../../src/prisma/prisma.service';
import { JwtAuthGuard } from '../../src/auth/guards/jwt-auth.guard';
import { SanitizePipe } from '../../src/common/pipes/sanitize.pipe';
import { AllExceptionsFilter } from '../../src/common/filters/all-exceptions.filter';
import { makeSessionDenylistMock } from '../mocks/auth-deps.mock';

const ctx = getTestContext();

type Seed = Awaited<ReturnType<typeof seedReference>>;
type FakeUser = { id: string; email: string; role: 'ADMIN' | 'VENDOR' | 'CUSTOMER'; fullName: string };

function makeServices() {
  const prismaSvc = { client: ctx.prisma } as any;
  const notifications = { send: jest.fn().mockResolvedValue(undefined), notifyAdmins: jest.fn().mockResolvedValue(undefined), sendToMany: jest.fn().mockResolvedValue(undefined) } as any;
  const cache = { get: jest.fn().mockResolvedValue(null), set: jest.fn().mockResolvedValue(undefined), invalidate: jest.fn().mockResolvedValue(undefined), invalidateMany: jest.fn().mockResolvedValue(undefined) } as any;
  const loyalty = new LoyaltyService(prismaSvc);
  const tokens = new ReviewLinkTokenService({ get: () => undefined } as unknown as ConfigService);
  const lock = { withLeaderLock: jest.fn(async (_k: string, _t: number, fn: () => Promise<unknown>) => fn()) } as any;
  const reviewRequests = new ReviewRequestService(prismaSvc, lock, notifications, tokens);
  return {
    notifications,
    reviewRequests,
    reviews: new ReviewsService(prismaSvc, notifications, reviewRequests, tokens),
    admin: new AdminService(prismaSvc, notifications, loyalty, cache, cache, makeSessionDenylistMock() as any),
    vendor: new VendorService(prismaSvc, notifications, loyalty, cache, makeSessionDenylistMock() as any),
    catalog: new CatalogController(prismaSvc, cache),
  };
}

let seed: Seed;
let adminUser: { id: string; email: string; fullName: string };
let userNo = 0;

/** A customer with a finished booking of the listing, so they may review it. */
async function customerWithBooking(fullName = 'Sara Mohammed', activityId: string = seed.activity.id) {
  userNo += 1;
  const customer = await ctx.prisma.user.create({
    data: { fullName, email: `c${userNo}-${crypto.randomUUID().slice(0, 8)}@test.com`, password: 'x', role: 'CUSTOMER', emailVerified: true },
  });
  const end = new Date('2026-12-01T18:00:00.000Z');
  await ctx.prisma.booking.create({
    data: {
      ref: `JDWL-${crypto.randomUUID().slice(0, 8).toUpperCase()}`, currencyCode: 'QAR', guests: 2, bookingPhone: '+97455123456',
      totalPrice: 195, serviceFee: 5, status: 'COMPLETED', startDatetime: new Date(end.getTime() - 2 * 60 * 60 * 1000), endDatetime: end,
      activityId, customerId: customer.id, vendorId: seed.vendor.id,
    },
  });
  return customer;
}

/** A review through the real service; `minutesAgo` fixes its place in "newest first". */
async function addReview(svc: ReturnType<typeof makeServices>, opts: { rating?: number; comment?: string; minutesAgo?: number; fullName?: string } = {}) {
  const customer = await customerWithBooking(opts.fullName);
  const created = await svc.reviews.create(customer.id, { activityId: seed.activity.id, rating: opts.rating ?? 5, comment: opts.comment });
  if (opts.minutesAgo !== undefined) {
    await ctx.prisma.review.update({ where: { id: created.id }, data: { createdAt: new Date(Date.now() - opts.minutesAgo * 60_000) } });
  }
  return { customer, review: created };
}

/** A row as it was written before comment moderation existed: text, no state. */
async function legacyReview(text: string | null, opts: { rating?: number; minutesAgo?: number } = {}) {
  const customer = await customerWithBooking();
  return ctx.prisma.review.create({
    data: { activityId: seed.activity.id, customerId: customer.id, rating: opts.rating ?? 5, text, createdAt: new Date(Date.now() - (opts.minutesAgo ?? 0) * 60_000) },
  });
}

const listing = (svc: ReturnType<typeof makeServices>): Promise<any> => svc.catalog.getActivityBySlug(seed.activity.slug);
const dbReview = (id: string) => ctx.prisma.review.findUniqueOrThrow({ where: { id } });

// ─── HTTP harness: admin + customer controllers over the real services ─────
let app: INestApplication;
let currentUser: FakeUser = { id: '', email: '', role: 'ADMIN', fullName: 'Admin' };
const http = makeServices();

beforeAll(async () => {
  await ctx.start();
  const moduleRef = await Test.createTestingModule({
    controllers: [AdminController, CustomerInteractionController],
    providers: [
      { provide: AdminService, useValue: http.admin },
      { provide: UploadService, useValue: {} },
      { provide: CleanupService, useValue: {} },
      { provide: EmailSuppressionService, useValue: {} },
      { provide: ReviewsService, useValue: http.reviews },
      { provide: ReviewRequestService, useValue: http.reviewRequests },
      { provide: PrismaService, useValue: { client: ctx.prisma } },
    ],
  })
    .overrideGuard(JwtAuthGuard).useValue({ canActivate: (c: any) => { c.switchToHttp().getRequest().user = currentUser; return true; } })
    .compile();
  app = moduleRef.createNestApplication();
  // Same pipes and error shape as main.ts.
  app.useGlobalFilters(new AllExceptionsFilter());
  app.useGlobalPipes(new SanitizePipe());
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
  await app.init();
}, 30_000);
beforeEach(async () => {
  await ctx.reset();
  seed = await seedReference(ctx.prisma);
  const admin = await ctx.prisma.user.create({
    data: { fullName: 'Admin One', email: 'admin@test.com', password: 'x', role: 'ADMIN', emailVerified: true },
  });
  adminUser = { id: admin.id, email: admin.email, fullName: admin.fullName };
  currentUser = { ...adminUser, role: 'ADMIN' };
});
afterAll(async () => { await app?.close(); await ctx.stop(); });

describe('a review with a comment', () => {
  test('is stored PENDING; the stars count at once in the average and the count; the comment is not in the public response', async () => {
    const svc = makeServices();
    const comment = 'Great trip, the guide was kind and the sunset was beautiful.';
    const { review, customer } = await addReview(svc, { rating: 4, comment });

    expect(review).toEqual(expect.objectContaining({ rating: 4, text: comment, commentStatus: 'PENDING' }));
    const row = await dbReview(review.id);
    expect(row).toEqual(expect.objectContaining({
      activityId: seed.activity.id, customerId: customer.id, rating: 4, text: comment,
      commentStatus: 'PENDING', commentModeratedAt: null, commentModeratedById: null,
    }));

    // The listing page: the stars are in, the words are not.
    const page = await listing(svc);
    expect(page.avgRating).toBe(4);
    expect(page.reviewCount).toBe(1);
    expect(page.reviews).toHaveLength(1);
    expect(page.reviews[0]).toEqual(expect.objectContaining({ id: review.id, rating: 4, text: null }));
    expect(JSON.stringify(page)).not.toContain('the guide was kind');
    expect(JSON.stringify(page)).not.toContain('PENDING');

    // The listing cards (search, category pages) count it too.
    const cards: any = await svc.catalog.getActivities('1', '20', seed.country.id);
    expect(cards.data[0]).toEqual(expect.objectContaining({ id: seed.activity.id, avgRating: 4, reviewCount: 1 }));
    expect(JSON.stringify(cards)).not.toContain('the guide was kind');

    // A second review without a comment: no comment state at all, and it counts as well.
    const second = await addReview(svc, { rating: 5 });
    expect(second.review).toEqual(expect.objectContaining({ rating: 5, text: null, commentStatus: null }));
    const after = await listing(svc);
    expect(after.avgRating).toBe(4.5);
    expect(after.reviewCount).toBe(2);
  });

  test('an Arabic comment is stored as typed and waits for approval like any other', async () => {
    const svc = makeServices();
    const comment = 'رحلة رائعة والمرشد كان لطيفاً جداً';
    const { review } = await addReview(svc, { rating: 5, comment });
    expect(await dbReview(review.id)).toEqual(expect.objectContaining({ text: comment, commentStatus: 'PENDING' }));
    expect((await listing(svc)).reviews[0].text).toBeNull();
  });

  test('spaces around a comment are trimmed; a comment of spaces only is no comment', async () => {
    const svc = makeServices();
    const trimmed = await addReview(svc, { comment: '   Lovely evening.  ' });
    expect(await dbReview(trimmed.review.id)).toEqual(expect.objectContaining({ text: 'Lovely evening.', commentStatus: 'PENDING' }));
    const blank = await addReview(svc, { comment: '   \n  ' });
    expect(await dbReview(blank.review.id)).toEqual(expect.objectContaining({ text: null, commentStatus: null }));
    expect((await svc.admin.getReviews({})).pendingComments).toBe(1);
  });

  test('the vendor is told about the stars only: the pending comment is not in the notification', async () => {
    const svc = makeServices();
    await addReview(svc, { rating: 3, comment: 'The boat was late by an hour.' });
    expect(svc.notifications.send).toHaveBeenCalledTimes(1);
    const sent = svc.notifications.send.mock.calls[0][0];
    expect(sent).toEqual(expect.objectContaining({ userId: seed.vendorUser.id, type: 'REVIEW_RECEIVED' }));
    expect(JSON.stringify(sent)).not.toContain('late by an hour');
  });
});

describe('admin Approve and Hide', () => {
  test('an approved comment is shown on the listing, newest first; the ones still waiting are not', async () => {
    const svc = makeServices();
    const oldest = await addReview(svc, { rating: 5, comment: 'First comment, oldest.', minutesAgo: 30, fullName: 'Sara Mohammed' });
    const middle = await addReview(svc, { rating: 4, comment: 'Second comment, still waiting.', minutesAgo: 20, fullName: 'Khalid Hassan' });
    const newest = await addReview(svc, { rating: 3, comment: 'Third comment, newest.', minutesAgo: 10, fullName: 'سارة محمد' });

    const approved = await svc.admin.moderateReviewComment(oldest.review.id, 'approve', adminUser.id);
    expect(approved).toEqual(expect.objectContaining({
      id: oldest.review.id, rating: 5, text: 'First comment, oldest.', commentStatus: 'APPROVED', commentFlags: [],
      customer: { fullName: 'Sara Mohammed', email: oldest.customer.email }, activity: { titleEn: 'Sample Tour' },
    }));
    await svc.admin.moderateReviewComment(newest.review.id, 'approve', adminUser.id);

    const page = await listing(svc);
    expect(page.reviews.map((r: any) => [r.id, r.text, r.customer.displayName])).toEqual([
      [newest.review.id, 'Third comment, newest.', 'سارة م.'],
      [middle.review.id, null, 'Khalid H.'],
      [oldest.review.id, 'First comment, oldest.', 'Sara M.'],
    ]);
    expect(JSON.stringify(page)).not.toContain('still waiting');
    // All three ratings count, whatever happened to the comments.
    expect(page.reviewCount).toBe(3);
    expect(page.avgRating).toBe(4);

    const row = await dbReview(oldest.review.id);
    expect(row.commentStatus).toBe('APPROVED');
    expect(row.commentModeratedById).toBe(adminUser.id);
    expect(row.commentModeratedAt).toBeInstanceOf(Date);
    expect(row.rating).toBe(5);
    expect(row.text).toBe('First comment, oldest.');
  });

  test('after Hide the comment is gone from the listing again and the stars still count', async () => {
    const svc = makeServices();
    const { review } = await addReview(svc, { rating: 2, comment: 'Not what the photos promised.' });
    await addReview(svc, { rating: 5 });
    await svc.admin.moderateReviewComment(review.id, 'approve', adminUser.id);
    expect((await listing(svc)).reviews.find((r: any) => r.id === review.id).text).toBe('Not what the photos promised.');

    const hidden = await svc.admin.moderateReviewComment(review.id, 'hide', adminUser.id);
    expect(hidden).toEqual(expect.objectContaining({ id: review.id, commentStatus: 'HIDDEN', text: 'Not what the photos promised.', rating: 2 }));

    const page = await listing(svc);
    expect(page.reviews.find((r: any) => r.id === review.id)).toEqual(expect.objectContaining({ rating: 2, text: null }));
    expect(JSON.stringify(page)).not.toContain('photos promised');
    expect(page.reviewCount).toBe(2);
    expect(page.avgRating).toBe(3.5);
    // The admin keeps the text, and the review row itself is untouched.
    expect(await dbReview(review.id)).toEqual(expect.objectContaining({ rating: 2, text: 'Not what the photos promised.', commentStatus: 'HIDDEN' }));
  });

  test('a comment hidden while still waiting is never shown; the admin can change the decision later', async () => {
    const svc = makeServices();
    const { review } = await addReview(svc, { rating: 4, comment: 'Changed my mind about this one.' });
    await svc.admin.moderateReviewComment(review.id, 'hide', adminUser.id);
    expect((await listing(svc)).reviews[0].text).toBeNull();
    expect((await svc.admin.getReviews({})).pendingComments).toBe(0);

    await svc.admin.moderateReviewComment(review.id, 'approve', adminUser.id);
    expect((await listing(svc)).reviews[0].text).toBe('Changed my mind about this one.');
    await svc.admin.moderateReviewComment(review.id, 'hide', adminUser.id);
    expect((await listing(svc)).reviews[0].text).toBeNull();
    expect((await listing(svc)).avgRating).toBe(4);
  });

  test('refused with 400 on a review that has no comment, and with 404 on a review that does not exist', async () => {
    const svc = makeServices();
    const starsOnly = await addReview(svc, { rating: 5 });
    const emptyLegacy = await legacyReview('');
    for (const action of ['approve', 'hide'] as const) {
      await expect(svc.admin.moderateReviewComment(starsOnly.review.id, action, adminUser.id)).rejects.toBeInstanceOf(BadRequestException);
      await expect(svc.admin.moderateReviewComment(emptyLegacy.id, action, adminUser.id)).rejects.toBeInstanceOf(BadRequestException);
      await expect(svc.admin.moderateReviewComment(crypto.randomUUID(), action, adminUser.id)).rejects.toBeInstanceOf(NotFoundException);
    }
    // Nothing was written.
    expect(await dbReview(starsOnly.review.id)).toEqual(expect.objectContaining({ commentStatus: null, commentModeratedAt: null, commentModeratedById: null }));
    expect(await dbReview(emptyLegacy.id)).toEqual(expect.objectContaining({ commentStatus: null, commentModeratedAt: null }));
    expect((await svc.admin.getReviews({})).pendingComments).toBe(0);
  });

  test('blank text saved before moderation existed waits in the queue, is never public, and the admin can clear it', async () => {
    const svc = makeServices();
    const blank = await legacyReview('   ');

    // It is counted and listed as waiting, with buttons to decide it: the queue can always be emptied.
    const waiting = await svc.admin.getReviews({ comment: 'pending' });
    expect(waiting.pendingComments).toBe(1);
    expect(waiting.data.map((r: any) => ({ id: r.id, commentStatus: r.commentStatus }))).toEqual([{ id: blank.id, commentStatus: 'PENDING' }]);
    expect((await listing(svc)).reviews[0].text).toBeNull();

    // Approving blank text still shows nothing.
    const approved = await svc.admin.moderateReviewComment(blank.id, 'approve', adminUser.id);
    expect(approved.commentStatus).toBe('APPROVED');
    expect((await listing(svc)).reviews[0].text).toBeNull();
    expect((await svc.admin.getReviews({})).pendingComments).toBe(0);

    const hidden = await svc.admin.moderateReviewComment(blank.id, 'hide', adminUser.id);
    expect(hidden.commentStatus).toBe('HIDDEN');
    expect((await listing(svc)).reviews[0].text).toBeNull();
    expect((await svc.admin.getReviews({ comment: 'pending' })).data).toEqual([]);
    // The stars count throughout.
    expect((await listing(svc)).avgRating).toBe(5);
  });
});

describe('a listing with more than ten reviews', () => {
  test('an approved comment keeps its place among the ten shown, however many star-only ratings come after it', async () => {
    const svc = makeServices();
    const old = await addReview(svc, { rating: 4, comment: 'Still worth reading.', minutesAgo: 600 });
    await svc.admin.moderateReviewComment(old.review.id, 'approve', adminUser.id);
    const waiting = await addReview(svc, { comment: 'Waiting, and older than the rest.', minutesAgo: 500 });
    const starsOnly: string[] = [];
    for (let i = 0; i < 12; i += 1) {
      starsOnly.push((await addReview(svc, { rating: 5, minutesAgo: 100 - i })).review.id);
    }

    const page = await listing(svc);
    expect(page.reviews).toHaveLength(10);
    // Every review counts, shown or not.
    expect(page.reviewCount).toBe(14);

    // Newest first, with the approved comment as the oldest of the ten.
    const times: number[] = page.reviews.map((r: any) => new Date(r.createdAt).getTime());
    expect([...times].sort((a, b) => b - a)).toEqual(times);
    expect(page.reviews[9]).toEqual(expect.objectContaining({ id: old.review.id, rating: 4, text: 'Still worth reading.' }));
    // The other nine are the nine newest ratings.
    expect(page.reviews.slice(0, 9).map((r: any) => r.id)).toEqual(starsOnly.slice(3).reverse());
    // A comment that only waits earns no place.
    expect(page.reviews.map((r: any) => r.id)).not.toContain(waiting.review.id);
    expect(JSON.stringify(page)).not.toContain('Waiting, and older');
  });

  test('a hidden comment loses that place again', async () => {
    const svc = makeServices();
    const old = await addReview(svc, { comment: 'Shown for a while.', minutesAgo: 600 });
    await svc.admin.moderateReviewComment(old.review.id, 'approve', adminUser.id);
    for (let i = 0; i < 10; i += 1) await addReview(svc, { minutesAgo: 100 - i });
    expect((await listing(svc)).reviews.map((r: any) => r.id)).toContain(old.review.id);

    await svc.admin.moderateReviewComment(old.review.id, 'hide', adminUser.id);
    const page = await listing(svc);
    expect(page.reviews).toHaveLength(10);
    expect(page.reviews.map((r: any) => r.id)).not.toContain(old.review.id);
    expect(page.reviewCount).toBe(11);
  });

  test('the rating counts every review, also the ones that are not among the ten shown', async () => {
    const svc = makeServices();
    // Ten approved five-star comments fill the ten places.
    for (let i = 0; i < 10; i += 1) {
      const { review } = await addReview(svc, { rating: 5, comment: `Lovely trip ${i}.`, minutesAgo: 600 - i });
      await svc.admin.moderateReviewComment(review.id, 'approve', adminUser.id);
    }
    // Then a one-star rating without a comment, and one whose comment the admin hides.
    await addReview(svc, { rating: 1, minutesAgo: 20 });
    const hidden = await addReview(svc, { rating: 1, comment: 'Not for the public.', minutesAgo: 10 });
    await svc.admin.moderateReviewComment(hidden.review.id, 'hide', adminUser.id);

    const page = await listing(svc);
    expect(page.reviews).toHaveLength(10);
    expect(page.reviews.every((r: any) => r.rating === 5)).toBe(true);
    // The numbers the page shows come from all twelve.
    expect(page.reviewCount).toBe(12);
    expect(page.avgRating).toBe(4.3);
    expect(page.ratingCounts).toEqual({ '1': 2, '2': 0, '3': 0, '4': 0, '5': 10 });
  });
});

describe('links, emails and phone numbers are flagged for the admin', () => {
  // Characters that draw nothing are built from their code, never typed.
  const ZERO_WIDTH_JOINER = String.fromCharCode(0x200d);
  const FULL_WIDTH = (digits: string) => [...digits].map((d) => String.fromCharCode(0xff10 + Number(d))).join('');

  test.each<[string, string, string[]]>([
    ['a link with www', 'More photos on www.example.com', ['link']],
    ['a link with https', 'Book direct at https://example.com/deal', ['link']],
    ['a bare domain', 'Find us at desert-trips.qa', ['link']],
    ['a short link with a path', 'Video on youtu.be/abc123', ['link']],
    ['a link-in-bio page', 'All my trips: linktr.ee/sara', ['link']],
    ['an email address', 'Write to me at sara@example.com', ['email']],
    ['a phone number', 'Call me on +974 5512 3456', ['phone']],
    ['a phone number in Arabic digits', 'واتساب ٥٥١٢٣٤٥٦', ['phone']],
    ['a phone number in full-width digits', `Call ${FULL_WIDTH('55123456')}`, ['phone']],
    ['a phone number with something invisible between the digits', `Call 5512${ZERO_WIDTH_JOINER}3456`, ['phone']],
    ['a phone number with underscores', 'Call 5512_3456', ['phone']],
    ['all three', 'Call 55123456, mail a@b.com or see www.x.com', ['link', 'email', 'phone']],
    ['none of them', 'We were 4 people and paid 250 QAR, worth it.', []],
    ['a date is not a phone number', 'We went on 20-11-2026 and again on 2026.12.05', []],
  ])('%s', async (_label, comment, flags) => {
    const svc = makeServices();
    const { review } = await addReview(svc, { comment });
    const row = await dbReview(review.id);
    expect(row.commentStatus).toBe('PENDING');
    // Stored as typed: nothing is turned into a link or rewritten.
    expect(row.text).toBe(comment);

    const list = await svc.admin.getReviews({ comment: 'pending' });
    expect(list.data).toHaveLength(1);
    expect(list.data[0]).toEqual(expect.objectContaining({ id: review.id, text: comment, commentStatus: 'PENDING', commentFlags: flags }));
  });

  test('the flags stay with the admin: not on the public listing, and an approved flagged comment is plain text as typed', async () => {
    const svc = makeServices();
    const comment = 'Call 55123456 or see www.x.com';
    const { review } = await addReview(svc, { comment });
    const approved = await svc.admin.moderateReviewComment(review.id, 'approve', adminUser.id);
    expect(approved.commentFlags).toEqual(['link', 'phone']);

    const page = await listing(svc);
    expect(page.reviews[0].text).toBe(comment);
    expect(page.reviews[0]).not.toHaveProperty('commentFlags');
    expect(page.reviews[0]).not.toHaveProperty('commentStatus');
    expect(JSON.stringify(page)).not.toMatch(/commentFlags|commentStatus|commentModerated|<a |href/);
  });
});

describe('the admin list', () => {
  test('comment=pending returns only the comments that wait; pendingComments is the size of the whole queue', async () => {
    const svc = makeServices();
    const pendingOld = await addReview(svc, { comment: 'Waiting, the guide was great.', minutesAgo: 70 });
    const approved = await addReview(svc, { comment: 'Approved, the guide was great.', minutesAgo: 60 });
    const hidden = await addReview(svc, { comment: 'Hidden one.', minutesAgo: 50 });
    const starsOnly = await addReview(svc, { rating: 4, minutesAgo: 40 });
    const pendingNew = await addReview(svc, { comment: 'Waiting too, see www.example.com', minutesAgo: 30 });
    const legacy = await legacyReview('Written before moderation existed.', { minutesAgo: 20 });
    const legacyEmpty = await legacyReview('', { minutesAgo: 10 });
    await svc.admin.moderateReviewComment(approved.review.id, 'approve', adminUser.id);
    await svc.admin.moderateReviewComment(hidden.review.id, 'hide', adminUser.id);

    // Everything, newest first, each with the state of its comment.
    const all = await svc.admin.getReviews({ page: 1, limit: 20 });
    expect(all).toEqual(expect.objectContaining({ total: 7, page: 1, limit: 20, totalPages: 1, pendingComments: 3 }));
    expect(all.data.map((r) => [r.id, r.commentStatus])).toEqual([
      [legacyEmpty.id, null],
      [legacy.id, 'PENDING'],
      [pendingNew.review.id, 'PENDING'],
      [starsOnly.review.id, null],
      [hidden.review.id, 'HIDDEN'],
      [approved.review.id, 'APPROVED'],
      [pendingOld.review.id, 'PENDING'],
    ]);
    expect(all.data.find((r) => r.id === pendingNew.review.id)!.commentFlags).toEqual(['link']);
    expect(all.data.find((r) => r.id === starsOnly.review.id)).toEqual(expect.objectContaining({ text: null, commentFlags: [] }));
    // The row shape the admin table reads.
    expect(all.data[2]).toEqual(expect.objectContaining({
      rating: 5, text: 'Waiting too, see www.example.com', vendorReply: null, createdAt: expect.any(Date),
      customer: { fullName: 'Sara Mohammed', email: pendingNew.customer.email }, activity: { titleEn: 'Sample Tour' },
    }));

    // The "Pending comments" filter.
    const pending = await svc.admin.getReviews({ comment: 'pending' });
    expect(pending.data.map((r) => r.id)).toEqual([legacy.id, pendingNew.review.id, pendingOld.review.id]);
    expect(pending.data.every((r) => r.commentStatus === 'PENDING')).toBe(true);
    expect(pending).toEqual(expect.objectContaining({ total: 3, totalPages: 1, pendingComments: 3 }));

    // Paged: the count is still the whole queue.
    const page2 = await svc.admin.getReviews({ comment: 'pending', page: 2, limit: 2 });
    expect(page2.data.map((r) => r.id)).toEqual([pendingOld.review.id]);
    expect(page2).toEqual(expect.objectContaining({ total: 3, page: 2, limit: 2, totalPages: 2, pendingComments: 3 }));

    // With a search the list narrows, the count does not.
    const searched = await svc.admin.getReviews({ search: 'guide was great' });
    expect(searched.data.map((r) => r.id)).toEqual([approved.review.id, pendingOld.review.id]);
    expect(searched).toEqual(expect.objectContaining({ total: 2, pendingComments: 3 }));
    const searchedPending = await svc.admin.getReviews({ search: 'guide was great', comment: 'pending' });
    expect(searchedPending.data.map((r) => r.id)).toEqual([pendingOld.review.id]);
    expect(searchedPending).toEqual(expect.objectContaining({ total: 1, pendingComments: 3 }));

    // A decision takes the comment out of the queue; deleting a review does too.
    await svc.admin.moderateReviewComment(pendingOld.review.id, 'approve', adminUser.id);
    const afterApprove = await svc.admin.getReviews({ comment: 'pending' });
    expect(afterApprove.data.map((r) => r.id)).toEqual([legacy.id, pendingNew.review.id]);
    expect(afterApprove.pendingComments).toBe(2);
    await svc.admin.moderateReviewComment(legacy.id, 'hide', adminUser.id);
    await svc.admin.deleteReview(pendingNew.review.id);
    const empty = await svc.admin.getReviews({ comment: 'pending' });
    expect(empty).toEqual(expect.objectContaining({ data: [], total: 0, pendingComments: 0 }));
    expect((await svc.admin.getReviews({})).total).toBe(6);
  });
});

describe('a comment longer than 500 characters', () => {
  test('is refused with REVIEW.COMMENT_TOO_LONG and nothing is stored; exactly 500 is accepted', async () => {
    const svc = makeServices();
    const customer = await customerWithBooking();
    expect(REVIEW_COMMENT_MAX).toBe(500);

    const err = await svc.reviews.create(customer.id, { activityId: seed.activity.id, rating: 5, comment: 'a'.repeat(501) }).catch((e) => e);
    expect(err).toBeInstanceOf(BadRequestException);
    expect(err.getStatus()).toBe(400);
    expect(err.getResponse()).toEqual(expect.objectContaining({ statusCode: 400, errorCode: 'REVIEW.COMMENT_TOO_LONG' }));
    // Not even the stars: the customer can shorten the comment and send again.
    expect(await ctx.prisma.review.count()).toBe(0);
    expect((await listing(svc)).reviewCount).toBe(0);

    const ok = await svc.reviews.create(customer.id, { activityId: seed.activity.id, rating: 5, comment: 'a'.repeat(500) });
    expect(ok.commentStatus).toBe('PENDING');
    expect(ok.text).toHaveLength(500);
  });

  test('characters are counted the way a person counts them: 500 Arabic letters or 500 emoji fit, 501 do not', async () => {
    const svc = makeServices();
    const arabic = await customerWithBooking();
    const emoji = await customerWithBooking();
    const smile = String.fromCodePoint(0x1f600);

    await expect(svc.reviews.create(arabic.id, { activityId: seed.activity.id, rating: 5, comment: 'ب'.repeat(501) })).rejects.toBeInstanceOf(BadRequestException);
    await expect(svc.reviews.create(emoji.id, { activityId: seed.activity.id, rating: 5, comment: smile.repeat(501) })).rejects.toBeInstanceOf(BadRequestException);
    expect(await ctx.prisma.review.count()).toBe(0);

    const a = await svc.reviews.create(arabic.id, { activityId: seed.activity.id, rating: 5, comment: 'ب'.repeat(500) });
    const e = await svc.reviews.create(emoji.id, { activityId: seed.activity.id, rating: 5, comment: smile.repeat(500) });
    expect([...a.text!]).toHaveLength(500);
    expect([...e.text!]).toHaveLength(500);
  });
});

describe('the vendor review list', () => {
  test('returns the comment only when it is approved, and none of the moderation fields', async () => {
    const svc = makeServices();
    const pending = await addReview(svc, { comment: 'Pending words.', minutesAgo: 50 });
    const approved = await addReview(svc, { comment: 'Approved words.', minutesAgo: 40 });
    const hidden = await addReview(svc, { comment: 'Hidden words, call 55123456.', minutesAgo: 30 });
    const starsOnly = await addReview(svc, { rating: 3, minutesAgo: 20 });
    const legacy = await legacyReview('Legacy words.', { minutesAgo: 10 });
    await svc.admin.moderateReviewComment(approved.review.id, 'approve', adminUser.id);
    await svc.admin.moderateReviewComment(hidden.review.id, 'hide', adminUser.id);

    const res: any = await svc.vendor.getReviews(seed.vendorUser.id, { page: 1, limit: 20 });
    expect(res.total).toBe(5);
    expect(res.data.map((r: any) => [r.id, r.text, r.rating])).toEqual([
      [legacy.id, null, 5],
      [starsOnly.review.id, null, 3],
      [hidden.review.id, null, 5],
      [approved.review.id, 'Approved words.', 5],
      [pending.review.id, null, 5],
    ]);
    for (const row of res.data) {
      for (const field of ['commentStatus', 'commentFlags', 'commentModeratedAt', 'commentModeratedById']) {
        expect(row).not.toHaveProperty(field);
      }
    }
    const body = JSON.stringify(res);
    for (const words of ['Pending words', 'Hidden words', '55123456', 'Legacy words', adminUser.id]) {
      expect(body).not.toContain(words);
    }
  });

  test('replying to a review does not hand the vendor a comment that is not approved, nor the moderation fields', async () => {
    const svc = makeServices();
    const pending = await addReview(svc, { rating: 2, comment: 'Pending words, call 55123456.' });
    const hidden = await addReview(svc, { comment: 'Hidden words.' });
    await svc.admin.moderateReviewComment(hidden.review.id, 'hide', adminUser.id);

    const onPending: any = await svc.vendor.replyToReview(seed.vendorUser.id, pending.review.id, 'Sorry to hear that.');
    const onHidden: any = await svc.vendor.replyToReview(seed.vendorUser.id, hidden.review.id, 'Thank you for coming.');
    // The reply itself is saved, and the comment is left as it was.
    expect(await dbReview(pending.review.id)).toEqual(expect.objectContaining({ vendorReply: 'Sorry to hear that.', text: 'Pending words, call 55123456.', commentStatus: 'PENDING' }));
    expect(await dbReview(hidden.review.id)).toEqual(expect.objectContaining({ vendorReply: 'Thank you for coming.', commentStatus: 'HIDDEN' }));

    for (const row of [onPending, onHidden]) {
      expect(row.text ?? null).toBeNull();
      for (const field of ['commentStatus', 'commentFlags', 'commentModeratedAt', 'commentModeratedById']) {
        expect(row).not.toHaveProperty(field);
      }
    }
    const body = JSON.stringify([onPending, onHidden]);
    for (const words of ['Pending words', '55123456', 'Hidden words', adminUser.id]) {
      expect(body).not.toContain(words);
    }
  });
});

describe('a comment saved before moderation existed (text, no state)', () => {
  test('is treated as pending: not public, in the admin queue, and shown once approved', async () => {
    const svc = makeServices();
    const legacy = await legacyReview('An old comment from before.', { rating: 4 });
    expect(await dbReview(legacy.id)).toEqual(expect.objectContaining({ text: 'An old comment from before.', commentStatus: null }));

    // Not public, but the stars count.
    const before = await listing(svc);
    expect(before.reviews[0]).toEqual(expect.objectContaining({ id: legacy.id, rating: 4, text: null }));
    expect(JSON.stringify(before)).not.toContain('old comment');
    expect(before.avgRating).toBe(4);
    expect(before.reviewCount).toBe(1);

    // Listed as pending for the admin, with or without the filter.
    const all = await svc.admin.getReviews({});
    expect(all.pendingComments).toBe(1);
    expect(all.data[0]).toEqual(expect.objectContaining({ id: legacy.id, commentStatus: 'PENDING', commentFlags: [] }));
    const queue = await svc.admin.getReviews({ comment: 'pending' });
    expect(queue.data.map((r) => r.id)).toEqual([legacy.id]);

    // Not shown to the vendor either.
    const vendorList: any = await svc.vendor.getReviews(seed.vendorUser.id, { page: 1, limit: 20 });
    expect(vendorList.data[0].text).toBeNull();

    // Approve works on it like on a new comment.
    await svc.admin.moderateReviewComment(legacy.id, 'approve', adminUser.id);
    expect((await listing(svc)).reviews[0].text).toBe('An old comment from before.');
    expect((await svc.admin.getReviews({})).pendingComments).toBe(0);
  });

  test('is flagged from its text like a new one', async () => {
    const svc = makeServices();
    const legacy = await legacyReview('Call me on 5512 3456 or see www.example.com');
    const queue = await svc.admin.getReviews({ comment: 'pending' });
    expect(queue.data).toHaveLength(1);
    expect(queue.data[0]).toEqual(expect.objectContaining({ id: legacy.id, commentStatus: 'PENDING', commentFlags: ['link', 'phone'] }));
  });
});

describe('over HTTP: PATCH /admin/reviews/:id/comment and GET /admin/reviews', () => {
  const patch = (id: string, body: unknown) => request(app.getHttpServer()).patch(`/admin/reviews/${id}/comment`).send(body as object);
  const auditRows = async (entityId: string) => {
    // The audit row is written after the response, so wait for it briefly.
    for (let i = 0; i < 40; i++) {
      const rows = await ctx.prisma.auditLog.findMany({ where: { entityId }, orderBy: { createdAt: 'asc' } });
      if (rows.length > 0) return rows;
      await new Promise((r) => setTimeout(r, 25));
    }
    return [];
  };

  test('admin approves then hides; the listing follows; the action is in the audit log', async () => {
    const { review } = await addReview(http, { rating: 4, comment: 'Clean camp and a friendly team.' });

    const approved = await patch(review.id, { action: 'approve' });
    expect(approved.status).toBe(200);
    expect(approved.body).toEqual(expect.objectContaining({
      id: review.id, rating: 4, text: 'Clean camp and a friendly team.', commentStatus: 'APPROVED', commentFlags: [],
      customer: expect.objectContaining({ fullName: 'Sara Mohammed' }), activity: { titleEn: 'Sample Tour' },
    }));
    expect((await listing(http)).reviews[0].text).toBe('Clean camp and a friendly team.');
    expect((await dbReview(review.id)).commentModeratedById).toBe(adminUser.id);

    const hidden = await patch(review.id, { action: 'hide' });
    expect(hidden.status).toBe(200);
    expect(hidden.body.commentStatus).toBe('HIDDEN');
    const page = await listing(http);
    expect(page.reviews[0].text).toBeNull();
    expect(page.avgRating).toBe(4);

    const audit = await auditRows(review.id);
    expect(audit[0]).toEqual(expect.objectContaining({ action: 'MODERATE_REVIEW_COMMENT', entity: 'Review', actorId: adminUser.id, actorType: 'ADMIN' }));
  });

  test('the body must be { action: "approve" | "hide" } and the id a UUID; 400 without a comment, 404 when missing', async () => {
    const { review } = await addReview(http, { comment: 'Waiting.' });
    const starsOnly = await addReview(http, {});

    for (const body of [{}, { action: 'delete' }, { action: 'APPROVE' }, { action: 'approve', commentStatus: 'APPROVED' }, { action: ['approve'] }]) {
      expect((await patch(review.id, body)).status).toBe(400);
    }
    expect((await patch('not-a-uuid', { action: 'approve' })).status).toBe(400);
    expect((await dbReview(review.id)).commentStatus).toBe('PENDING');

    const noComment = await patch(starsOnly.review.id, { action: 'approve' });
    expect(noComment.status).toBe(400);
    expect(noComment.body).toEqual(expect.objectContaining({ statusCode: 400, message: 'This review has no comment' }));
    const missing = await patch(crypto.randomUUID(), { action: 'hide' });
    expect(missing.status).toBe(404);
  });

  test.each(['CUSTOMER', 'VENDOR'] as const)('a %s cannot moderate or read the admin list (403), and nothing changes', async (role) => {
    const { review } = await addReview(http, { comment: 'Waiting.' });
    currentUser = { id: role === 'VENDOR' ? seed.vendorUser.id : seed.customer.id, email: 'x@test.com', role, fullName: role };
    expect((await patch(review.id, { action: 'approve' })).status).toBe(403);
    expect((await patch(review.id, { action: 'hide' })).status).toBe(403);
    expect((await request(app.getHttpServer()).get('/admin/reviews?comment=pending')).status).toBe(403);
    expect(await dbReview(review.id)).toEqual(expect.objectContaining({ commentStatus: 'PENDING', commentModeratedById: null }));
  });

  test('GET /admin/reviews?comment=pending filters; any other value of comment is a 400', async () => {
    const waiting = await addReview(http, { comment: 'Waiting, write to a@b.com', minutesAgo: 20 });
    const done = await addReview(http, { comment: 'Decided.', minutesAgo: 10 });
    await patch(done.review.id, { action: 'approve' });

    const all = await request(app.getHttpServer()).get('/admin/reviews');
    expect(all.status).toBe(200);
    expect(all.body).toEqual(expect.objectContaining({ total: 2, page: 1, limit: 20, totalPages: 1, pendingComments: 1 }));
    expect(all.body.data.map((r: any) => [r.id, r.commentStatus, r.commentFlags])).toEqual([
      [done.review.id, 'APPROVED', []],
      [waiting.review.id, 'PENDING', ['email']],
    ]);

    const pending = await request(app.getHttpServer()).get('/admin/reviews?comment=pending&page=1&limit=10');
    expect(pending.status).toBe(200);
    expect(pending.body).toEqual(expect.objectContaining({ total: 1, limit: 10, pendingComments: 1 }));
    expect(pending.body.data.map((r: any) => r.id)).toEqual([waiting.review.id]);

    for (const value of ['approved', 'hidden', 'PENDING', 'all', '']) {
      expect((await request(app.getHttpServer()).get(`/admin/reviews?comment=${value}`)).status).toBe(400);
    }
  });
});

describe('over HTTP: POST /customer/reviews with a comment', () => {
  const post = (body: unknown) => request(app.getHttpServer()).post('/customer/reviews').send(body as object);
  const asCustomer = async () => {
    const customer = await customerWithBooking('Noura Ali');
    currentUser = { id: customer.id, email: customer.email, role: 'CUSTOMER', fullName: customer.fullName };
    return customer;
  };

  test('stars and a comment: 201, the comment is PENDING and not public', async () => {
    const customer = await asCustomer();
    const res = await post({ activityId: seed.activity.id, rating: 5, comment: 'Wonderful night under the stars.' });
    expect(res.status).toBe(201);
    expect(res.body).toEqual(expect.objectContaining({ rating: 5, text: 'Wonderful night under the stars.', commentStatus: 'PENDING' }));
    expect(await ctx.prisma.review.findFirstOrThrow({ where: { customerId: customer.id } })).toEqual(
      expect.objectContaining({ rating: 5, text: 'Wonderful night under the stars.', commentStatus: 'PENDING' }),
    );
    const page = await listing(http);
    expect(page.reviews[0].text).toBeNull();
    expect(page.avgRating).toBe(5);
  });

  test('stars only still works, with no comment state', async () => {
    await asCustomer();
    const res = await post({ activityId: seed.activity.id, rating: 4 });
    expect(res.status).toBe(201);
    expect(res.body).toEqual(expect.objectContaining({ rating: 4, text: null, commentStatus: null }));
  });

  test('a client cannot set the text field or the moderation state, and a long or non-text comment is a 400', async () => {
    await asCustomer();
    const base = { activityId: seed.activity.id, rating: 5 };
    for (const body of [
      { ...base, text: 'straight into the column' },
      { ...base, comment: 'ok', commentStatus: 'APPROVED' },
      { ...base, comment: 'ok', commentFlags: '' },
      { ...base, comment: 'a'.repeat(501) },
      { ...base, comment: 12345 },
      { ...base, comment: ['a', 'b'] },
    ]) {
      expect((await post(body)).status).toBe(400);
    }
    expect(await ctx.prisma.review.count()).toBe(0);
  });

  test('HTML in a comment is stripped before it is stored: a comment is plain text', async () => {
    const customer = await asCustomer();
    const res = await post({ ...{ activityId: seed.activity.id, rating: 5 }, comment: 'Nice <b>trip</b><script>alert(1)</script> for families' });
    expect(res.status).toBe(201);
    const row = await ctx.prisma.review.findFirstOrThrow({ where: { customerId: customer.id } });
    expect(row.text).toBe('Nice trip for families');
    expect(row.commentStatus).toBe('PENDING');
  });

  test('a second review of the same activity is still refused', async () => {
    await asCustomer();
    expect((await post({ activityId: seed.activity.id, rating: 5, comment: 'First.' })).status).toBe(201);
    const again = await post({ activityId: seed.activity.id, rating: 1, comment: 'Second.' });
    expect(again.status).toBe(400);
    expect(again.body.message).toBe('You have already reviewed this activity');
    expect(await ctx.prisma.review.count()).toBe(1);
  });
});
