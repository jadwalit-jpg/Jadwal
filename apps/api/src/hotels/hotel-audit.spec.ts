/**
 * The audit log rows the hotel routes leave.
 *
 * Both audit interceptors name an action from "METHOD:/route". A route that
 * is missing from their list still gets a row, but under a made-up name
 * nobody searches for. These tests read the routes from the controllers, so
 * a route added later without a name fails here.
 */

import { CallHandler, ExecutionContext, RequestMethod, Type } from '@nestjs/common';
import { METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { lastValueFrom, of, throwError } from 'rxjs';
import { makePrismaMock as makeDb } from '../../test/mocks/prisma.mock'; // the shared Prisma test double
import { AdminAuditInterceptor } from '../admin/interceptors/audit.interceptor';
import { RATE_LIMIT_ADMIN, RATE_LIMIT_STRICT, RATE_LIMIT_VENDOR, RATE_LIMIT_WRITE } from '../common/throttle-config';
import { PrismaService } from '../prisma/prisma.service';
import { VendorAuditInterceptor } from '../vendor/interceptors/vendor-audit.interceptor';
import { AdminAreasController } from './admin-areas.controller';
import { AdminHotelsController } from './admin-hotels.controller';
import { VendorHotelAreasController } from './vendor-hotel-areas.controller';
import { VendorHotelsController } from './vendor-hotels.controller';

/** What a jest.fn() was called with: the first argument of its first call. */
const argOf = (fn: jest.Mock) => fn.mock.calls[0][0]; // reads the test double

/** "PATCH:/admin/hotels/:id" for every route a controller declares. */
function routesOf(controller: Type<unknown>): string[] {
  const base = Reflect.getMetadata(PATH_METADATA, controller) as string;
  const routes: string[] = [];
  for (const name of Object.getOwnPropertyNames(controller.prototype)) {
    const handler = controller.prototype[name];
    const method = Reflect.getMetadata(METHOD_METADATA, handler) as RequestMethod | undefined;
    if (name === 'constructor' || method === undefined) continue;
    const path = Reflect.getMetadata(PATH_METADATA, handler) as string;
    routes.push(`${RequestMethod[method]}:/${base}${path === '/' ? '' : `/${path}`}`);
  }
  return routes;
}

const changes = (routes: string[]) => routes.filter((route) => !route.startsWith('GET:')).sort();

type Interceptor = AdminAuditInterceptor | VendorAuditInterceptor;

const ROUTE_IDS: Record<string, string> = { id: 'hotel-1', roomTypeId: 'room-1', blockId: 'block-1' };

/** The ids a route really carries: "/admin/hotels" has none, ".../blocks/:blockId" has three. */
function paramsOf(path: string): Record<string, string> {
  return Object.fromEntries(Object.entries(ROUTE_IDS).filter(([name]) => path.split('/').includes(`:${name}`)));
}

/** Runs one request through an interceptor and returns the audit row it wrote. */
async function auditRow(
  make: (prisma: PrismaService) => Interceptor,
  route: string,
  body?: unknown,
  answer: unknown = { ok: true },
) {
  const prisma = makeDb();
  const [method, path] = [route.slice(0, route.indexOf(':')), route.slice(route.indexOf(':') + 1)];
  const request = {
    method,
    // The app serves everything under /api.
    route: { path: `/api${path}` },
    params: paramsOf(path),
    user: { id: 'user-1', fullName: 'Test User' },
    body,
  };
  const context = { switchToHttp: () => ({ getRequest: () => request }) } as unknown as ExecutionContext;
  const next: CallHandler = { handle: () => of(answer) };
  await lastValueFrom(make(prisma as unknown as PrismaService).intercept(context, next));
  await new Promise((resolve) => setImmediate(resolve));

  const create = prisma._client.auditLog.create;
  expect(create).toHaveBeenCalledTimes(1);
  return argOf(create).data as { action: string; entity: string; entityId?: string; actionCategory?: string; details: string };
}

const asAdmin = (prisma: PrismaService) => new AdminAuditInterceptor(prisma);
const asVendor = (prisma: PrismaService) => new VendorAuditInterceptor(prisma);

const ADMIN_ROWS: Record<string, [action: string, entity: string]> = {
  'POST:/admin/hotels': ['CREATE_HOTEL', 'Hotel'],
  'PATCH:/admin/hotels/:id': ['UPDATE_HOTEL', 'Hotel'],
  'PATCH:/admin/hotels/:id/commission': ['UPDATE_HOTEL_COMMISSION', 'Hotel'],
  'PATCH:/admin/hotels/:id/status': ['UPDATE_HOTEL_STATUS', 'Hotel'],
  'POST:/admin/hotels/:id/room-types': ['CREATE_HOTEL_ROOM_TYPE', 'HotelRoomType'],
  'PUT:/admin/hotels/:id/room-types/order': ['REORDER_HOTEL_ROOM_TYPES', 'HotelRoomType'],
  'PATCH:/admin/hotels/:id/room-types/:roomTypeId': ['UPDATE_HOTEL_ROOM_TYPE', 'HotelRoomType'],
  'DELETE:/admin/hotels/:id/room-types/:roomTypeId': ['DELETE_HOTEL_ROOM_TYPE', 'HotelRoomType'],
  'PATCH:/admin/hotels/:id/room-types/:roomTypeId/status': ['UPDATE_HOTEL_ROOM_TYPE_STATUS', 'HotelRoomType'],
  'PUT:/admin/hotels/:id/room-types/:roomTypeId/date-prices': ['SET_HOTEL_DATE_PRICES', 'HotelRoomDatePrice'],
  'POST:/admin/hotels/:id/room-types/:roomTypeId/blocks': ['CREATE_HOTEL_ROOM_BLOCK', 'HotelRoomBlock'],
  'DELETE:/admin/hotels/:id/room-types/:roomTypeId/blocks/:blockId': ['DELETE_HOTEL_ROOM_BLOCK', 'HotelRoomBlock'],
  'POST:/admin/areas': ['CREATE_AREA', 'Area'],
  'PATCH:/admin/areas/:id': ['UPDATE_AREA', 'Area'],
  'DELETE:/admin/areas/:id': ['DELETE_AREA', 'Area'],
};

const VENDOR_ROWS: Record<string, [action: string, entity: string]> = {
  'PATCH:/vendor/hotels/:id': ['UPDATE_HOTEL', 'Hotel'],
  'POST:/vendor/hotels/:id/room-types': ['CREATE_HOTEL_ROOM_TYPE', 'HotelRoomType'],
  'PUT:/vendor/hotels/:id/room-types/order': ['REORDER_HOTEL_ROOM_TYPES', 'HotelRoomType'],
  'PATCH:/vendor/hotels/:id/room-types/:roomTypeId': ['UPDATE_HOTEL_ROOM_TYPE', 'HotelRoomType'],
  'DELETE:/vendor/hotels/:id/room-types/:roomTypeId': ['DELETE_HOTEL_ROOM_TYPE', 'HotelRoomType'],
  'PATCH:/vendor/hotels/:id/room-types/:roomTypeId/status': ['UPDATE_HOTEL_ROOM_TYPE_STATUS', 'HotelRoomType'],
  'PUT:/vendor/hotels/:id/room-types/:roomTypeId/date-prices': ['SET_HOTEL_DATE_PRICES', 'HotelRoomDatePrice'],
  'POST:/vendor/hotels/:id/room-types/:roomTypeId/blocks': ['CREATE_HOTEL_ROOM_BLOCK', 'HotelRoomBlock'],
  'DELETE:/vendor/hotels/:id/room-types/:roomTypeId/blocks/:blockId': ['DELETE_HOTEL_ROOM_BLOCK', 'HotelRoomBlock'],
};

describe('hotel routes in the admin audit log', () => {
  it('has a row name for every route that changes something', () => {
    const declared = changes([...routesOf(AdminHotelsController), ...routesOf(AdminAreasController)]);
    expect(declared).toEqual(Object.keys(ADMIN_ROWS).sort());
  });

  it.each(Object.entries(ADMIN_ROWS))('%s', async (route, [action, entity]) => {
    const row = await auditRow(asAdmin, route, route.startsWith('DELETE') ? undefined : { note: 'x' });
    expect(row).toMatchObject({ action, entity });
    // Routes with no id of their own (a new hotel, a new area) are checked below.
    if (route.includes('/:id')) expect(row.entityId).toBe('hotel-1');
  });

  it('keeps the two rows that can set a commission with the financial rows, and only those', async () => {
    // A hotel may be created with its commission already set.
    const financial = ['PATCH:/admin/hotels/:id/commission', 'POST:/admin/hotels'];
    for (const route of Object.keys(ADMIN_ROWS)) {
      const row = await auditRow(asAdmin, route, {});
      expect({ route, category: row.actionCategory }).toEqual({
        route,
        category: financial.includes(route) ? 'FINANCIAL' : 'OPERATIONAL',
      });
    }
  });

  it('files a new hotel under the id the route answered with', async () => {
    const row = await auditRow(asAdmin, 'POST:/admin/hotels', { commissionPct: 12.5 }, { id: 'new-hotel-1' });
    expect(row).toMatchObject({ action: 'CREATE_HOTEL', entityId: 'new-hotel-1', actionCategory: 'FINANCIAL' });
    expect(row.details).toBe('{"commissionPct":12.5}');
  });

  it('leaves a new hotel row without an id when the answer has none', async () => {
    for (const answer of [undefined, null, {}, { id: 7 }]) {
      const row = await auditRow(asAdmin, 'POST:/admin/hotels', {}, answer);
      expect(row.entityId).toBeUndefined();
    }
  });

  it('takes the id from the answer for a new hotel only', async () => {
    // Another create route that answers with an id keeps its row as before.
    const area = await auditRow(asAdmin, 'POST:/admin/areas', { nameEn: 'West Bay' }, { id: 'area-9' });
    expect(area.entityId).toBeUndefined();
    // A route with its own id keeps that id, whatever the answer holds.
    const room = await auditRow(asAdmin, 'POST:/admin/hotels/:id/room-types', {}, { id: 'room-9' });
    expect(room.entityId).toBe('hotel-1');
  });

  it('writes the reason of a block into the row', async () => {
    const row = await auditRow(asAdmin, 'PATCH:/admin/hotels/:id/status', {
      status: 'BLOCKED',
      reason: 'The photos are not of this hotel.',
    });
    expect(row.details).toContain('The photos are not of this hotel.');
  });

  it('says which room type and which closed period was changed, in front of the body', async () => {
    const status = await auditRow(asAdmin, 'PATCH:/admin/hotels/:id/room-types/:roomTypeId/status', {
      status: 'BLOCKED',
      reason: 'Wrong photos.',
    });
    expect(status.details).toBe('{"roomTypeId":"room-1","status":"BLOCKED","reason":"Wrong photos."}');
    expect(status.entityId).toBe('hotel-1');

    const removed = await auditRow(asAdmin, 'DELETE:/admin/hotels/:id/room-types/:roomTypeId', undefined);
    expect(removed.details).toBe('{"roomTypeId":"room-1"}');

    const block = await auditRow(asAdmin, 'DELETE:/admin/hotels/:id/room-types/:roomTypeId/blocks/:blockId', undefined);
    expect(block.details).toBe('{"roomTypeId":"room-1","blockId":"block-1"}');
    expect(block.entityId).toBe('hotel-1');
  });

  it('keeps the ids of the route when the row text is cut, and when the body carries the same key', async () => {
    const long = await auditRow(asAdmin, 'PATCH:/admin/hotels/:id/room-types/:roomTypeId', {
      descriptionEn: 'x'.repeat(3000),
    });
    expect(long.details).toHaveLength(1000);
    expect(long.details.startsWith('{"roomTypeId":"room-1",')).toBe(true);

    const tampered = await auditRow(asAdmin, 'PATCH:/admin/hotels/:id/room-types/:roomTypeId', {
      roomTypeId: 'another-room',
      totalRooms: 3,
    });
    expect(tampered.details).toBe('{"roomTypeId":"room-1","totalRooms":3}');
  });

  it('writes the body alone for hotel routes that name no room type', async () => {
    const row = await auditRow(asAdmin, 'PATCH:/admin/hotels/:id', { titleEn: 'Sea Hotel' });
    expect(row.details).toBe('{"titleEn":"Sea Hotel"}');
    const order = await auditRow(asAdmin, 'PUT:/admin/hotels/:id/room-types/order', { ids: ['a', 'b'] });
    expect(order.details).toBe('{"ids":["a","b"]}');
  });

  it('writes a failed change with the same ids', async () => {
    const prisma = makeDb();
    const request = {
      method: 'PATCH',
      route: { path: '/api/admin/hotels/:id/room-types/:roomTypeId/status' },
      params: { id: 'hotel-1', roomTypeId: 'room-1' },
      user: { id: 'user-1', fullName: 'Test User' },
      body: { status: 'ACTIVE' },
    };
    const context = { switchToHttp: () => ({ getRequest: () => request }) } as unknown as ExecutionContext;
    const next: CallHandler = { handle: () => throwError(() => new Error('Add a price first.')) };
    await expect(
      lastValueFrom(new AdminAuditInterceptor(prisma as unknown as PrismaService).intercept(context, next)),
    ).rejects.toThrow('Add a price first.');
    await new Promise((resolve) => setImmediate(resolve));
    expect(argOf(prisma._client.auditLog.create).data).toMatchObject({
      action: 'UPDATE_HOTEL_ROOM_TYPE_STATUS',
      entityId: 'hotel-1',
      details: 'FAILED: Add a price first. | {"roomTypeId":"room-1","status":"ACTIVE"}',
    });
  });

  it('still files activity and vendor routes as before', async () => {
    const cases: [string, string, string][] = [
      ['POST:/admin/activities/:id/blocks', 'CREATE_ACTIVITY_BLOCK', 'ActivityBlock'],
      ['PATCH:/admin/activities/:id', 'UPDATE_ACTIVITY', 'Activity'],
      ['PATCH:/admin/vendors/:id/commission', 'UPDATE_VENDOR_COMMISSION', 'Vendor'],
    ];
    for (const [route, action, entity] of cases) {
      expect(await auditRow(asAdmin, route, {})).toMatchObject({ action, entity });
    }
  });

  it('adds nothing to the rows of routes outside /hotels', async () => {
    // An activity block route has a :blockId too. Its row stays as it was.
    const block = await auditRow(asAdmin, 'DELETE:/admin/activities/:id/blocks/:blockId', undefined);
    expect(block).toMatchObject({ action: 'DELETE_ACTIVITY_BLOCK', entityId: 'hotel-1', details: '{}' });
    const activity = await auditRow(asAdmin, 'PATCH:/admin/activities/:id', { titleEn: 'Dhow' }, { id: 'other' });
    expect(activity).toMatchObject({ entityId: 'hotel-1', details: '{"titleEn":"Dhow"}', actionCategory: 'OPERATIONAL' });
  });
});

describe('hotel routes in the vendor audit log', () => {
  it('has a row name for every route that changes something', () => {
    const declared = changes([...routesOf(VendorHotelsController), ...routesOf(VendorHotelAreasController)]);
    expect(declared).toEqual(Object.keys(VENDOR_ROWS).sort());
  });

  it.each(Object.entries(VENDOR_ROWS))('%s', async (route, [action, entity]) => {
    const row = await auditRow(asVendor, route, route.startsWith('DELETE') ? undefined : { note: 'x' });
    expect(row).toMatchObject({ action, entity, entityId: 'hotel-1' });
  });

  it('says which room type and which closed period was changed, in front of the body', async () => {
    const status = await auditRow(asVendor, 'PATCH:/vendor/hotels/:id/room-types/:roomTypeId/status', {
      status: 'INACTIVE',
    });
    expect(status.details).toBe('{"roomTypeId":"room-1","status":"INACTIVE"}');
    expect(status.entityId).toBe('hotel-1');

    const prices = await auditRow(asVendor, 'PUT:/vendor/hotels/:id/room-types/:roomTypeId/date-prices', {
      dates: ['2027-03-01'],
      refundablePrice: 700,
    });
    expect(prices.details).toBe('{"roomTypeId":"room-1","dates":["2027-03-01"],"refundablePrice":700}');

    const block = await auditRow(asVendor, 'DELETE:/vendor/hotels/:id/room-types/:roomTypeId/blocks/:blockId', undefined);
    expect(block.details).toBe('{"roomTypeId":"room-1","blockId":"block-1"}');

    const hotel = await auditRow(asVendor, 'PATCH:/vendor/hotels/:id', { titleEn: 'Sea Hotel' });
    expect(hotel.details).toBe('{"titleEn":"Sea Hotel"}');
  });

  it('still files activity block routes as before', async () => {
    const row = await auditRow(asVendor, 'POST:/vendor/activities/:id/blocks', {});
    expect(row).toMatchObject({ action: 'CREATE_ACTIVITY_BLOCK', entity: 'ActivityBlock' });
    const removed = await auditRow(asVendor, 'DELETE:/vendor/activities/:id/blocks/:blockId', undefined);
    expect(removed).toMatchObject({ action: 'DELETE_ACTIVITY_BLOCK', entityId: 'hotel-1', details: '{}' });
  });

  it('writes a row for a request with no body', async () => {
    const row = await auditRow(asVendor, 'DELETE:/vendor/activities/:id', undefined);
    expect(row).toMatchObject({ action: 'DELETE_ACTIVITY', entity: 'Activity', details: '{}' });
  });
});

describe('what the hotel controllers offer', () => {
  it('gives a vendor no way to add a hotel, set its status or its commission', () => {
    const vendor = routesOf(VendorHotelsController);
    expect(vendor).not.toContain('POST:/vendor/hotels');
    expect(vendor).not.toContain('PATCH:/vendor/hotels/:id/status');
    expect(vendor).not.toContain('PATCH:/vendor/hotels/:id/commission');
    expect(vendor).not.toContain('DELETE:/vendor/hotels/:id');
  });

  it('gives a vendor only a read of the areas', () => {
    expect(routesOf(VendorHotelAreasController)).toEqual(['GET:/vendor/hotel-areas']);
  });

  it('declares the fixed route "order" before the routes that take a room type id', () => {
    for (const controller of [AdminHotelsController, VendorHotelsController]) {
      const routes = routesOf(controller).map((route) => route.replace(/^[A-Z]+:\/(admin|vendor)/, ''));
      const order = routes.indexOf('/hotels/:id/room-types/order');
      const byId = routes.indexOf('/hotels/:id/room-types/:roomTypeId');
      expect(order).toBeGreaterThanOrEqual(0);
      expect(order).toBeLessThan(byId);
    }
  });
});

// ─── Rate limits ─────────────────────────────────────────────────────────────

/**
 * A limit set on a route replaces the limit of its controller. Form saves
 * keep the write limit (10 a minute). The routes a person taps once per step
 * must NOT have it: moving a room type from place 12 to place 1 is 11 taps,
 * and the 11th would be refused for the rest of the minute.
 */
describe('rate limits of the hotel routes', () => {
  const LIMIT = 'THROTTLER:LIMITshort';
  const controllers: [Type<unknown>, 'admin' | 'vendor', number][] = [
    [AdminHotelsController, 'admin', RATE_LIMIT_ADMIN.short.limit],
    [VendorHotelsController, 'vendor', RATE_LIMIT_VENDOR.short.limit],
  ];

  /** "PATCH:/admin/hotels/:id" -> the limit set on that route itself, or undefined. */
  function ownLimits(controller: Type<unknown>): Record<string, number | undefined> {
    const base = Reflect.getMetadata(PATH_METADATA, controller) as string;
    const limits: Record<string, number | undefined> = {};
    for (const name of Object.getOwnPropertyNames(controller.prototype)) {
      const handler = controller.prototype[name];
      const method = Reflect.getMetadata(METHOD_METADATA, handler) as RequestMethod | undefined;
      if (name === 'constructor' || method === undefined) continue;
      const path = Reflect.getMetadata(PATH_METADATA, handler) as string;
      limits[`${RequestMethod[method]}:/${base}${path === '/' ? '' : `/${path}`}`] = Reflect.getMetadata(LIMIT, handler);
    }
    return limits;
  }

  const tappedPerStep = (side: string) => [
    `PUT:/${side}/hotels/:id/room-types/order`,
    `PATCH:/${side}/hotels/:id/room-types/:roomTypeId/status`,
    `DELETE:/${side}/hotels/:id/room-types/:roomTypeId/blocks/:blockId`,
  ];

  it.each(controllers)('%p: the controller limit is the generous one for its side', (controller, _side, limit) => {
    expect(Reflect.getMetadata(LIMIT, controller)).toBe(limit);
  });

  it.each(controllers)('%p: reorder, room type status and block delete use the controller limit', (controller, side) => {
    const limits = ownLimits(controller);
    for (const route of tappedPerStep(side)) {
      expect(Object.keys(limits)).toContain(route);
      expect({ route, limit: limits[route] }).toEqual({ route, limit: undefined });
    }
  });

  it.each(controllers)('%p: every other change keeps a limit of its own, reads have none', (controller, side) => {
    const limits = ownLimits(controller);
    for (const [route, limit] of Object.entries(limits)) {
      if (tappedPerStep(side).includes(route)) continue;
      const expected = route.startsWith('GET:')
        ? undefined
        : route === 'PATCH:/admin/hotels/:id/commission'
          ? RATE_LIMIT_STRICT.short.limit
          : RATE_LIMIT_WRITE.short.limit;
      expect({ route, limit }).toEqual({ route, limit: expected });
    }
  });
});
