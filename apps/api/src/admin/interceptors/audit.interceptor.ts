import {
  Injectable,
  Logger,
  NestInterceptor,
  ExecutionContext,
  CallHandler,
} from '@nestjs/common';
import { Observable } from 'rxjs';
import { tap } from 'rxjs/operators';
import { hotelAuditDetails } from '../../hotels/hotel-audit';
import { PrismaService } from '../../prisma/prisma.service';

/**
 * Automatically logs every admin mutation (POST, PATCH, DELETE) to the audit_logs table.
 * Applied at the controller level — no need to add logging to each method individually.
 *
 * Maps route patterns to human-readable action names.
 * Strips sensitive fields (password, token) from logged details.
 */
@Injectable()
export class AdminAuditInterceptor implements NestInterceptor {
  private readonly logger = new Logger(AdminAuditInterceptor.name);

  constructor(private prisma: PrismaService) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<any> {
    const req = context.switchToHttp().getRequest();
    const method: string = req.method;

    // Only log mutations — skip reads
    if (['GET', 'HEAD', 'OPTIONS'].includes(method)) {
      return next.handle();
    }

    return next.handle().pipe(
      tap({
        next: (response) => {
          // Audit DB write is async w.r.t. the response (we don't want a
          // slow audit-log INSERT to block the admin's HTTP roundtrip),
          // BUT failures must NOT be silently swallowed. The previous
          // `.catch(() => {})` form hid every audit-write failure: a DB
          // hiccup, table-lock, or transient connection-pool exhaustion
          // would let the admin action complete with no audit row, and
          // the regulator-facing trail would silently grow holes.
          //
          // New form: fire-and-forget for latency, but route any error
          // to a structured logger. CloudWatch then carries an explicit
          // signal we can alert on (`AdminAuditInterceptor` ERROR
          // count > 0 in last 5 min). The admin action still succeeds —
          // we deliberately don't roll back here because the interceptor
          // runs AFTER the business mutation and failing the response
          // would mislead the admin into thinking the action didn't
          // happen. The right place for transactional rollback is
          // *inside* services that already use $transaction (B7
          // service-level pattern). The interceptor stays as the
          // belt-and-braces backstop with loud failure-logging.
          this.logAction(req, method, null, response).catch((auditErr) => {
            const kind = auditErr instanceof Error ? auditErr.name : 'UnknownError';
            this.logger.error(
              `Audit write failed for ${method} ${req.route?.path || req.url} (${kind})`,
            );
          });
        },
        error: (err) => {
          // Also log failed mutations (helps detect abuse). Same loud
          // failure-handling rule applies if the audit write itself
          // fails — never swallow.
          this.logAction(req, method, err?.message || 'Unknown error').catch((auditErr) => {
            const kind = auditErr instanceof Error ? auditErr.name : 'UnknownError';
            this.logger.error(
              `Audit-failure write failed for ${method} ${req.route?.path || req.url} (${kind})`,
            );
          });
        },
      }),
    );
  }

  private async logAction(req: any, method: string, error: string | null, response?: unknown) {
    const user = req.user;
    if (!user) return; // Guard didn't pass — nothing to log

    const route = req.route?.path || req.url;
    const action = this.resolveAction(method, route);
    const entity = this.resolveEntity(route);
    // A new hotel has no id in its route, so its row takes the id from the
    // answer. Every other row keeps the id of the route, as before.
    const entityId = action === 'CREATE_HOTEL' ? this.createdId(response) : req.params?.id;

    // Sanitize request body — never log passwords, tokens, or secrets
    // A body-less request (DELETE, or PATCH with no payload) has req.body
    // undefined; JSON.stringify(undefined) is undefined and the slice below
    // threw, so those actions were never audited. Log them with `{}`.
    // Hotel routes also say which room type or closed period was changed.
    const safeBody = hotelAuditDetails(route, req.params, this.sanitizeBody(req.body) ?? {});
    const details = error
      ? `FAILED: ${error} | ${JSON.stringify(safeBody)}`
      : JSON.stringify(safeBody);

    await this.prisma.client.auditLog.create({
      data: {
        actorType: 'ADMIN',
        actorId: user.id,
        actorName: user.fullName || `user:${user.id.slice(0, 8)}`,
        action,
        entity,
        entityId: entityId || undefined,
        details: details.slice(0, 1000),
        actionCategory: this.classifyCategory(action),
      },
    });
  }

  /**
   * Classify an admin action as FINANCIAL or OPERATIONAL for retention.
   * FINANCIAL events are kept 7 years per Qatar PDPL + GDPR + standard
   * financial-records regulation; OPERATIONAL events age out per
   * RETENTION_AUDIT_LOG_DAYS (default 180 d). New action codes default
   * to OPERATIONAL — explicitly add FINANCIAL ones here so the next
   * reviewer sees the intent and reconciliation never relies on a
   * fallback misclassifying real money flows.
   */
  private classifyCategory(action: string): 'FINANCIAL' | 'OPERATIONAL' {
    const FINANCIAL_PREFIXES = [
      'PAYMENT_',          // PAYMENT_HASH_MISMATCH, PAYMENT_COUPON_INVALID_AT_CONFIRMATION
      'PAYOUT_',           // (any service-emitted payout audits)
      'LOYALTY_',          // LOYALTY_POINTS_AWARDED, etc.
      'BOOKING_CANCELLED', // refund-bearing cancels emit BOOKING_CANCELLED_*
      'REFUND_',           // (any refund-decision audits)
    ];
    const FINANCIAL_EXACT = new Set([
      'MARK_PAYOUT_PAID',
      'REVERT_PAYOUT_TO_UNPAID',
      'PROCESS_PAYOUT_REQUEST',
      'REVERT_PAYOUT_REQUEST',
      'UPDATE_VENDOR_COMMISSION',
      'UPDATE_HOTEL_COMMISSION', // changes every future payout of that hotel
      'CREATE_HOTEL',            // a hotel may be created with its commission already set
      'UPDATE_LOYALTY_CONFIG',
      'ADJUST_USER_POINTS',
      'UPDATE_BOOKING_STATUS', // can flip a paid booking to CANCELLED → refund
      'MARK_PAYMENT_PAID',     // admin confirms a gateway payment by hand
      'RESCHEDULE_BOOKING',    // moves a paid booking; records a price difference settled outside
      'DELETE_VENDOR',         // affects payouts of past bookings
      'DELETE_USER',           // affects past payments / financial records
      'BULK_DELETE_USERS',
    ]);
    if (FINANCIAL_EXACT.has(action)) return 'FINANCIAL';
    for (const prefix of FINANCIAL_PREFIXES) {
      if (action.startsWith(prefix)) return 'FINANCIAL';
    }
    return 'OPERATIONAL';
  }

  /** The id of the row a create route answered with, when it has one. */
  private createdId(response: unknown): string | undefined {
    const id = (response as { id?: unknown } | null | undefined)?.id;
    return typeof id === 'string' ? id : undefined;
  }

  /** Map HTTP method + route to a human-readable action */
  private resolveAction(method: string, route: string): string {
    const routeMap: Record<string, string> = {
      // Vendors
      'PATCH:/admin/vendors/:id/status': 'UPDATE_VENDOR_STATUS',
      'PATCH:/admin/vendors/:id/trust': 'UPDATE_VENDOR_TRUST',
      'PATCH:/admin/vendors/:id/commission': 'UPDATE_VENDOR_COMMISSION',
      'DELETE:/admin/vendors/:id': 'DELETE_VENDOR',
      // Activities
      'PATCH:/admin/activities/:id/status': 'UPDATE_ACTIVITY_STATUS',
      'PATCH:/admin/activities/:id/feature': 'TOGGLE_ACTIVITY_FEATURED',
      'PUT:/admin/activities/featured/order': 'REORDER_FEATURED_ACTIVITIES',
      'DELETE:/admin/activities/featured/:id': 'UNFEATURE_ACTIVITY',
      'PATCH:/admin/activities/:id': 'UPDATE_ACTIVITY',
      // Activity availability blocks
      'POST:/admin/activities/:id/blocks': 'CREATE_ACTIVITY_BLOCK',
      'POST:/admin/activities/:id/blocks/bulk-delete': 'DELETE_ACTIVITY_BLOCKS_BULK',
      'DELETE:/admin/activities/:id/blocks/:blockId': 'DELETE_ACTIVITY_BLOCK',
      // Hotels
      'POST:/admin/hotels': 'CREATE_HOTEL',
      'PATCH:/admin/hotels/:id': 'UPDATE_HOTEL',
      'PATCH:/admin/hotels/:id/commission': 'UPDATE_HOTEL_COMMISSION',
      'PATCH:/admin/hotels/:id/status': 'UPDATE_HOTEL_STATUS',
      'POST:/admin/hotels/:id/room-types': 'CREATE_HOTEL_ROOM_TYPE',
      'PUT:/admin/hotels/:id/room-types/order': 'REORDER_HOTEL_ROOM_TYPES',
      'PATCH:/admin/hotels/:id/room-types/:roomTypeId': 'UPDATE_HOTEL_ROOM_TYPE',
      'DELETE:/admin/hotels/:id/room-types/:roomTypeId': 'DELETE_HOTEL_ROOM_TYPE',
      'PATCH:/admin/hotels/:id/room-types/:roomTypeId/status': 'UPDATE_HOTEL_ROOM_TYPE_STATUS',
      'PUT:/admin/hotels/:id/room-types/:roomTypeId/date-prices': 'SET_HOTEL_DATE_PRICES',
      'POST:/admin/hotels/:id/room-types/:roomTypeId/blocks': 'CREATE_HOTEL_ROOM_BLOCK',
      'DELETE:/admin/hotels/:id/room-types/:roomTypeId/blocks/:blockId': 'DELETE_HOTEL_ROOM_BLOCK',
      // Areas of a city (used by hotels)
      'POST:/admin/areas': 'CREATE_AREA',
      'PATCH:/admin/areas/:id': 'UPDATE_AREA',
      'DELETE:/admin/areas/:id': 'DELETE_AREA',
      // Users
      'PATCH:/admin/users/:id/role': 'UPDATE_USER_ROLE',
      'PATCH:/admin/users/:id/deactivate': 'TOGGLE_USER_ACTIVE',
      'DELETE:/admin/users/:id': 'DELETE_USER',
      // Bookings
      'PATCH:/admin/bookings/:id/status': 'UPDATE_BOOKING_STATUS',
      // Gateway payments (debit-card rescue)
      'POST:/admin/payments/:id/mark-paid': 'MARK_PAYMENT_PAID',
      'POST:/admin/bookings/:id/reschedule': 'RESCHEDULE_BOOKING',
      // Countries, Cities, Categories
      'POST:/admin/settings/countries': 'CREATE_COUNTRY',
      'PATCH:/admin/settings/countries/:id': 'UPDATE_COUNTRY',
      'DELETE:/admin/settings/countries/:id': 'DELETE_COUNTRY',
      'POST:/admin/settings/cities': 'CREATE_CITY',
      'PATCH:/admin/settings/cities/:id': 'UPDATE_CITY',
      'DELETE:/admin/settings/cities/:id': 'DELETE_CITY',
      'POST:/admin/settings/categories': 'CREATE_CATEGORY',
      'PATCH:/admin/settings/categories/:id': 'UPDATE_CATEGORY',
      'DELETE:/admin/settings/categories/:id': 'DELETE_CATEGORY',
      // Coupons
      'POST:/admin/coupons': 'CREATE_COUPON',
      'PATCH:/admin/coupons/:id/status': 'UPDATE_COUPON_STATUS',
      'DELETE:/admin/coupons/:id': 'DELETE_COUPON',
      // Settings
      'PATCH:/admin/settings/commission': 'UPDATE_COMMISSION',
      'PATCH:/admin/settings/platform': 'UPDATE_PLATFORM_SETTINGS',
      // Trending
      'POST:/admin/settings/trending': 'CREATE_TRENDING',
      'PATCH:/admin/settings/trending/:id': 'UPDATE_TRENDING',
      'DELETE:/admin/settings/trending/:id': 'DELETE_TRENDING',
      // Reviews
      'DELETE:/admin/reviews/:id': 'DELETE_REVIEW',
      'PATCH:/admin/reviews/:id/comment': 'MODERATE_REVIEW_COMMENT',
      // Payouts
      'POST:/admin/payouts/mark-paid': 'MARK_PAYOUT_PAID',
      'POST:/admin/payouts/mark-unpaid': 'REVERT_PAYOUT_TO_UNPAID',
      'PATCH:/admin/payout-requests/:id': 'PROCESS_PAYOUT_REQUEST',
      'POST:/admin/payout-requests/:id/revert': 'REVERT_PAYOUT_REQUEST',
      // Bulk
      'POST:/admin/bulk/vendors/status': 'BULK_UPDATE_VENDOR_STATUS',
      'POST:/admin/bulk/activities/status': 'BULK_UPDATE_ACTIVITY_STATUS',
      'POST:/admin/bulk/users/delete': 'BULK_DELETE_USERS',
      // Profile
      'PATCH:/admin/profile': 'UPDATE_ADMIN_PROFILE',
      'PATCH:/admin/profile/password': 'CHANGE_ADMIN_PASSWORD',
      // Loyalty (WANASA)
      'PATCH:/admin/loyalty/config': 'UPDATE_LOYALTY_CONFIG',
      'PATCH:/admin/loyalty/users/:id/points': 'ADJUST_USER_POINTS',
      // System
      'POST:/admin/system/cleanup': 'MANUAL_CLEANUP',
      // Upload
      'POST:/admin/upload-category-image': 'UPLOAD_CATEGORY_IMAGE',
    };

    // Strip global prefix (/api) before lookup
    const cleanRoute = route.replace(/^\/api/, '');
    const key = `${method}:${cleanRoute}`;
    return routeMap[key] || `${method}_${cleanRoute.replace(/\//g, '_').toUpperCase()}`;
  }

  /** Extract entity name from route */
  private resolveEntity(route: string): string {
    if (route.includes('/vendors')) return 'Vendor';
    // Hotels and areas first: hotel routes also contain /blocks and
    // /commission, which the checks below would give to another entity.
    if (route.includes('/hotels')) return this.resolveHotelEntity(route);
    if (route.includes('/areas')) return 'Area';
    // Check /blocks before /activities — block routes contain both substrings.
    if (route.includes('/blocks')) return 'ActivityBlock';
    if (route.includes('/activities')) return 'Activity';
    if (route.includes('/users')) return 'User';
    if (route.includes('/bookings')) return 'Booking';
    if (route.includes('/payments')) return 'Payment';
    if (route.includes('/countries')) return 'Country';
    if (route.includes('/cities')) return 'City';
    if (route.includes('/categories')) return 'Category';
    if (route.includes('/coupons')) return 'Coupon';
    if (route.includes('/trending')) return 'TrendingEvent';
    if (route.includes('/reviews')) return 'Review';
    if (route.includes('/payout-requests')) return 'PayoutRequest';
    if (route.includes('/payouts')) return 'Payout';
    if (route.includes('/commission')) return 'Commission';
    if (route.includes('/platform')) return 'PlatformSettings';
    if (route.includes('/loyalty')) return 'Loyalty';
    if (route.includes('/profile')) return 'AdminProfile';
    if (route.includes('/cleanup')) return 'System';
    return 'Unknown';
  }

  /**
   * The part of a hotel a /admin/hotels route changes. entityId is always the
   * hotel's id; the room type and the closed period are named in the details.
   */
  private resolveHotelEntity(route: string): string {
    if (route.includes('/blocks')) return 'HotelRoomBlock';
    if (route.includes('/date-prices')) return 'HotelRoomDatePrice';
    if (route.includes('/room-types')) return 'HotelRoomType';
    return 'Hotel';
  }

  /** Remove sensitive fields from request body before logging */
  private sanitizeBody(body: any): any {
    if (!body || typeof body !== 'object') return body;

    const redactKeys = [
      'password', 'currentPassword', 'newPassword', 'confirmPassword',
      'token', 'refreshToken', 'accessToken', 'secret', 'apiKey',
      'email', 'phone', 'fullName', 'cardNumber', 'bankAccount', 'bankDetails', 'iban', 'otp', 'code',
    ];
    const imageKeys = ['image', 'coverImage', 'gallery', 'profilePicture'];

    const sanitized: Record<string, any> = {};
    for (const [key, value] of Object.entries(body)) {
      if (redactKeys.includes(key)) {
        sanitized[key] = '[REDACTED]';
      } else if (imageKeys.includes(key)) {
        sanitized[key] = Array.isArray(value) ? `[${value.length} images]` : '[image]';
      } else if (typeof value === 'string' && value.startsWith('data:image')) {
        sanitized[key] = '[base64 image]';
      } else {
        sanitized[key] = value;
      }
    }
    return sanitized;
  }
}
