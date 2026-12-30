/**
 * Seeds the rich E2E test fixture set required by the Playwright suite to
 * exercise data-dependent flows without skipping. Idempotent — every upsert
 * is keyed off a stable identifier so re-running converges to the same state.
 *
 * Pre-req: seed-e2e-vendor.ts and seed-e2e-customer.ts have already been run.
 *
 * Creates:
 *   • An ACTIVE Activity owned by e2e-vendor (so vendor activity-list /
 *     edit + customer catalog → activity → book / coupon / loyalty all
 *     have something to land on)
 *   • A PENDING Vendor (different user) so admin-vendor-approval has a row
 *   • An APPROVED Coupon valid right now so customer-coupon-redeem +
 *     admin-coupons can act on it
 *   • A PENDING Booking on the e2e activity for vendor-booking-actions
 *   • A CONFIRMED Booking on the e2e activity for customer-booking-cancel
 *   • A CANCELLED booking with PENDING_REFUND payment for
 *     vendor-refund-decision + admin-refunds-list
 *   • COMPLETED booking with pointsAwarded so customer-loyalty has points
 *   • Bank details on the e2e vendor so payout-request is eligible
 *
 * Usage (inside the api docker container):
 *   docker compose exec -T api npx tsx prisma/seed-e2e-data.ts
 *
 * NOT FOR PRODUCTION.
 */
import * as bcrypt from 'bcrypt';
import * as dotenv from 'dotenv';
import * as path from 'path';
import type { ConfigService } from '@nestjs/config';
import { createSeedPrisma } from './_db-helper';
import { ReviewLinkTokenService } from '../src/catalog/review-link-token.service';

dotenv.config({ path: path.join(__dirname, '../.env') });

const VENDOR_EMAIL = 'vendor@jadwal-test.local';
const CUSTOMER_EMAIL = 'customer@jadwal-test.local';
const PENDING_VENDOR_EMAIL = 'pending-vendor@jadwal-test.local';
const PENDING_VENDOR_PASSWORD = 'S3cure!Pass1';

const ACTIVITY_SLUG = 'e2e-activity';
// Phase F enrichment: extra activities so admin/vendor list pages have rows
// in different statuses (admin-activities-list, vendor-activity-list specs).
const HOURLY_ACTIVE_SLUG = 'e2e-hourly-active-2';
const DAILY_ACTIVE_SLUG = 'e2e-daily-active';
const DAILY_PENDING_SLUG = 'e2e-daily-pending';
const HOURLY_INACTIVE_SLUG = 'e2e-hourly-inactive';

const COUPON_CODE = 'E2EFIVE'; // 5 QAR off
// Phase F: 2nd coupon, claimed by the customer so admin-coupons + vendor-
// coupon-crud see "claimed" rows and customer-coupon-redeem has data.
const COUPON_CLAIMED_CODE = 'E2ECLAIMED';

const PENDING_BOOKING_REF = 'JDWL-E2EPND';
const CONFIRMED_BOOKING_REF = 'JDWL-E2ECNF';
const REFUND_BOOKING_REF = 'JDWL-E2ERFD';
const COMPLETED_BOOKING_REF = 'JDWL-E2ECMP';
// Confirmed AND card-paid, in the future: the admin "Cancel booking" dialog
// shows its refund choice only for such bookings (admin-bookings-cancel e2e).
const PAID_CONFIRMED_BOOKING_REF = 'JDWL-E2EPAID';
// Gateway rescue (PR "Payments: confirm or rescue held debit card payments"):
// a PENDING booking whose PAY2M callback reported success but did not verify.
// GWAY is confirmed by the admin spec; GWBN is only looked at by the customer
// banner spec (never confirmed), so the two specs cannot race each other.
const GATEWAY_MARK_PAID_REF = 'JDWL-E2EGWAY';
const GATEWAY_BANNER_REF = 'JDWL-E2EGWBN';

// Review asks (PR "Reviews: ask customers after their activity"): two COMPLETED
// bookings on activities the customer has NOT reviewed, each with an open ask.
// A feeds the pop-up spec (it taps "Later"), B the /review/<ref> page spec
// (it submits), so the two specs cannot consume each other's fixture.
const REVIEW_ASK_POPUP_REF = 'JDWL-E2ERVWA';
const REVIEW_ASK_PAGE_REF = 'JDWL-E2ERVWB';
// C feeds the no-sign-in link spec: a completed booking on the daily listing
// and the in-app notification whose link carries the booking's signed token.
// It has no ask row, so the pop-up spec still sees only A and B.
const REVIEW_LINK_REF = 'JDWL-E2ERVWC';
// A second customer whose review on e2e-activity carries a comment that waits
// for the admin (admin-review-comments.spec.ts approves and hides it).
const REVIEWER_EMAIL = 'reviewer@jadwal-test.local';
const PENDING_COMMENT = 'Great trip, the crew was kind. Call me on 5551 2345 for photos.';

// Confirmed + card-paid, 15 days out, for the admin "Change date" spec
// (admin-bookings-reschedule.spec.ts), which really moves it. Its own
// booking so the specs that read JDWL-E2EPAID's dates never see them change.
const RESCHEDULE_BOOKING_REF = 'JDWL-E2ERSCH';

// ─── Booking-calendar fixture ──────────────────────────────────────────
// A DAILY activity with exactly ONE unit, so a single booking makes a night
// genuinely unavailable rather than merely reducing a seat count. The calendar
// specs need three distinguishable kinds of day on one activity:
//
//   a night taken by a GUEST      -> still a valid CHECK-OUT (they arrive 14:00)
//   a day the vendor CLOSED       -> not a valid check-out (block runs 00:00)
//   a free day                    -> valid in both roles
//
// One unit also makes the assertions honest: with spare capacity the calendar
// would never mark anything full and the specs would pass without testing
// anything.
// Paid add-ons on the calendar chalet for booking-addons.spec.ts: one of each
// kind (whole group, per person, per booking). Price 0 would be an inclusion.
const E2E_EXTRAS = [
  { name: 'VIP cabin', nameAr: 'كابينة VIP', price: 100, perPerson: true, wholeGroup: true },
  { name: 'Lunch box', nameAr: 'وجبة غداء', price: 50, perPerson: true },
  { name: 'Photographer', nameAr: 'مصور', price: 200 },
];
// ─── Phone-layout fixture (apps/web/e2e/phone-layout.spec.ts) ───────────
// One listing whose every customer-visible text is as awkward as a vendor can
// make it: the address is a pasted Google Maps link of about 300 characters
// (what made a real listing page wider than the phone), the titles are long
// (the Arabic one is over 80 characters), and the description, the inclusions,
// the add-ons and a review hold words that have no space to break at. A
// completed booking puts the same listing in My Bookings. Not featured, so the
// home page row and the featured-order spec are unaffected.
const PHONE_SLUG = 'e2e-phone-layout';
const PHONE_BOOKING_REF = 'JDWL-E2EPHONE';
const PHONE_LONG_WORD = 'Unbroken' + 'LongWordWithNoSpaces'.repeat(6);
const PHONE_MAPS_URL =
  'https://www.google.com/maps/place/Phone+Layout+Check+Villa/@25.2854473,51.5310398,17z/data=' +
  '!3m1!4b1!4m6!3m5!1s0x0:0x0!8m2!3d25.2854473!4d51.5310398!16s'.repeat(4);
const PHONE_TITLE_EN = `Phone layout check villa with a private pool, garden majlis and ${PHONE_LONG_WORD.slice(0, 60)}`;
const PHONE_TITLE_AR =
  'فيلا فحص تنسيق الهاتف مع مسبح خاص ومجلس خارجي واسع ومنطقة شواء وملعب للأطفال تناسب العائلات والمجموعات الكبيرة في شمال قطر';
const PHONE_EXTRAS = [
  // price 0 = an inclusion ("What's included")
  { name: `Outdoor dome tent ${PHONE_LONG_WORD.slice(0, 70)}`, nameAr: `خيمة خارجية على شكل قبة ${'ـ'.repeat(60)}واسعة`, price: 0, perPerson: false },
  { name: '2. Kitchen and dining area', nameAr: '2. المطبخ ومنطقة تناول الطعام', price: 0, perPerson: false },
  // No Arabic name: the Arabic page falls back to the English one (vendor data).
  { name: 'Two master bedrooms with attached bathroom (king-size bed in each room)', price: 0, perPerson: false },
  // paid add-ons
  { name: `Private chef dinner ${PHONE_LONG_WORD.slice(0, 64)}`, nameAr: `عشاء مع طاهٍ خاص ${'ـ'.repeat(56)}للمجموعة`, price: 350, perPerson: false },
  { name: 'Airport pick-up and drop-off in a seven-seat family car, per person', nameAr: 'التوصيل من وإلى المطار بسيارة عائلية بسبعة مقاعد، للشخص الواحد', price: 75, perPerson: true },
];

const CAL_SLUG = 'e2e-calendar-daily';
const CAL_BOOKING_REF = 'JDWL-E2ECAL';
/** Days from today. Far enough out to be unambiguous, close enough that the
 *  two-month calendar view shows them without navigation. */
const CAL_BOOKED_OFFSET = 20;
const CAL_BLOCKED_OFFSET = 24;

async function main() {
  if (process.env.NODE_ENV === 'production') {
    throw new Error('Refusing to seed E2E data in production');
  }

  const prisma = createSeedPrisma();

  // Resolve required pre-existing entities.
  const country = await prisma.country.findFirst();
  if (!country) throw new Error('Seed at least one Country before this script.');
  const city = await prisma.city.findFirst({ where: { countryId: country.id } });
  if (!city) throw new Error('Seed at least one City before this script.');
  const category = await prisma.category.findFirst({ where: { parentId: null } });
  if (!category) throw new Error('Seed at least one root Category before this script.');

  const vendorUser = await prisma.user.findUnique({ where: { email: VENDOR_EMAIL }, include: { vendorProfile: true } });
  if (!vendorUser?.vendorProfile) throw new Error(`Run seed-e2e-vendor.ts first (no vendor for ${VENDOR_EMAIL}).`);
  const customerUser = await prisma.user.findUnique({ where: { email: CUSTOMER_EMAIL } });
  if (!customerUser) throw new Error(`Run seed-e2e-customer.ts first (no user for ${CUSTOMER_EMAIL}).`);

  // ─── Ensure vendor has bank details so payout is eligible ─────────────
  await prisma.vendor.update({
    where: { id: vendorUser.vendorProfile.id },
    data: {
      bankDetails: { iban: 'QA00JDWL0000000000000000', holder: 'E2E Test Vendor', bankName: 'Test Bank' },
      phone: vendorUser.vendorProfile.phone ?? '+97400000000',
    },
  });

  // ─── ACTIVE Activity owned by e2e-vendor ──────────────────────────────
  const activity = await prisma.activity.upsert({
    where: { slug: ACTIVITY_SLUG },
    create: {
      slug: ACTIVITY_SLUG,
      vendorId: vendorUser.vendorProfile.id,
      countryId: country.id,
      categoryId: category.id,
      cityId: city.id,
      titleEn: 'E2E Desert Tour',
      titleAr: 'جولة الصحراء التجريبية',
      descriptionEn: 'A fixed test activity used by Playwright specs. Do not use in production. This description is intentionally long enough to satisfy the wizard validation rules (min 50 chars).',
      descriptionAr: 'نشاط ثابت يستخدمه اختبار Playwright. هذا الوصف طويل بما فيه الكفاية لتلبية قواعد التحقق من صحة المعالج (50 حرفًا كحد أدنى).',
      pricePerPerson: 100,
      durationValue: 2,
      capacity: 20,
      locationLat: 25.286,
      locationLng: 51.534,
      locationAddress: 'Doha, Qatar',
      bookingType: 'HOURLY',
      pricingModel: 'PER_PERSON',
      checkInTime: '08:00',
      checkOutTime: '22:00',
      status: 'ACTIVE',
      isFeatured: false,
      activeDays: ['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT', 'SUN'],
    },
    update: {
      status: 'ACTIVE',
      vendorId: vendorUser.vendorProfile.id,
      countryId: country.id,
      categoryId: category.id,
      cityId: city.id,
      descriptionEn: 'A fixed test activity used by Playwright specs. Do not use in production. This description is intentionally long enough to satisfy the wizard validation rules (min 50 chars).',
      descriptionAr: 'نشاط ثابت يستخدمه اختبار Playwright. هذا الوصف طويل بما فيه الكفاية لتلبية قواعد التحقق من صحة المعالج (50 حرفًا كحد أدنى).',
    },
  });

  // ─── PENDING Vendor for admin-vendor-approval ─────────────────────────
  const pendingHash = await bcrypt.hash(PENDING_VENDOR_PASSWORD, 12);
  const pendingUser = await prisma.user.upsert({
    where: { email: PENDING_VENDOR_EMAIL },
    create: {
      email: PENDING_VENDOR_EMAIL,
      fullName: 'Pending Vendor',
      password: pendingHash,
      role: 'VENDOR',
      emailVerified: true,
    },
    update: {
      password: pendingHash,
      role: 'VENDOR',
      emailVerified: true,
      lockedUntil: null,
    },
  });
  await prisma.vendor.upsert({
    where: { userId: pendingUser.id },
    create: {
      userId: pendingUser.id,
      businessNameEn: 'Pending Test Vendor',
      businessNameAr: 'بائع قيد المراجعة',
      businessId: 'E2E-PENDING-0001',
      slug: 'e2e-pending-vendor',
      countryId: country.id,
      status: 'PENDING',
    },
    update: { status: 'PENDING', countryId: country.id },
  });

  // ─── APPROVED Coupon valid right now ─────────────────────────────────
  const validFrom = new Date(Date.now() - 24 * 60 * 60 * 1000);
  const validTo = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);
  await prisma.coupon.upsert({
    where: { code: COUPON_CODE },
    create: {
      code: COUPON_CODE,
      vendorId: vendorUser.vendorProfile.id,
      discountType: 'FIXED',
      discountValue: 5,
      validFrom,
      validTo,
      status: 'APPROVED',
    },
    update: {
      validFrom,
      validTo,
      status: 'APPROVED',
      discountType: 'FIXED',
      discountValue: 5,
      vendorId: vendorUser.vendorProfile.id,
    },
  });

  // ─── Bookings ─────────────────────────────────────────────────────────
  // PENDING: future date so vendor-booking-actions can confirm/reject it
  const pendingStart = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
  const pendingEnd = new Date(pendingStart.getTime() + 2 * 60 * 60 * 1000);
  await prisma.booking.upsert({
    where: { ref: PENDING_BOOKING_REF },
    create: {
      ref: PENDING_BOOKING_REF,
      activityId: activity.id,
      vendorId: vendorUser.vendorProfile.id,
      customerId: customerUser.id,
      startDatetime: pendingStart,
      endDatetime: pendingEnd,
      guests: 2,
      bookingPhone: '+97455123456',
      totalPrice: 200,
      serviceFee: 0,
      status: 'PENDING',
      // Mark the payment email-OTP step-up as already done, so the booking
      // detail page shows the "Proceed to Payment" button (needsEmailOtp =
      // PENDING && !emailOtpVerifiedAt). customer-activity-book-mock-pay needs it.
      emailOtpVerifiedAt: new Date(),
    },
    update: {
      status: 'PENDING',
      startDatetime: pendingStart,
      endDatetime: pendingEnd,
      emailOtpVerifiedAt: new Date(),
    },
  });

  // CONFIRMED: future date so customer-booking-cancel-refund can cancel
  const confirmedStart = new Date(Date.now() + 14 * 24 * 60 * 60 * 1000);
  const confirmedEnd = new Date(confirmedStart.getTime() + 2 * 60 * 60 * 1000);
  await prisma.booking.upsert({
    where: { ref: CONFIRMED_BOOKING_REF },
    create: {
      ref: CONFIRMED_BOOKING_REF,
      activityId: activity.id,
      vendorId: vendorUser.vendorProfile.id,
      customerId: customerUser.id,
      startDatetime: confirmedStart,
      endDatetime: confirmedEnd,
      guests: 2,
      bookingPhone: '+97455123456',
      totalPrice: 200,
      serviceFee: 0,
      status: 'CONFIRMED',
    },
    update: {
      status: 'CONFIRMED',
      startDatetime: confirmedStart,
      endDatetime: confirmedEnd,
    },
  });

  // CANCELLED + REFUND_PENDING: vendor-refund-decision + admin-refunds-list
  const refundStart = new Date(Date.now() - 1 * 24 * 60 * 60 * 1000);
  const refundEnd = new Date(refundStart.getTime() + 2 * 60 * 60 * 1000);
  const refundBooking = await prisma.booking.upsert({
    where: { ref: REFUND_BOOKING_REF },
    create: {
      ref: REFUND_BOOKING_REF,
      activityId: activity.id,
      vendorId: vendorUser.vendorProfile.id,
      customerId: customerUser.id,
      startDatetime: refundStart,
      endDatetime: refundEnd,
      guests: 1,
      bookingPhone: '+97455123456',
      totalPrice: 100,
      serviceFee: 0,
      status: 'CANCELLED',
      cancelledAt: new Date(),
      cancelledBy: 'CUSTOMER',
    },
    update: {
      status: 'CANCELLED',
      cancelledAt: new Date(),
      cancelledBy: 'CUSTOMER',
    },
  });
  // Link a payment in REFUND_PENDING state — distinct gatewayTxnId per ref
  // because the field is @unique.
  const refundPayment = await prisma.payment.upsert({
    where: { gatewayTxnId: `E2E-REFUND-TXN-${REFUND_BOOKING_REF}` },
    create: {
      bookingId: refundBooking.id,
      amount: 100,
      currency: 'QAR',
      gatewayTxnId: `E2E-REFUND-TXN-${REFUND_BOOKING_REF}`,
      status: 'REFUND_PENDING',
      method: 'CARD',
      paidAt: refundStart,
    },
    update: { status: 'REFUND_PENDING', bookingId: refundBooking.id },
  });
  await prisma.booking.update({
    where: { id: refundBooking.id },
    data: { paymentId: refundPayment.id },
  });

  // COMPLETED + pointsAwarded — gives the customer real loyalty points,
  // AND attaches a SUCCESS payment with payoutStatus=UNPAID so the
  // vendor's earnings page shows an eligible balance for payout-request.
  const completedStart = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
  const completedEnd = new Date(completedStart.getTime() + 2 * 60 * 60 * 1000);
  const completedBooking = await prisma.booking.upsert({
    where: { ref: COMPLETED_BOOKING_REF },
    create: {
      ref: COMPLETED_BOOKING_REF,
      activityId: activity.id,
      vendorId: vendorUser.vendorProfile.id,
      customerId: customerUser.id,
      startDatetime: completedStart,
      endDatetime: completedEnd,
      guests: 1,
      bookingPhone: '+97455123456',
      totalPrice: 500,
      serviceFee: 0,
      status: 'COMPLETED',
      pointsAwarded: true,
    },
    update: {
      status: 'COMPLETED',
      pointsAwarded: true,
      totalPrice: 500,
    },
  });
  const completedPayment = await prisma.payment.upsert({
    where: { gatewayTxnId: `E2E-PAID-TXN-${COMPLETED_BOOKING_REF}` },
    create: {
      bookingId: completedBooking.id,
      amount: 500,
      currency: 'QAR',
      gatewayTxnId: `E2E-PAID-TXN-${COMPLETED_BOOKING_REF}`,
      status: 'SUCCESS',
      payoutStatus: 'UNPAID',
      method: 'CARD',
      paidAt: completedStart,
    },
    update: {
      status: 'SUCCESS',
      payoutStatus: 'UNPAID',
      bookingId: completedBooking.id,
    },
  });
  await prisma.booking.update({
    where: { id: completedBooking.id },
    data: { paymentId: completedPayment.id },
  });

  // Confirmed + card-paid booking 20 days out, for the admin cancel spec
  // (which only opens and dismisses the "refunded outside" dialog). Its
  // createdAt is pinned one day BEFORE the unpaid JDWL-E2ECNF so it is never
  // the customer's newest confirmed booking: customer-booking-cancel-refund
  // .spec.ts cancels the newest one (/bookings/my?status=CONFIRMED&limit=1)
  // and must keep hitting an unpaid row, not this card-paid one. Anchored to
  // the existing row rather than to "now" so a reseeded database keeps the
  // same order.
  const confirmedRow = await prisma.booking.findUniqueOrThrow({ where: { ref: CONFIRMED_BOOKING_REF }, select: { createdAt: true } });
  const paidCreatedAt = new Date(confirmedRow.createdAt.getTime() - 24 * 60 * 60 * 1000);
  const paidStart = new Date(Date.now() + 20 * 24 * 60 * 60 * 1000);
  paidStart.setUTCHours(10, 0, 0, 0);
  const paidEnd = new Date(paidStart.getTime() + 2 * 60 * 60 * 1000);
  const paidBooking = await prisma.booking.upsert({
    where: { ref: PAID_CONFIRMED_BOOKING_REF },
    create: {
      ref: PAID_CONFIRMED_BOOKING_REF,
      activityId: activity.id,
      vendorId: vendorUser.vendorProfile.id,
      customerId: customerUser.id,
      startDatetime: paidStart,
      endDatetime: paidEnd,
      guests: 2,
      bookingPhone: '+97455123456',
      totalPrice: 300,
      serviceFee: 5,
      status: 'CONFIRMED',
      createdAt: paidCreatedAt,
    },
    update: {
      status: 'CONFIRMED',
      startDatetime: paidStart,
      endDatetime: paidEnd,
      totalPrice: 300,
      createdAt: paidCreatedAt,
    },
  });
  const paidPayment = await prisma.payment.upsert({
    where: { gatewayTxnId: `E2E-PAID-TXN-${PAID_CONFIRMED_BOOKING_REF}` },
    create: {
      bookingId: paidBooking.id,
      amount: 305,
      currency: 'QAR',
      gatewayTxnId: `E2E-PAID-TXN-${PAID_CONFIRMED_BOOKING_REF}`,
      status: 'SUCCESS',
      payoutStatus: 'UNPAID',
      method: 'CARD',
      paidAt: new Date(),
    },
    update: {
      status: 'SUCCESS',
      payoutStatus: 'UNPAID',
      bookingId: paidBooking.id,
    },
  });
  await prisma.booking.update({
    where: { id: paidBooking.id },
    data: { paymentId: paidPayment.id },
  });

  // ─── Gateway rescue: unverified PAY2M success callbacks ────────────────
  // What a lost debit-card payment looks like: PENDING booking, PAY2M payment
  // with a basket, a success-looking callback (code 000) that failed the hash
  // check. The admin spec marks GWAY as paid; the customer spec reads GWBN.
  for (const [ref, basket] of [
    [GATEWAY_MARK_PAID_REF, 'JDWL-e2e-gateway-mark'],
    [GATEWAY_BANNER_REF, 'JDWL-e2e-gateway-banner'],
  ] as const) {
    const gwStart = new Date(Date.now() + 25 * 24 * 60 * 60 * 1000);
    gwStart.setUTCHours(10, 0, 0, 0);
    const gwEnd = new Date(gwStart.getTime() + 2 * 60 * 60 * 1000);
    // Created one minute BEFORE the seeded pending booking so these two never
    // come first in the customer's PENDING list (ordered by createdAt desc):
    // customer-activity-book-mock-pay takes the first PENDING booking and
    // expects a Pay button, which the bank-confirming banner hides here.
    // Relative to that row (not to "now") so a re-seed keeps the order; only a
    // minute, not days, because the cleanup cron hard-deletes PENDING bookings
    // older than four hours and a row backdated by days would vanish first.
    const pendingRow = await prisma.booking.findUniqueOrThrow({ where: { ref: PENDING_BOOKING_REF }, select: { createdAt: true } });
    const gwCreatedAt = new Date(pendingRow.createdAt.getTime() - 60 * 1000);
    const gwBooking = await prisma.booking.upsert({
      where: { ref },
      create: {
        ref,
        createdAt: gwCreatedAt,
        activityId: activity.id,
        vendorId: vendorUser.vendorProfile.id,
        customerId: customerUser.id,
        startDatetime: gwStart,
        endDatetime: gwEnd,
        guests: 2,
        bookingPhone: '+97455123456',
        totalPrice: 200,
        serviceFee: 5,
        status: 'PENDING',
        emailOtpVerifiedAt: new Date(),
        reservedUntil: new Date(Date.now() + 30 * 60 * 1000),
      },
      update: {
        status: 'PENDING',
        cancelledAt: null,
        cancelledBy: null,
        createdAt: gwCreatedAt,
        startDatetime: gwStart,
        endDatetime: gwEnd,
        emailOtpVerifiedAt: new Date(),
        reservedUntil: new Date(Date.now() + 30 * 60 * 1000),
      },
    });
    const gwPayment = await prisma.payment.upsert({
      where: { gatewayBasketId: basket },
      create: {
        bookingId: gwBooking.id,
        amount: 205,
        currency: 'QAR',
        gatewayBasketId: basket,
        status: 'PENDING',
        method: 'PAY2M',
        paymentFirstInitiatedAt: new Date(),
        paymentInitiatedAt: new Date(),
        unverifiedCallbackAt: new Date(),
        unverifiedCallbackErrCode: '000',
        gatewayAlertedAt: new Date(),
      },
      update: {
        bookingId: gwBooking.id,
        status: 'PENDING',
        gatewayTxnId: null,
        paidAt: null,
        manualConfirmedAt: null,
        manualConfirmedBy: null,
        unverifiedCallbackAt: new Date(),
        unverifiedCallbackErrCode: '000',
      },
    });
    await prisma.booking.update({ where: { id: gwBooking.id }, data: { paymentId: gwPayment.id } });
  }

  // Confirmed + card-paid hourly booking the admin reschedule spec moves to
  // another date. Reseeding puts it back on +15 days 10:00–12:00. createdAt is
  // pinned two days before JDWL-E2ECNF so it is never the customer's newest
  // confirmed booking (see the note on JDWL-E2EPAID above).
  const rschCreatedAt = new Date(confirmedRow.createdAt.getTime() - 2 * 24 * 60 * 60 * 1000);
  const rschStart = new Date(Date.now() + 15 * 24 * 60 * 60 * 1000);
  rschStart.setUTCHours(10, 0, 0, 0);
  const rschEnd = new Date(rschStart.getTime() + 2 * 60 * 60 * 1000);
  const rschBooking = await prisma.booking.upsert({
    where: { ref: RESCHEDULE_BOOKING_REF },
    create: {
      ref: RESCHEDULE_BOOKING_REF,
      activityId: activity.id,
      vendorId: vendorUser.vendorProfile.id,
      customerId: customerUser.id,
      startDatetime: rschStart,
      endDatetime: rschEnd,
      guests: 2,
      bookingPhone: '+97455123456',
      totalPrice: 200,
      serviceFee: 5,
      status: 'CONFIRMED',
      createdAt: rschCreatedAt,
    },
    update: {
      status: 'CONFIRMED',
      startDatetime: rschStart,
      endDatetime: rschEnd,
      unitNumber: null,
      rescheduledAt: null,
      totalPrice: 200,
      createdAt: rschCreatedAt,
    },
  });
  // Reseed: forget earlier runs' changes so the spec starts from a never-moved booking.
  await prisma.bookingReschedule.deleteMany({ where: { bookingId: rschBooking.id } });
  const rschPayment = await prisma.payment.upsert({
    where: { gatewayTxnId: `E2E-PAID-TXN-${RESCHEDULE_BOOKING_REF}` },
    create: {
      bookingId: rschBooking.id,
      amount: 205,
      currency: 'QAR',
      gatewayTxnId: `E2E-PAID-TXN-${RESCHEDULE_BOOKING_REF}`,
      status: 'SUCCESS',
      payoutStatus: 'UNPAID',
      method: 'CARD',
      paidAt: new Date(),
    },
    update: { status: 'SUCCESS', payoutStatus: 'UNPAID', bookingId: rschBooking.id },
  });
  await prisma.booking.update({ where: { id: rschBooking.id }, data: { paymentId: rschPayment.id } });

  // Set a non-zero loyalty balance directly so customer-loyalty specs see it
  // immediately (don't depend on the COMPLETED-cron to sweep ledger entries).
  await prisma.user.update({
    where: { id: customerUser.id },
    data: { loyaltyPoints: 50 },
  });

  // ─── Phase F enrichment: 4 more activities (HOURLY + DAILY mix) ───────
  // Gives admin-activities-list / vendor-activity-list / catalog-browse
  // specs multiple rows to assert against.
  const extraActivities = [
    {
      slug: HOURLY_ACTIVE_SLUG,
      titleEn: 'E2E City Walking Tour',
      titleAr: 'جولة مشي في المدينة',
      bookingType: 'HOURLY' as const,
      pricingModel: 'PER_PERSON' as const,
      pricePerPerson: 75,
      durationValue: 3,
      capacity: 15,
      status: 'ACTIVE' as const,
    },
    {
      slug: DAILY_ACTIVE_SLUG,
      titleEn: 'E2E Beach Resort Stay',
      titleAr: 'إقامة في منتجع شاطئي',
      bookingType: 'DAILY' as const,
      pricingModel: 'PER_UNIT' as const,
      pricePerPerson: 350,
      durationValue: 1,
      capacity: 4,
      status: 'ACTIVE' as const,
    },
    {
      slug: DAILY_PENDING_SLUG,
      titleEn: 'E2E Yacht Charter',
      titleAr: 'تأجير يخت',
      bookingType: 'DAILY' as const,
      pricingModel: 'PER_UNIT' as const,
      pricePerPerson: 1200,
      durationValue: 1,
      capacity: 8,
      status: 'PENDING' as const,
    },
    {
      slug: HOURLY_INACTIVE_SLUG,
      titleEn: 'E2E Karting Session',
      titleAr: 'جلسة كارتنج',
      bookingType: 'HOURLY' as const,
      pricingModel: 'PER_PERSON' as const,
      pricePerPerson: 120,
      durationValue: 1,
      capacity: 6,
      status: 'INACTIVE' as const,
    },
  ];
  for (const a of extraActivities) {
    await prisma.activity.upsert({
      where: { slug: a.slug },
      create: {
        slug: a.slug,
        vendorId: vendorUser.vendorProfile.id,
        countryId: country.id,
        categoryId: category.id,
        cityId: city.id,
        titleEn: a.titleEn,
        titleAr: a.titleAr,
        descriptionEn: `${a.titleEn} — fixed Playwright fixture. Long enough to clear the wizard validation rule that requires at least 50 characters in the description field.`,
        descriptionAr: `${a.titleAr} — تركيبة ثابتة للاختبار. طويل بما يكفي لاجتياز قاعدة التحقق التي تتطلب 50 حرفًا على الأقل في حقل الوصف.`,
        pricePerPerson: a.pricePerPerson,
        durationValue: a.durationValue,
        capacity: a.capacity,
        locationLat: 25.286,
        locationLng: 51.534,
        locationAddress: 'Doha, Qatar',
        bookingType: a.bookingType,
        pricingModel: a.pricingModel,
        checkInTime: '08:00',
        checkOutTime: '22:00',
        status: a.status,
        activeDays: ['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT', 'SUN'],
      },
      update: { status: a.status },
    });
  }

  // ─── Featured order fixtures (admin-featured-order.spec.ts) ───────────
  // Three ACTIVE listings starred for the homepage, numbered 1..3 so the
  // Featured order page has rows to move. Reset on every seed run: the spec
  // moves a row and saves, then puts it back, but a failed run would leave the
  // order swapped and the next seed must start clean. Every other seeded
  // listing stays unfeatured, so the homepage row is exactly these three.
  const featuredSlugs = [ACTIVITY_SLUG, HOURLY_ACTIVE_SLUG, DAILY_ACTIVE_SLUG];
  for (let i = 0; i < featuredSlugs.length; i++) {
    await prisma.activity.update({
      where: { slug: featuredSlugs[i] },
      data: { isFeatured: true, featuredOrder: i + 1 },
    });
  }
  await prisma.activity.updateMany({
    where: { slug: { notIn: featuredSlugs }, vendorId: vendorUser.vendorProfile.id },
    data: { isFeatured: false, featuredOrder: null },
  });

  // Review schema enforces @@unique([activityId, customerId]) — one review
  // per (customer, activity) pair. Upsert is idempotent across re-seeds;
  // update:{} preserves any rating/text the test suite mutated.
  await prisma.review.upsert({
    where: { activityId_customerId: { activityId: activity.id, customerId: customerUser.id } },
    create: {
      activityId: activity.id,
      customerId: customerUser.id,
      rating: 5,
      text: 'Outstanding experience — guide was knowledgeable and the route well-paced.',
      commentStatus: 'APPROVED',
    },
    // The comment is approved, so the listing page shows it under the name.
    update: { commentStatus: 'APPROVED' },
  });

  // A second customer's 4-star review with a comment that waits for the admin
  // and holds a phone number (flagged). Reset to PENDING on every seed.
  const reviewerUser = await prisma.user.upsert({
    where: { email: REVIEWER_EMAIL },
    create: {
      email: REVIEWER_EMAIL,
      fullName: 'Sara Mohammed',
      password: pendingHash,
      role: 'CUSTOMER',
      emailVerified: true,
    },
    update: { fullName: 'Sara Mohammed', role: 'CUSTOMER', emailVerified: true },
  });
  const pendingComment = {
    rating: 4,
    text: PENDING_COMMENT,
    commentStatus: 'PENDING',
    commentModeratedAt: null,
    commentModeratedById: null,
  };
  await prisma.review.upsert({
    where: { activityId_customerId: { activityId: activity.id, customerId: reviewerUser.id } },
    create: { activityId: activity.id, customerId: reviewerUser.id, ...pendingComment },
    update: pendingComment,
  });

  // ─── Phase F enrichment: 2nd coupon, claimed by the customer ──────────
  const claimedCoupon = await prisma.coupon.upsert({
    where: { code: COUPON_CLAIMED_CODE },
    create: {
      code: COUPON_CLAIMED_CODE,
      vendorId: vendorUser.vendorProfile.id,
      discountType: 'PERCENTAGE',
      discountValue: 10,
      validFrom,
      validTo,
      usageLimit: 100,
      usedCount: 1,
      status: 'APPROVED',
    },
    update: {
      validFrom,
      validTo,
      status: 'APPROVED',
      discountType: 'PERCENTAGE',
      discountValue: 10,
      usedCount: 1,
    },
  });
  await prisma.claimedCoupon.upsert({
    where: { userId_couponId: { userId: customerUser.id, couponId: claimedCoupon.id } },
    create: { userId: customerUser.id, couponId: claimedCoupon.id, used: true },
    update: { used: true },
  });

  // ─── Phase F enrichment: 1 PENDING PayoutRequest ──────────────────────
  // Admin payout-requests page + vendor-payout-request spec have a row
  // to render. Linked to the COMPLETED booking's payment so the request
  // is consistent with the vendor's earnings balance.
  const existingPayoutRequest = await prisma.payoutRequest.findFirst({
    where: { vendorId: vendorUser.vendorProfile.id, status: 'PENDING' },
  });
  if (!existingPayoutRequest) {
    await prisma.payoutRequest.create({
      data: {
        vendorId: vendorUser.vendorProfile.id,
        amount: 450, // < completedBooking.totalPrice (500) - commission
        currency: 'QAR',
        status: 'PENDING',
        paymentIds: [],
      },
    });
  }

  // ─── Phase F enrichment: 3 audit-log rows (mix of categories) ─────────
  // Admin audit-logs page has rows to render; B8 retention spec can
  // assert that FINANCIAL rows older than 180 days are still queryable.
  // actorId points at the seeded admin user — best-effort lookup; if the
  // admin seed hasn't run yet (separate workflow) we fall back to a
  // sentinel UUID so the row still inserts.
  const adminUser = await prisma.user.findFirst({ where: { role: 'ADMIN' } });
  const auditActorId = adminUser?.id ?? '00000000-0000-0000-0000-000000000000';
  const auditActorName = adminUser?.fullName ?? 'Platform Admin';

  const auditSeeds = [
    {
      action: 'PAYOUT_MARK_PAID',
      entity: 'PAYMENT',
      entityId: 'historical-payment-1',
      actionCategory: 'FINANCIAL' as const,
      details: 'Bank transfer ref SWIFT-LEGACY-001, amount 1500 QAR',
      // 4 years ago — older than the 180-day OPERATIONAL retention.
      createdAt: new Date(Date.now() - 4 * 365 * 86400_000),
    },
    {
      action: 'VENDOR_APPROVE',
      entity: 'VENDOR',
      entityId: vendorUser.vendorProfile.id,
      actionCategory: 'OPERATIONAL' as const,
      details: 'Initial approval after KYC review',
      createdAt: new Date(Date.now() - 30 * 86400_000),
    },
    {
      action: 'PLATFORM_SETTING_UPDATE',
      entity: 'PLATFORM_SETTING',
      entityId: 'commission_rate',
      actionCategory: 'OPERATIONAL' as const,
      details: 'commission_rate 10 → 12',
      createdAt: new Date(Date.now() - 7 * 86400_000),
    },
  ];
  for (const a of auditSeeds) {
    // Idempotency: skip if a row with the same (action, entityId) already
    // exists. This keeps re-runs from accumulating duplicates.
    const existing = await prisma.auditLog.findFirst({
      where: { action: a.action, entityId: a.entityId },
    });
    if (!existing) {
      await prisma.auditLog.create({
        data: {
          actorId: auditActorId,
          actorName: auditActorName,
          action: a.action,
          entity: a.entity,
          entityId: a.entityId,
          actionCategory: a.actionCategory,
          details: a.details,
          createdAt: a.createdAt,
        },
      });
    }
  }

  // ─── Booking-calendar fixture ────────────────────────────────────────
  // See the constants block for why this activity is separate and single-unit.
  const calDayStr = (offset: number) => {
    const d = new Date();
    d.setUTCDate(d.getUTCDate() + offset);
    return d.toISOString().slice(0, 10);
  };
  const calBookedDate = calDayStr(CAL_BOOKED_OFFSET);
  const calBlockedDate = calDayStr(CAL_BLOCKED_OFFSET);

  const calActivity = await prisma.activity.upsert({
    where: { slug: CAL_SLUG },
    create: {
      slug: CAL_SLUG,
      vendorId: vendorUser.vendorProfile.id,
      countryId: country.id,
      categoryId: category.id,
      cityId: city.id,
      titleEn: 'E2E Calendar Chalet',
      titleAr: 'شاليه اختبار التقويم',
      descriptionEn: 'Single-unit DAILY fixture for booking-calendar specs. Long enough to clear the wizard validation rule that requires at least 50 characters in the description field.',
      descriptionAr: 'وحدة واحدة يومية لاختبارات تقويم الحجز. طويل بما يكفي لاجتياز قاعدة التحقق التي تتطلب 50 حرفًا على الأقل في حقل الوصف.',
      pricePerPerson: 500,
      capacity: 4,
      hasUnits: true,
      unitCount: 1,
      unitCapacity: 4,
      locationLat: 25.286,
      locationLng: 51.534,
      locationAddress: 'Doha, Qatar',
      bookingType: 'DAILY',
      pricingModel: 'PER_UNIT',
      extraServices: E2E_EXTRAS,
      // Real hotel semantics — the whole point of the calendar rules under test.
      checkInTime: '14:00',
      checkOutTime: '11:00',
      status: 'ACTIVE',
      activeDays: ['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT', 'SUN'],
    },
    update: { status: 'ACTIVE', hasUnits: true, unitCount: 1, unitCapacity: 4, extraServices: E2E_EXTRAS },
  });

  // A guest occupies the night of calBookedDate: 14:00 that day -> 11:00 the
  // next. A stay LEAVING on calBookedDate at 11:00 misses them entirely, which
  // is exactly what the specs assert the calendar now offers.
  await prisma.booking.upsert({
    where: { ref: CAL_BOOKING_REF },
    create: {
      ref: CAL_BOOKING_REF,
      activityId: calActivity.id,
      vendorId: vendorUser.vendorProfile.id,
      customerId: customerUser.id,
      startDatetime: new Date(`${calBookedDate}T14:00:00.000Z`),
      endDatetime: new Date(`${calDayStr(CAL_BOOKED_OFFSET + 1)}T11:00:00.000Z`),
      unitNumber: 1,
      guests: 2,
      bookingPhone: '+97455123456',
      totalPrice: 500,
      serviceFee: 0,
      status: 'CONFIRMED',
      emailOtpVerifiedAt: new Date(),
    },
    update: {
      status: 'CONFIRMED',
      startDatetime: new Date(`${calBookedDate}T14:00:00.000Z`),
      endDatetime: new Date(`${calDayStr(CAL_BOOKED_OFFSET + 1)}T11:00:00.000Z`),
      unitNumber: 1,
    },
  });

  // A whole-day vendor closure: midnight to midnight. Contrast with the guest
  // booking above — same "full" look in the calendar, opposite meaning.
  const calBlockStart = new Date(`${calBlockedDate}T00:00:00.000Z`);
  const calBlockEnd = new Date(calBlockStart.getTime() + 24 * 60 * 60 * 1000);

  // Retire blocks from EARLIER seed runs before adding this one.
  //
  // Both fixture dates are offsets from "today", so a rerun moves them. The
  // booking is an upsert on a fixed ref and therefore moves cleanly, but blocks
  // have no such key and would accumulate. Four days later the new booked night
  // (today+20) lands exactly on the previous run's closure (oldToday+24), the
  // night stops being "booked but not closed", and the tripwire spec fails —
  // pointing at the calendar rather than at the seed.
  //
  // Soft-delete rather than delete: `deletedAt` is what every availability path
  // already filters on, so this matches how a vendor removing a block behaves.
  await prisma.activityBlock.updateMany({
    where: { activityId: calActivity.id, deletedAt: null, NOT: { blockStart: calBlockStart } },
    data: { deletedAt: new Date() },
  });

  const existingCalBlock = await prisma.activityBlock.findFirst({
    where: { activityId: calActivity.id, blockStart: calBlockStart, deletedAt: null },
  });
  if (!existingCalBlock) {
    await prisma.activityBlock.create({
      data: {
        activityId: calActivity.id,
        vendorId: vendorUser.vendorProfile.id,
        blockStart: calBlockStart,
        blockEnd: calBlockEnd,
      },
    });
  }

  // ─── Review asks: completed bookings with an open ask ─────────────────
  // The customer already reviewed e2e-activity (above), so these sit on the
  // calendar chalet and the second hourly listing. Any review the customer
  // left there in an earlier run is removed so the fixtures reset.
  const hourlyTwo = await prisma.activity.findUniqueOrThrow({ where: { slug: HOURLY_ACTIVE_SLUG }, select: { id: true } });
  for (const [ref, actId, hoursAgoEnd] of [
    [REVIEW_ASK_POPUP_REF, calActivity.id, 30],
    [REVIEW_ASK_PAGE_REF, hourlyTwo.id, 28],
  ] as const) {
    await prisma.review.deleteMany({ where: { activityId: actId, customerId: customerUser.id } });
    const rvEnd = new Date(Date.now() - hoursAgoEnd * 60 * 60 * 1000);
    const rvStart = new Date(rvEnd.getTime() - 2 * 60 * 60 * 1000);
    const rvBooking = await prisma.booking.upsert({
      where: { ref },
      create: {
        ref,
        activityId: actId,
        vendorId: vendorUser.vendorProfile.id,
        customerId: customerUser.id,
        startDatetime: rvStart,
        endDatetime: rvEnd,
        guests: 2,
        bookingPhone: '+97455123456',
        totalPrice: 150,
        serviceFee: 0,
        status: 'COMPLETED',
        pointsAwarded: true,
      },
      update: { status: 'COMPLETED', startDatetime: rvStart, endDatetime: rvEnd },
    });
    // Asked once "yesterday"; no snooze, no opt-out, so the pop-up shows it.
    const askedAt = new Date(Date.now() - 20 * 60 * 60 * 1000);
    await prisma.reviewRequest.upsert({
      where: { bookingId: rvBooking.id },
      create: { bookingId: rvBooking.id, customerId: customerUser.id, activityId: actId, firstAskedAt: askedAt },
      update: { firstAskedAt: askedAt, secondAskedAt: null, snoozedAt: null, optedOutAt: null, reviewedAt: null },
    });
  }

  // ─── Review link without sign-in ──────────────────────────────────────
  // A completed booking on the daily listing, not reviewed, and the in-app
  // notification the reminder job would have sent: its link carries the
  // booking's signed token (same signer as the API). Without the signing
  // secret no token exists and the spec skips.
  const dailyActive = await prisma.activity.findUniqueOrThrow({ where: { slug: DAILY_ACTIVE_SLUG }, select: { id: true, titleEn: true } });
  await prisma.review.deleteMany({ where: { activityId: dailyActive.id, customerId: customerUser.id } });
  const linkEnd = new Date(Date.now() - 26 * 60 * 60 * 1000);
  const linkStart = new Date(linkEnd.getTime() - 2 * 60 * 60 * 1000);
  const linkBooking = await prisma.booking.upsert({
    where: { ref: REVIEW_LINK_REF },
    create: {
      ref: REVIEW_LINK_REF,
      activityId: dailyActive.id,
      vendorId: vendorUser.vendorProfile.id,
      customerId: customerUser.id,
      startDatetime: linkStart,
      endDatetime: linkEnd,
      guests: 2,
      bookingPhone: '+97455123456',
      totalPrice: 150,
      serviceFee: 0,
      status: 'COMPLETED',
      pointsAwarded: true,
    },
    update: { status: 'COMPLETED', startDatetime: linkStart, endDatetime: linkEnd },
  });
  await prisma.reviewRequest.deleteMany({ where: { bookingId: linkBooking.id } });
  await prisma.notification.deleteMany({
    where: { userId: customerUser.id, type: 'REVIEW_REQUEST', link: { startsWith: `/review/${REVIEW_LINK_REF}` } },
  });
  const linkSigner = new ReviewLinkTokenService({ get: (key: string) => process.env[key] } as unknown as ConfigService);
  const linkToken = linkSigner.issue(linkBooking.id, linkEnd);
  if (linkToken) {
    await prisma.notification.create({
      data: {
        userId: customerUser.id,
        type: 'REVIEW_REQUEST',
        title: 'How was your experience?',
        message: `Rate ${dailyActive.titleEn} (booking ${REVIEW_LINK_REF}) — it takes a few seconds.`,
        link: `/review/${REVIEW_LINK_REF}?t=${linkToken}`,
      },
    });
  }

  // ── Trending cards (admin paging + the "ended" rule; admin-trending-paging
  // and home-trending-ended specs). 22 upcoming + 1 undated + 1 ended = 24
  // rows, so /admin/trending has a second page. Fixed ids keep the seed
  // idempotent; dates are relative to the run so the ended card is always
  // "yesterday" in Qatar time and the upcoming ones always lie ahead.
  const DAY_MS = 24 * 60 * 60 * 1000;
  const qatarToday = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Qatar', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  const qatarMidnight = new Date(`${qatarToday}T00:00:00+03:00`);
  const trendingId = (n: number) => `e2e7e000-0000-4000-8000-${String(n).padStart(12, '0')}`;
  const trendingRows = [
    ...Array.from({ length: 22 }, (_, i) => ({
      id: trendingId(i + 1),
      titleEn: `E2E Trending ${String(i + 1).padStart(2, '0')}`,
      titleAr: `فعالية تجريبية ${String(i + 1).padStart(2, '0')}`,
      description: `Seeded upcoming trending card ${i + 1}`,
      // 18:00 Qatar, i+1 days ahead: ascending event dates → card 21 opens page 2.
      eventDate: new Date(qatarMidnight.getTime() + (i + 1) * DAY_MS + 18 * 60 * 60 * 1000),
      eventEndDate: null as Date | null,
    })),
    {
      id: trendingId(23), titleEn: 'E2E Undated Trending', titleAr: 'فعالية تجريبية بلا تاريخ',
      description: 'Seeded card with no date: never ends', eventDate: null as Date | null, eventEndDate: null as Date | null,
    },
    {
      id: trendingId(24), titleEn: 'E2E Ended Trending', titleAr: 'فعالية تجريبية منتهية',
      description: 'Seeded card whose last day was yesterday (Qatar time)',
      eventDate: new Date(qatarMidnight.getTime() - 3 * DAY_MS), eventEndDate: new Date(qatarMidnight.getTime() - 1000) as Date | null,
    },
  ];
  for (const row of trendingRows) {
    await prisma.trendingEvent.upsert({
      where: { id: row.id },
      create: { ...row, countryId: null, isActive: true },
      update: { ...row, countryId: null, isActive: true },
    });
  }

  // ─── Phone-layout fixture ─────────────────────────────────────────────
  // See the constants block. Reset on every seed so the spec always measures
  // the same awkward text.
  const phoneDescEn =
    `A fixed listing for the phone layout checks. The vendor pasted a link, ${PHONE_MAPS_URL}, and a word with no spaces, ` +
    `${PHONE_LONG_WORD}, into the description. Neither may make the page wider than the phone.`;
  const phoneDescAr =
    `إعلان ثابت لفحص تنسيق الهاتف. لصق المورّد رابطاً ${PHONE_MAPS_URL} وكلمة بلا مسافات ` +
    `${'مسبح' + 'ـ'.repeat(120) + 'خاص'} في الوصف، ويجب ألا يجعل أيٌّ منهما الصفحة أعرض من الهاتف.`;
  const phoneFields = {
    vendorId: vendorUser.vendorProfile.id,
    countryId: country.id,
    categoryId: category.id,
    cityId: city.id,
    titleEn: PHONE_TITLE_EN,
    titleAr: PHONE_TITLE_AR,
    descriptionEn: phoneDescEn,
    descriptionAr: phoneDescAr,
    pricePerPerson: 2500,
    durationValue: null,
    capacity: 50,
    // No coordinates: the pasted link is the only location the vendor gave.
    locationLat: 0,
    locationLng: 0,
    locationAddress: PHONE_MAPS_URL,
    bookingType: 'DAILY' as const,
    pricingModel: 'PER_UNIT' as const,
    checkInTime: '15:00',
    checkOutTime: '12:00',
    hasUnits: true,
    unitCount: 1,
    unitCapacity: 50,
    cancellationPolicy: 'NON_REFUNDABLE',
    status: 'ACTIVE' as const,
    isFeatured: false,
    featuredOrder: null,
    extraServices: PHONE_EXTRAS,
    // Saved out of order on purpose: the page must show them Sunday to Saturday.
    activeDays: ['FRI', 'SUN', 'TUE', 'MON', 'WED', 'SAT', 'THU'],
    // Created long ago, like its booking below, so it is never one of the
    // vendor's five newest listings. This fixture is for the customer pages;
    // the vendor dashboard lists the five newest, and its rows do not wrap a
    // 60-character word (responsive-layout-guard.spec.ts measures that page).
    createdAt: new Date('2026-01-01T09:00:00.000Z'),
  };
  const phoneActivity = await prisma.activity.upsert({
    where: { slug: PHONE_SLUG },
    create: { slug: PHONE_SLUG, ...phoneFields },
    update: phoneFields,
  });
  // The customer's own approved review, with a long comment. It also means My
  // Bookings shows this stay as already rated, so the rate-your-trip specs
  // keep finding their own bookings first.
  const phoneReview = {
    rating: 5,
    text: `Lovely stay, thank you. Photos here: ${PHONE_MAPS_URL} and ${PHONE_LONG_WORD}`,
    commentStatus: 'APPROVED',
  };
  await prisma.review.upsert({
    where: { activityId_customerId: { activityId: phoneActivity.id, customerId: customerUser.id } },
    create: { activityId: phoneActivity.id, customerId: customerUser.id, ...phoneReview },
    update: phoneReview,
  });
  // Completed long ago and created long ago, so it is never the customer's
  // newest booking in any status (other specs pick "the newest one").
  const phoneStart = new Date('2026-01-10T12:00:00.000Z');
  const phoneBooking = {
    activityId: phoneActivity.id,
    vendorId: vendorUser.vendorProfile.id,
    customerId: customerUser.id,
    startDatetime: phoneStart,
    endDatetime: new Date(phoneStart.getTime() + 21 * 60 * 60 * 1000),
    guests: 4,
    bookingPhone: '+97455123456',
    totalPrice: 2850,
    serviceFee: 0,
    status: 'COMPLETED' as const,
    pointsAwarded: true,
    selectedExtras: [{ name: PHONE_EXTRAS[3].name, nameAr: PHONE_EXTRAS[3].nameAr, price: 350, qty: 1, perPerson: false }],
    createdAt: new Date('2026-01-02T09:00:00.000Z'),
  };
  await prisma.booking.upsert({
    where: { ref: PHONE_BOOKING_REF },
    create: { ref: PHONE_BOOKING_REF, ...phoneBooking },
    update: phoneBooking,
  });

  console.log('E2E data seeded:');
  console.log('  activities (5):    1 ACTIVE-HOURLY (e2e-activity) + 1 ACTIVE-HOURLY +');
  console.log('                     1 ACTIVE-DAILY + 1 PENDING-DAILY + 1 INACTIVE-HOURLY');
  console.log('  pending-vendor:    e2e-pending-vendor (PENDING)');
  console.log('  coupons (2):       ' + COUPON_CODE + ' + ' + COUPON_CLAIMED_CODE + ' (claimed)');
  console.log('  bookings (4):      pending / confirmed / refund-pending / completed');
  console.log('  reviews (2):       on e2e-activity (5★ approved comment + 4★ pending comment)');
  console.log('  review asks (2):   JDWL-E2ERVWA (pop-up) + JDWL-E2ERVWB (/review page)');
  console.log('  review link:       JDWL-E2ERVWC (' + (linkToken ? 'signed link in a notification' : 'no signing secret, no link') + ')');
  console.log('  trending (24):     E2E Trending 01-22 (upcoming) + undated + E2E Ended Trending');
  console.log('  payout-request:    1 PENDING for 450 QAR');
  console.log('  audit-logs (3):    1 FINANCIAL (4y old) + 2 OPERATIONAL');
  console.log('  loyalty points:    50 (customer)');
  console.log('  calendar fixture:  ' + CAL_SLUG + ' (1 unit, DAILY 14:00->11:00)');
  console.log('                     booked night ' + calBookedDate + ', vendor-closed ' + calBlockedDate);
  console.log('  vendor bank:       set (payout-eligible)');
  console.log('  phone layout:      ' + PHONE_SLUG + ' (long link address, long titles) + booking ' + PHONE_BOOKING_REF);
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error(err);
    process.exit(1);
  });
