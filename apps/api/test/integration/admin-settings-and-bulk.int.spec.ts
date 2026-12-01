/**
 * Integration — admin settings + trending events + loyalty config + bulk ops.
 *
 * Covered items from the gap list:
 *   #33 Platform settings upsert + commission override
 *   #34 Loyalty config update (admin PATCH)
 *   #35 Trending events CRUD
 *   #36 Admin bulk operations — bulk vendor status, bulk activity status, bulk user delete
 */

import { getTestContext, seedReference } from './_setup';
import { CatalogController } from '../../src/catalog/catalog.controller';
import { AdminService } from '../../src/admin/admin.service';
import { LoyaltyService } from '../../src/common/services/loyalty.service';
import { ForbiddenException } from '@nestjs/common';
import * as crypto from 'crypto';
import { makeSessionDenylistMock } from '../mocks/auth-deps.mock';

const ctx = getTestContext();

beforeAll(async () => { await ctx.start(); }, 30_000);
beforeEach(async () => { await ctx.reset(); });
afterAll(async () => { await ctx.stop(); });

function makeAdmin() {
  const prismaSvc = { client: ctx.prisma } as any;
  const loyalty = new LoyaltyService(prismaSvc);
  return new AdminService(
    prismaSvc,
    { send: jest.fn().mockResolvedValue(undefined), notifyAdmins: jest.fn(), sendToMany: jest.fn() } as any,
    loyalty,
    { invalidate: jest.fn().mockResolvedValue(undefined), invalidateMany: jest.fn().mockResolvedValue(undefined) } as any,
    { invalidate: jest.fn().mockResolvedValue(undefined), invalidateMany: jest.fn().mockResolvedValue(undefined) } as any,
    makeSessionDenylistMock() as any,
  );
}

// ═══════════════════════════════════════════════════════════════════════════
// Platform settings
// ═══════════════════════════════════════════════════════════════════════════

describe('AdminService platform settings', () => {
  test('updatePlatformSettings upserts the singleton with new defaultCommissionPct', async () => {
    await seedReference(ctx.prisma);
    const admin = makeAdmin();

    const first = await admin.updatePlatformSettings({ defaultCommissionPct: 12.5 } as any);
    expect(first.id).toBe('default');
    expect(Number(first.defaultCommissionPct)).toBe(12.5);

    // Second call updates existing row, not create
    const second = await admin.updatePlatformSettings({ defaultCommissionPct: 15 } as any);
    expect(Number(second.defaultCommissionPct)).toBe(15);

    // Only one row in the table
    const count = await ctx.prisma.platformSettings.count();
    expect(count).toBe(1);
  });

  test('updateCommissionSettings convenience method hits the same singleton', async () => {
    await seedReference(ctx.prisma);
    const admin = makeAdmin();
    await admin.updateCommissionSettings(8);
    const stored = await admin.getCommissionSettings();
    expect(Number(stored.defaultCommissionPct)).toBe(8);
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// Loyalty config
// ═══════════════════════════════════════════════════════════════════════════

describe('AdminService loyalty config', () => {
  test('getLoyaltyConfig lazily creates the singleton row when missing', async () => {
    await seedReference(ctx.prisma);
    const admin = makeAdmin();

    expect(await ctx.prisma.loyaltyConfig.count()).toBe(0);
    const cfg = await admin.getLoyaltyConfig();
    expect(cfg.id).toBe('singleton');
    expect(await ctx.prisma.loyaltyConfig.count()).toBe(1);
  });

  test('updateLoyaltyConfig modifies qarPerPoint and pointsPerQar', async () => {
    await seedReference(ctx.prisma);
    const admin = makeAdmin();
    await admin.updateLoyaltyConfig({ qarPerPoint: 0.02, pointsPerQar: 2 });
    const cfg = await ctx.prisma.loyaltyConfig.findUniqueOrThrow({ where: { id: 'singleton' } });
    // Decimal fields come back as Prisma.Decimal (or string in pg-driver
    // mode) — coerce via Number() so the equality check works in both
    // Prisma 6 (Decimal.js) and Prisma 7 + pg adapter (string).
    expect(Number(cfg.qarPerPoint)).toBe(0.02);
    expect(Number(cfg.pointsPerQar)).toBe(2);
  });

  test('updateLoyaltyConfig is idempotent upsert — doesn\'t create duplicate rows', async () => {
    await seedReference(ctx.prisma);
    const admin = makeAdmin();
    await admin.updateLoyaltyConfig({ qarPerPoint: 0.01 });
    await admin.updateLoyaltyConfig({ qarPerPoint: 0.03 });
    await admin.updateLoyaltyConfig({ pointsPerQar: 5 });
    expect(await ctx.prisma.loyaltyConfig.count()).toBe(1);
    const cfg = await ctx.prisma.loyaltyConfig.findUniqueOrThrow({ where: { id: 'singleton' } });
    expect(Number(cfg.qarPerPoint)).toBe(0.03);
    expect(Number(cfg.pointsPerQar)).toBe(5);
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// Trending events CRUD
// ═══════════════════════════════════════════════════════════════════════════

describe('AdminService trending events — CRUD', () => {
  test('create → list → update → delete round-trip', async () => {
    const seed = await seedReference(ctx.prisma);
    const admin = makeAdmin();

    // CREATE — schema: titleEn, titleAr, description (single), image?, eventDate?, countryId?, isActive
    const created = await admin.createTrendingEvent({
      titleEn: 'National Day',
      titleAr: 'العيد الوطني',
      description: 'Celebrate the national day',
      eventDate: new Date('2030-12-18'),
      countryId: seed.country.id,
      isActive: true,
    } as any);
    expect(created.id).toBeDefined();
    expect(created.titleEn).toBe('National Day');

    // LIST
    const list = await admin.getTrendingEvents();
    expect(list.total).toBe(1);
    expect(list.data).toHaveLength(1);
    expect(list.data[0].id).toBe(created.id);
    expect(list.data[0].isEnded).toBe(false);

    // UPDATE
    const updated = await admin.updateTrendingEvent(created.id, {
      titleEn: 'National Day 2030',
    } as any);
    expect(updated.titleEn).toBe('National Day 2030');

    // DELETE
    await admin.deleteTrendingEvent(created.id);
    expect(await ctx.prisma.trendingEvent.count()).toBe(0);
  });
});

// ═════════════════════════════════════════════════
// Trending events — paging, order, search, ended rule
// ═════════════════════════════════════════════════

/** Instants in Qatar time (UTC+3), independent of the helper under test. */
const qatarAt = (ymd: string, time = '00:00:00') => new Date(`${ymd}T${time}+03:00`);
function qatarYmd(now = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Qatar', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}
function shiftYmd(ymd: string, days: number): string {
  const d = new Date(`${ymd}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}
type TrendingSeed = { titleEn: string; titleAr?: string; eventDate?: Date | null; eventEndDate?: Date | null; isActive?: boolean };
async function seedTrending(rows: TrendingSeed[]) {
  for (const r of rows) {
    await ctx.prisma.trendingEvent.create({
      data: {
        titleEn: r.titleEn, titleAr: r.titleAr ?? `${r.titleEn} AR`,
        eventDate: r.eventDate ?? null, eventEndDate: r.eventEndDate ?? null,
        isActive: r.isActive ?? true,
      },
    });
  }
}
const titles = (res: { data: Array<{ titleEn: string }> }) => res.data.map((e) => e.titleEn);
const pad2 = (n: number) => String(n).padStart(2, '0');
function makeCatalog() {
  const refCache = { get: jest.fn().mockResolvedValue(null), set: jest.fn().mockResolvedValue(undefined) };
  return new CatalogController({ client: ctx.prisma } as any, refCache as any, { get: () => '' } as any);
}

describe('AdminService trending events — paging, order, search, ended rule', () => {
  const today = qatarYmd();
  const yesterday = shiftYmd(today, -1);
  const tomorrow = shiftYmd(today, 1);

  test('pages of 20 with the real total; current cards first by date, undated last, then ended most recent first', async () => {
    const rows: TrendingSeed[] = [];
    for (let i = 0; i < 23; i++) rows.push({ titleEn: `Upcoming ${pad2(i)}`, eventDate: qatarAt(shiftYmd(tomorrow, i), '18:00:00') });
    rows.push({ titleEn: 'Undated' });
    rows.push({ titleEn: 'Ended old', eventDate: qatarAt(shiftYmd(today, -30)) });
    rows.push({ titleEn: 'Ended recent', eventDate: qatarAt(shiftYmd(today, -5)), eventEndDate: qatarAt(yesterday, '23:59:59') });
    // Insert in reverse so "newest added first" (the old order) would be wrong.
    await seedTrending([...rows].reverse());
    const admin = makeAdmin();

    const page1 = await admin.getTrendingEvents({ page: 1, limit: 20 });
    expect(page1).toEqual(expect.objectContaining({ total: 26, page: 1, limit: 20, totalPages: 2 }));
    expect(titles(page1)).toEqual(Array.from({ length: 20 }, (_, i) => `Upcoming ${pad2(i)}`));
    expect(page1.data.every((e) => e.isEnded === false)).toBe(true);

    const page2 = await admin.getTrendingEvents({ page: 2, limit: 20 });
    expect(page2.total).toBe(26);
    expect(titles(page2)).toEqual(['Upcoming 20', 'Upcoming 21', 'Upcoming 22', 'Undated', 'Ended recent', 'Ended old']);
    expect(page2.data.map((e) => e.isEnded)).toEqual([false, false, false, false, true, true]);

    // One big page gives the same sequence; a page past the end is empty but keeps the total.
    const all = await admin.getTrendingEvents({ limit: 100 });
    expect(titles(all)).toEqual([...titles(page1), ...titles(page2)]);
    const page3 = await admin.getTrendingEvents({ page: 3, limit: 20 });
    expect(page3.data).toEqual([]);
    expect(page3.total).toBe(26);

    // Defaults: page 1 of 20.
    const defaults = await admin.getTrendingEvents();
    expect(defaults.data).toHaveLength(20);
    expect(defaults).toEqual(expect.objectContaining({ page: 1, limit: 20 }));
  });

  test('a page that starts inside the ended group is sliced from the right offset', async () => {
    await seedTrending([
      { titleEn: 'C1', eventDate: qatarAt(tomorrow) },
      { titleEn: 'C2', eventDate: qatarAt(shiftYmd(tomorrow, 1)) },
      { titleEn: 'C3', eventDate: qatarAt(shiftYmd(tomorrow, 2)) },
      { titleEn: 'E1', eventDate: qatarAt(yesterday) },
      { titleEn: 'E2', eventDate: qatarAt(shiftYmd(today, -2)) },
      { titleEn: 'E3', eventDate: qatarAt(shiftYmd(today, -3)) },
      { titleEn: 'E4', eventDate: qatarAt(shiftYmd(today, -4)) },
      { titleEn: 'E5', eventDate: qatarAt(shiftYmd(today, -5)) },
    ]);
    const admin = makeAdmin();
    const pages = await Promise.all([1, 2, 3, 4, 5].map((page) => admin.getTrendingEvents({ page, limit: 2 })));
    expect(pages.map(titles)).toEqual([['C1', 'C2'], ['C3', 'E1'], ['E2', 'E3'], ['E4', 'E5'], []]);
    expect(pages.map((p) => p.totalPages)).toEqual([4, 4, 4, 4, 4]);
  });

  test('search matches the English or Arabic name, case-insensitively, across the whole table', async () => {
    await seedTrending([
      { titleEn: 'Doha Winter Festival', titleAr: 'مهرجان الدوحة الشتوي', eventDate: qatarAt(tomorrow) },
      { titleEn: 'Lusail Night Run', titleAr: 'سباق لوسيل الليلي', eventDate: qatarAt(shiftYmd(tomorrow, 3)) },
      { titleEn: 'Katara Food Fair', titleAr: 'معرض كتارا للطعام', eventDate: qatarAt(shiftYmd(today, -10)) }, // ended
    ]);
    const admin = makeAdmin();

    const en = await admin.getTrendingEvents({ search: 'doha' });
    expect(en.total).toBe(1);
    expect(titles(en)).toEqual(['Doha Winter Festival']);

    const ar = await admin.getTrendingEvents({ search: 'لوسيل' });
    expect(ar.total).toBe(1);
    expect(titles(ar)).toEqual(['Lusail Night Run']);

    // An ended card is still found (admin keeps it) and labelled.
    const ended = await admin.getTrendingEvents({ search: 'كتارا' });
    expect(titles(ended)).toEqual(['Katara Food Fair']);
    expect(ended.data[0].isEnded).toBe(true);

    // Search and filter combine; whitespace around the term is ignored.
    expect((await admin.getTrendingEvents({ search: 'katara', status: 'CURRENT' })).total).toBe(0);
    expect((await admin.getTrendingEvents({ search: 'katara', status: 'ENDED' })).total).toBe(1);
    expect((await admin.getTrendingEvents({ search: '  Lusail ' })).total).toBe(1);

    // No match: empty first page, zero pages.
    expect(await admin.getTrendingEvents({ search: 'nothing here' })).toEqual({ data: [], total: 0, page: 1, limit: 20, totalPages: 0 });
  });

  test('All / Current / Ended filter and the Qatar-time boundary on the last day', async () => {
    await seedTrending([
      { titleEn: 'ends today 23:59', eventDate: qatarAt(yesterday), eventEndDate: qatarAt(today, '23:59:59') },
      { titleEn: 'ends today 00:00', eventDate: qatarAt(shiftYmd(today, -2)), eventEndDate: qatarAt(today) },
      { titleEn: 'single day today', eventDate: qatarAt(today, '19:00:00') },
      { titleEn: 'single day today 00:00', eventDate: qatarAt(today) },
      { titleEn: 'tomorrow', eventDate: qatarAt(tomorrow) },
      { titleEn: 'no date' },
      { titleEn: 'running since last month', eventDate: qatarAt(shiftYmd(today, -30)), eventEndDate: qatarAt(shiftYmd(today, 7), '23:59:59') },
      { titleEn: 'ended yesterday 23:59', eventDate: qatarAt(shiftYmd(today, -3)), eventEndDate: qatarAt(yesterday, '23:59:59') },
      { titleEn: 'single day yesterday', eventDate: qatarAt(yesterday, '23:00:00') },
    ]);
    const admin = makeAdmin();

    const current = await admin.getTrendingEvents({ status: 'CURRENT', limit: 100 });
    expect(current.total).toBe(7);
    expect(titles(current)).toEqual([
      // current cards sort by event (start) date ascending; undated last
      'running since last month', 'ends today 00:00', 'ends today 23:59', 'single day today 00:00',
      'single day today', 'tomorrow', 'no date',
    ]);
    expect(current.data.every((e) => !e.isEnded)).toBe(true);

    const ended = await admin.getTrendingEvents({ status: 'ENDED' });
    expect(ended.total).toBe(2);
    expect(titles(ended)).toEqual(['single day yesterday', 'ended yesterday 23:59']);
    expect(ended.data.every((e) => e.isEnded)).toBe(true);

    const all = await admin.getTrendingEvents({ status: 'ALL' });
    expect(all.total).toBe(9);
    expect(titles(all)).toEqual([...titles(current), ...titles(ended)]);
  });

  test('public /catalog/trending hides ended and inactive cards, keeps country scoping and its array shape', async () => {
    const seed = await seedReference(ctx.prisma);
    await seedTrending([
      { titleEn: 'current', eventDate: qatarAt(tomorrow) },
      { titleEn: 'last day today', eventDate: qatarAt(yesterday), eventEndDate: qatarAt(today, '23:59:59') },
      { titleEn: 'no date' },
      { titleEn: 'ended', eventDate: qatarAt(yesterday, '20:00:00') },
      { titleEn: 'ended by end date', eventDate: qatarAt(shiftYmd(today, -9)), eventEndDate: qatarAt(yesterday, '23:59:59') },
      { titleEn: 'inactive current', eventDate: qatarAt(tomorrow), isActive: false },
    ]);
    await ctx.prisma.trendingEvent.create({
      data: { titleEn: 'country only', titleAr: 'لبلد واحد', countryId: seed.country.id, eventDate: qatarAt(tomorrow), isActive: true },
    });
    const catalog = makeCatalog();

    const everywhere = await catalog.getTrending();
    expect(Array.isArray(everywhere)).toBe(true);
    expect(everywhere.map((e) => e.titleEn).sort()).toEqual(['country only', 'current', 'last day today', 'no date']);
    // Same public fields as before: no isActive / isEnded / timestamps leak.
    expect(Object.keys(everywhere[0]).sort()).toEqual([
      'countryId', 'description', 'descriptionAr', 'eventDate', 'eventEndDate', 'id', 'image', 'titleAr', 'titleEn',
    ]);

    expect((await catalog.getTrending(seed.country.id)).map((e) => e.titleEn).sort())
      .toEqual(['country only', 'current', 'last day today', 'no date']);
    expect((await catalog.getTrending(crypto.randomUUID())).map((e) => e.titleEn).sort())
      .toEqual(['current', 'last day today', 'no date']);
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// Bulk ops
// ═══════════════════════════════════════════════════════════════════════════

describe('AdminService bulk operations', () => {
  test('bulkUpdateVendorStatus flips many vendors in one call', async () => {
    const seed = await seedReference(ctx.prisma);
    // Seed 3 extra vendor users + vendors
    const extraVendorIds: string[] = [];
    for (let i = 0; i < 3; i++) {
      const u = await ctx.prisma.user.create({
        data: {
          fullName: `V${i}`, email: `v${i}-${crypto.randomUUID().slice(0, 6)}@t.com`,
          password: '$2b$10$dummy', role: 'VENDOR', emailVerified: true,
        },
      });
      const v = await ctx.prisma.vendor.create({
        data: {
          userId: u.id, businessNameEn: `Biz${i}`, businessNameAr: `ب${i}`,
          businessId: `BIZ-B${i}-${crypto.randomUUID().slice(0, 6)}`,
          slug: `biz-${i}-${crypto.randomUUID().slice(0, 6)}`,
          countryId: seed.country.id, status: 'ACTIVE',
        },
      });
      extraVendorIds.push(v.id);
    }

    const admin = makeAdmin();
    const { updated } = await admin.bulkUpdateVendorStatus(extraVendorIds, 'SUSPENDED');
    expect(updated).toBe(3);

    for (const id of extraVendorIds) {
      const v = await ctx.prisma.vendor.findUniqueOrThrow({ where: { id } });
      expect(v.status).toBe('SUSPENDED');
    }
    // Seed vendor unchanged
    const stillActive = await ctx.prisma.vendor.findUniqueOrThrow({ where: { id: seed.vendor.id } });
    expect(stillActive.status).toBe('ACTIVE');
  });

  test('bulkUpdateActivityStatus flips many activities', async () => {
    const seed = await seedReference(ctx.prisma);
    const ids: string[] = [];
    for (let i = 0; i < 2; i++) {
      const a = await ctx.prisma.activity.create({
        data: {
          vendorId: seed.vendor.id, categoryId: seed.category.id,
          countryId: seed.country.id, cityId: seed.city.id,
          titleEn: `A${i}`, titleAr: `ن${i}`,
          slug: `a-${i}-${crypto.randomUUID().slice(0, 6)}`,
          descriptionEn: 'd', descriptionAr: 'د', locationAddress: 'x',
          locationLat: 25, locationLng: 51,
          bookingType: 'HOURLY', pricingModel: 'PER_PERSON',
          pricePerPerson: 50, capacity: 5, durationValue: 2,
          checkInTime: '09:00', checkOutTime: '21:00',
          coverImage: '/p.webp', status: 'ACTIVE',
        },
      });
      ids.push(a.id);
    }
    const admin = makeAdmin();
    const { updated } = await admin.bulkUpdateActivityStatus(ids, 'INACTIVE');
    expect(updated).toBe(2);
  });

  test('bulkDeleteUsers removes non-admin users and rejects when any admin is in the set', async () => {
    await seedReference(ctx.prisma);
    // Create 2 customers + 1 admin
    const customers: string[] = [];
    for (let i = 0; i < 2; i++) {
      const u = await ctx.prisma.user.create({
        data: {
          fullName: `C${i}`, email: `bc${i}-${crypto.randomUUID().slice(0, 6)}@t.com`,
          password: '$2b$10$dummy', role: 'CUSTOMER', emailVerified: true,
        },
      });
      customers.push(u.id);
    }
    const adminUser = await ctx.prisma.user.create({
      data: {
        fullName: 'A', email: `a-${crypto.randomUUID().slice(0, 6)}@t.com`,
        password: '$2b$10$dummy', role: 'ADMIN', emailVerified: true,
      },
    });

    const admin = makeAdmin();

    // Happy path: delete 2 customers
    const r1 = await admin.bulkDeleteUsers(customers);
    expect(r1.deleted).toBe(2);

    // Fail path: include admin → ForbiddenException
    await expect(
      admin.bulkDeleteUsers([adminUser.id]),
    ).rejects.toThrow(ForbiddenException);
  });
});
