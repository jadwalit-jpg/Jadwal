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
import { lastValueFrom, of } from 'rxjs';
import { makePrismaMock as makeDb } from '../../test/mocks/prisma.mock'; // the shared Prisma test double
import { AdminAuditInterceptor } from '../admin/interceptors/audit.interceptor';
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

/** Runs one request through an interceptor and returns the audit row it wrote. */
async function auditRow(make: (prisma: PrismaService) => Interceptor, route: string, body?: unknown) {
  const prisma = makeDb();
  const [method, path] = [route.slice(0, route.indexOf(':')), route.slice(route.indexOf(':') + 1)];
  const request = {
    method,
    // The app serves everything under /api.
    route: { path: `/api${path}` },
    params: { id: 'hotel-1', roomTypeId: 'room-1', blockId: 'block-1' },
    user: { id: 'user-1', fullName: 'Test User' },
    body,
  };
  const context = { switchToHttp: () => ({ getRequest: () => request }) } as unknown as ExecutionContext;
  const next: CallHandler = { handle: () => of({ ok: true }) };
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
    expect(row).toMatchObject({ action, entity, entityId: 'hotel-1' });
  });

  it('keeps a change of commission with the financial rows, and only that one', async () => {
    for (const route of Object.keys(ADMIN_ROWS)) {
      const row = await auditRow(asAdmin, route, {});
      const expected = route === 'PATCH:/admin/hotels/:id/commission' ? 'FINANCIAL' : 'OPERATIONAL';
      expect(row.actionCategory).toBe(expected);
    }
  });

  it('writes the reason of a block into the row', async () => {
    const row = await auditRow(asAdmin, 'PATCH:/admin/hotels/:id/status', {
      status: 'BLOCKED',
      reason: 'The photos are not of this hotel.',
    });
    expect(row.details).toContain('The photos are not of this hotel.');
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

  it('still files activity block routes as before', async () => {
    const row = await auditRow(asVendor, 'POST:/vendor/activities/:id/blocks', {});
    expect(row).toMatchObject({ action: 'CREATE_ACTIVITY_BLOCK', entity: 'ActivityBlock' });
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
