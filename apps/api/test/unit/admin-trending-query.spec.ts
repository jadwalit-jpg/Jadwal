/**
 * HTTP-level checks for GET /admin/settings/trending (paged admin list).
 *
 * The ValidationPipe runs with the production options (whitelist,
 * forbidNonWhitelisted, transform), so this pins the query DTO: page and
 * limit are coerced with their defaults, search passes through unchanged
 * (Arabic included), status must be ALL / CURRENT / ENDED, and the service's
 * paged response is returned as-is. Non-admins get 403 before the service.
 */
jest.mock('../../src/common/services/upload.service', () => ({
  UploadService: class {
    static diskStorageConfig(_label: string) { return {}; }
    validateFile(_f: unknown) { /* no-op */ }
    async upload(_f: unknown, _label: string) { return 'https://cdn/stub'; }
  },
  ALLOWED_MIME: ['image/jpeg', 'image/webp'],
  MIME_TO_EXT:  { 'image/jpeg': '.jpg', 'image/webp': '.webp' },
  ALLOWED_EXT:  ['.jpg', '.webp'],
}));

import { Test } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import * as request from 'supertest';
import { AdminController } from '../../src/admin/admin.controller';
import { AdminService } from '../../src/admin/admin.service';
import { UploadService } from '../../src/common/services/upload.service';
import { CleanupService } from '../../src/common/services/cleanup.service';
import { EmailSuppressionService } from '../../src/email/email-suppression.service';
import { PrismaService } from '../../src/prisma/prisma.service';
import { JwtAuthGuard } from '../../src/auth/guards/jwt-auth.guard';

type FakeUser = { id: string; email: string; role: 'ADMIN' | 'VENDOR' | 'CUSTOMER'; fullName: string };

const PAGED = {
  data: [{ id: '0b6d6b0e-2f0c-4a7e-9c3b-2d6f1a8e5c11', titleEn: 'Doha Winter Festival', isEnded: false }],
  total: 43, page: 2, limit: 20, totalPages: 3,
};

describe('GET /admin/settings/trending — query validation and roles', () => {
  let app: INestApplication;
  let currentUser: FakeUser = { id: 'admin-1', email: 'admin@test.local', role: 'ADMIN', fullName: 'Admin' };
  const getTrendingEvents = jest.fn().mockResolvedValue(PAGED);

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [AdminController],
      providers: [
        { provide: AdminService, useValue: { getTrendingEvents } },
        { provide: UploadService, useValue: {} },
        { provide: CleanupService, useValue: {} },
        { provide: EmailSuppressionService, useValue: {} },
        { provide: PrismaService, useValue: { client: { auditLog: { create: jest.fn().mockResolvedValue({}) } } } },
      ],
    })
      .overrideGuard(JwtAuthGuard).useValue({
        canActivate: (ctx: any) => {
          ctx.switchToHttp().getRequest().user = currentUser;
          return true;
        },
      })
      .compile();
    app = moduleRef.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
    await app.init();
  });
  afterAll(async () => { await app?.close(); });
  beforeEach(() => {
    currentUser = { id: 'admin-1', email: 'admin@test.local', role: 'ADMIN', fullName: 'Admin' };
    getTrendingEvents.mockClear();
  });

  const list = (qs = '') => request(app.getHttpServer()).get(`/admin/settings/trending${qs}`);

  it('no query: 200, the service gets the defaults (page 1, limit 20) and its paged response is returned as-is', async () => {
    const res = await list();
    expect(res.status).toBe(200);
    expect(res.body).toEqual(PAGED);
    expect(getTrendingEvents).toHaveBeenCalledTimes(1);
    expect(getTrendingEvents.mock.calls[0][0]).toEqual(expect.objectContaining({ page: 1, limit: 20 }));
    expect(getTrendingEvents.mock.calls[0][0].status).toBeUndefined();
    expect(getTrendingEvents.mock.calls[0][0].search).toBeUndefined();
  });

  it('page, limit, search (Arabic) and status reach the service coerced', async () => {
    const res = await list(`?page=2&limit=20&search=${encodeURIComponent('الدوحة')}&status=ENDED`);
    expect(res.status).toBe(200);
    expect(getTrendingEvents.mock.calls[0][0]).toEqual(expect.objectContaining({
      page: 2, limit: 20, search: 'الدوحة', status: 'ENDED',
    }));
  });

  it.each(['ALL', 'CURRENT', 'ENDED'])('status=%s is accepted', async (status) => {
    expect((await list(`?status=${status}`)).status).toBe(200);
    expect(getTrendingEvents.mock.calls[0][0].status).toBe(status);
  });

  it.each(['ended', 'PAST', 'ALL,ENDED', 'CURRENT%20'])('status=%s: 400, service never called', async (status) => {
    expect((await list(`?status=${status}`)).status).toBe(400);
    expect(getTrendingEvents).not.toHaveBeenCalled();
  });

  it.each(['?page=0', '?page=abc', '?limit=0', '?limit=101', '?unknown=1'])('%s: 400', async (qs) => {
    expect((await list(qs)).status).toBe(400);
    expect(getTrendingEvents).not.toHaveBeenCalled();
  });

  it('search longer than 200 characters: 400', async () => {
    expect((await list(`?search=${'a'.repeat(201)}`)).status).toBe(400);
    expect(getTrendingEvents).not.toHaveBeenCalled();
  });

  it.each(['VENDOR', 'CUSTOMER'] as const)('%s: 403, service never called', async (role) => {
    currentUser = { id: `${role.toLowerCase()}-1`, email: `${role.toLowerCase()}@test.local`, role, fullName: role };
    expect((await list()).status).toBe(403);
    expect(getTrendingEvents).not.toHaveBeenCalled();
  });
});
