/**
 * When a review ask goes out: about three hours after the activity ends, only
 * between 09:00 and 22:00 Qatar time, otherwise at 09:00. The job runs every
 * 15 minutes in Asia/Qatar.
 *
 * Booking times are wall-clock times tagged as UTC (an activity that ends at
 * 20:30 in Qatar is stored as 20:30Z), so the helpers work in that frame.
 * No database: the helpers are pure and the service gets a mocked Prisma.
 */
import { Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { SCHEDULE_CRON_OPTIONS, SCHEDULER_TYPE } from '@nestjs/schedule/dist/schedule.constants';
import { SchedulerType } from '@nestjs/schedule/dist/enums/scheduler-type.enum';
import {
  ASK_FROM_MINUTE,
  ASK_UNTIL_MINUTE,
  FIRST_ASK_AFTER_HOURS,
  REVIEW_ASK_TIMEZONE,
  ReviewRequestService,
  SECOND_ASK_AFTER_DAYS,
  firstAskDueAt,
  isAskHour,
  taggedNow,
} from '../../src/catalog/review-request.service';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** A real instant, given as Qatar wall-clock time (UTC+3 all year). */
const qatar = (date: string, time: string) => new Date(`${date}T${time.length === 5 ? `${time}:00` : time}.000+03:00`);
/** The same wall-clock time the way a booking stores it: tagged as UTC. */
const tagged = (date: string, time: string) => new Date(`${date}T${time.length === 5 ? `${time}:00` : time}.000Z`);
/** The real instant of a tagged time. */
const realInstantOf = (taggedTime: Date) => new Date(taggedTime.getTime() - 3 * HOUR);
const hhmm = (minuteOfDay: number) =>
  `${String(Math.floor(minuteOfDay / 60)).padStart(2, '0')}:${String(minuteOfDay % 60).padStart(2, '0')}`;

/**
 * The job as the cron runs it: every quarter of an hour it asks about an
 * activity only inside the ask hours and once the activity ended at least
 * three hours ago. Returns the wall-clock (tagged) time of the first run that
 * asks about an activity that ended at `end`.
 */
function firstRunThatAsks(end: Date): Date {
  const firstTick = Math.ceil(realInstantOf(end).getTime() / (15 * MINUTE)) * 15 * MINUTE;
  for (let tick = firstTick; tick < firstTick + 3 * DAY; tick += 15 * MINUTE) {
    const now = new Date(tick);
    const endedLongEnoughAgo = taggedNow(now).getTime() - FIRST_ASK_AFTER_HOURS * HOUR >= end.getTime();
    if (isAskHour(now) && endedLongEnoughAgo) return taggedNow(now);
  }
  throw new Error('no run asked within three days');
}

describe('the settings', () => {
  test('first ask three hours after the end, between 09:00 and 22:00, Qatar time', () => {
    expect(FIRST_ASK_AFTER_HOURS).toBe(3);
    expect(ASK_FROM_MINUTE).toBe(9 * 60);
    expect(ASK_UNTIL_MINUTE).toBe(22 * 60);
    expect(REVIEW_ASK_TIMEZONE).toBe('Asia/Qatar');
  });
});

describe('taggedNow', () => {
  test('17:00 in Qatar (14:00Z) becomes 17:00 tagged as UTC', () => {
    expect(taggedNow(new Date('2026-12-09T14:00:00.000Z')).toISOString()).toBe('2026-12-09T17:00:00.000Z');
    expect(taggedNow(qatar('2026-12-09', '17:00'))).toEqual(tagged('2026-12-09', '17:00'));
  });

  test('late evening UTC is already the next day in Qatar', () => {
    expect(taggedNow(new Date('2026-12-09T22:30:00.000Z')).toISOString()).toBe('2026-12-10T01:30:00.000Z');
    expect(taggedNow(new Date('2026-12-31T21:30:00.000Z')).toISOString()).toBe('2027-01-01T00:30:00.000Z');
  });

  test('midnight is 00:00 of the new day, not 24:00 of the old one', () => {
    expect(taggedNow(new Date('2026-12-09T21:00:00.000Z')).toISOString()).toBe('2026-12-10T00:00:00.000Z');
  });

  test('seconds are kept', () => {
    expect(taggedNow(new Date('2026-12-09T14:00:42.000Z')).toISOString()).toBe('2026-12-09T17:00:42.000Z');
  });

  test('Qatar is the default zone; another zone can be given', () => {
    const now = new Date('2026-12-09T14:00:00.000Z');
    expect(taggedNow(now)).toEqual(taggedNow(now, 'Asia/Qatar'));
    expect(taggedNow(now, 'UTC').toISOString()).toBe('2026-12-09T14:00:00.000Z');
    expect(taggedNow(now, 'Asia/Dubai').toISOString()).toBe('2026-12-09T18:00:00.000Z');
  });

  test('every hour of a day and of a summer day maps to the same wall-clock hour (no daylight saving)', () => {
    for (const date of ['2026-12-09', '2026-07-01']) {
      for (let hour = 0; hour < 24; hour++) {
        const time = hhmm(hour * 60 + 30);
        expect(taggedNow(qatar(date, time)).toISOString()).toBe(tagged(date, time).toISOString());
      }
    }
  });
});

describe('isAskHour', () => {
  test.each([
    ['08:59', false],
    ['09:00', true],
    ['09:01', true],
    ['12:00', true],
    ['17:00', true],
    ['21:59', true],
    ['22:00', true],
    ['22:01', false],
    ['23:59', false],
    ['00:00', false],
    ['03:00', false],
  ])('%s Qatar time → %s', (time, expected) => {
    expect(isAskHour(qatar('2026-12-09', time))).toBe(expected);
  });

  test('every minute of the day: true from 09:00 to 22:00, both included, false otherwise', () => {
    const wrong: string[] = [];
    for (let minute = 0; minute < 24 * 60; minute++) {
      const expected = minute >= 9 * 60 && minute <= 22 * 60;
      if (isAskHour(qatar('2026-12-09', hhmm(minute))) !== expected) wrong.push(hhmm(minute));
    }
    expect(wrong).toEqual([]);
  });

  test('the 22:00 run itself still asks, even when it starts a few seconds late', () => {
    expect(isAskHour(qatar('2026-12-09', '22:00:05'))).toBe(true);
    expect(isAskHour(qatar('2026-12-09', '08:59:59'))).toBe(false);
  });

  test('it is the Qatar clock that counts, not UTC', () => {
    // 07:00Z is 10:00 in Qatar; 20:00Z is 23:00 in Qatar.
    expect(isAskHour(new Date('2026-12-09T07:00:00.000Z'))).toBe(true);
    expect(isAskHour(new Date('2026-12-09T20:00:00.000Z'))).toBe(false);
    expect(isAskHour(new Date('2026-12-09T20:00:00.000Z'), 'UTC')).toBe(true);
  });
});

describe('firstAskDueAt', () => {
  test('three hours after the end', () => {
    const end = tagged('2026-12-09', '11:20');
    expect(firstAskDueAt(end).getTime()).toBe(end.getTime() + 3 * HOUR);
  });

  test('an activity that ends at 2 PM is due at 5 PM', () => {
    expect(firstAskDueAt(tagged('2026-12-09', '14:00'))).toEqual(tagged('2026-12-09', '17:00'));
  });

  test('an activity that ends at 9 PM is due at midnight, outside the ask hours: 9 AM the next morning', () => {
    const end = tagged('2026-12-09', '21:00');
    const threeHoursLater = new Date(end.getTime() + FIRST_ASK_AFTER_HOURS * HOUR);
    expect(threeHoursLater).toEqual(tagged('2026-12-10', '00:00'));
    expect(isAskHour(realInstantOf(threeHoursLater))).toBe(false);

    const due = firstAskDueAt(end);
    expect(due).toEqual(tagged('2026-12-10', '09:00'));
    expect(isAskHour(realInstantOf(due))).toBe(true);
    // The run before it, at 08:45, is still outside the ask hours.
    expect(isAskHour(new Date(realInstantOf(due).getTime() - 15 * MINUTE))).toBe(false);
  });

  test.each([
    // [ends, due]
    ['2026-12-09 06:00', '2026-12-09 09:00'],
    ['2026-12-09 10:30', '2026-12-09 13:30'],
    ['2026-12-09 18:59', '2026-12-09 21:59'],
    ['2026-12-09 19:00', '2026-12-09 22:00'],
    ['2026-12-09 19:01', '2026-12-10 09:00'],
    ['2026-12-09 20:30', '2026-12-10 09:00'],
    ['2026-12-09 23:30', '2026-12-10 09:00'],
    ['2026-12-09 02:00', '2026-12-09 09:00'],
    ['2026-12-09 05:59', '2026-12-09 09:00'],
    ['2026-12-31 22:00', '2027-01-01 09:00'],
  ])('ends %s → due %s', (ends, due) => {
    const [endDate, endTime] = ends.split(' ');
    const [dueDate, dueTime] = due.split(' ');
    expect(firstAskDueAt(tagged(endDate, endTime)).toISOString()).toBe(tagged(dueDate, dueTime).toISOString());
  });

  test('the due time is always inside the ask hours and never before three hours after the end', () => {
    for (let minute = 0; minute < 24 * 60; minute++) {
      const end = tagged('2026-12-09', hhmm(minute));
      const due = firstAskDueAt(end);
      expect({ end: hhmm(minute), inHours: isAskHour(realInstantOf(due)) }).toEqual({ end: hhmm(minute), inHours: true });
      expect(due.getTime()).toBeGreaterThanOrEqual(end.getTime() + 3 * HOUR);
      // Never held back longer than one night.
      expect(due.getTime()).toBeLessThan(end.getTime() + 3 * HOUR + 11 * HOUR);
    }
  });
});

describe('the job, run every 15 minutes', () => {
  test('ends 2 PM: the 5 PM run asks', () => {
    expect(firstRunThatAsks(tagged('2026-12-09', '14:00'))).toEqual(tagged('2026-12-09', '17:00'));
  });

  test('ends 9 PM: the midnight run and every run of the night stay silent, the 9 AM run asks', () => {
    expect(firstRunThatAsks(tagged('2026-12-09', '21:00'))).toEqual(tagged('2026-12-10', '09:00'));
  });

  test('ends 7 PM: the 10 PM run, the last of the day, asks', () => {
    expect(firstRunThatAsks(tagged('2026-12-09', '19:00'))).toEqual(tagged('2026-12-09', '22:00'));
  });

  test('ends between two runs: the next run after three hours asks (three hours to three and a quarter)', () => {
    expect(firstRunThatAsks(tagged('2026-12-09', '14:07'))).toEqual(tagged('2026-12-09', '17:15'));
  });

  test('whenever the activity ends, the first run that asks is the first run at or after firstAskDueAt', () => {
    const wrong: string[] = [];
    for (let minute = 0; minute < 24 * 60; minute++) {
      const end = tagged('2026-12-09', hhmm(minute));
      const due = firstAskDueAt(end).getTime();
      const firstRunAtOrAfterDue = Math.ceil(due / (15 * MINUTE)) * 15 * MINUTE;
      if (firstRunThatAsks(end).getTime() !== firstRunAtOrAfterDue) wrong.push(hhmm(minute));
    }
    expect(wrong).toEqual([]);
  });
});

describe('ReviewRequestService.askDue', () => {
  test('is a cron job that runs every 15 minutes in Asia/Qatar', () => {
    const handler = ReviewRequestService.prototype.askDue;
    expect(Reflect.getMetadata(SCHEDULER_TYPE, handler)).toBe(SchedulerType.CRON);
    expect(Reflect.getMetadata(SCHEDULE_CRON_OPTIONS, handler)).toEqual({ cronTime: '*/15 * * * *', timeZone: 'Asia/Qatar' });
  });

  function makeService(lock: { withLeaderLock: jest.Mock }) {
    const service = new ReviewRequestService({} as never, lock as never, {} as never, {} as never);
    const run = jest.spyOn(service, 'run').mockResolvedValue({ firstAsks: 0, secondAsks: 0, floor: new Date(0) });
    return { service, run };
  }

  test('runs under the leader lock, so only one server sends each time', async () => {
    const lock = { withLeaderLock: jest.fn(async (_key: string, _ttlMs: number, fn: () => Promise<unknown>) => fn()) };
    const { service, run } = makeService(lock);
    await service.askDue();
    expect(lock.withLeaderLock).toHaveBeenCalledTimes(1);
    const [key, ttlMs] = lock.withLeaderLock.mock.calls[0];
    expect(key).toBe('cron:review-requests');
    // The lock is gone before the next run, 15 minutes later.
    expect(ttlMs).toBeGreaterThan(0);
    expect(ttlMs).toBeLessThan(15 * MINUTE);
    expect(run).toHaveBeenCalledTimes(1);
  });

  test('does nothing on a server that did not get the lock', async () => {
    const lock = { withLeaderLock: jest.fn().mockResolvedValue(null) };
    const { service, run } = makeService(lock);
    await service.askDue();
    expect(lock.withLeaderLock).toHaveBeenCalledTimes(1);
    expect(run).not.toHaveBeenCalled();
  });
});

describe('ReviewRequestService.run', () => {
  const FLOOR = tagged('2026-11-25', '00:00');
  // A completed booking that ended at 2 PM, as the candidate query returns it.
  const BOOKING = {
    id: '3f2b9c1e-6d4a-4b7c-9e8f-1a2b3c4d5e6f',
    ref: 'JDWL-ABC123',
    customerId: 'cust-1',
    activityId: 'act-1',
    endDatetime: tagged('2026-12-09', '14:00'),
    customer: { email: 'sara@example.com', fullName: 'Sara Mohammed', preferredLanguage: 'EN' },
    activity: { titleEn: 'Desert Safari', titleAr: 'سفاري الصحراء' },
  };

  let log: jest.SpyInstance;
  beforeEach(() => { log = jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined); });
  afterEach(() => { log.mockRestore(); });

  function makeService() {
    const db = {
      platformSettings: { findUnique: jest.fn().mockResolvedValue({ reviewAskFloor: FLOOR }) },
      booking: { findMany: jest.fn().mockResolvedValue([]) },
      review: { findMany: jest.fn().mockResolvedValue([]), findFirst: jest.fn().mockResolvedValue(null) },
      reviewRequest: {
        findMany: jest.fn().mockResolvedValue([]),
        create: jest.fn().mockResolvedValue({}),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      emailOutbox: { create: jest.fn().mockResolvedValue({}) },
    };
    const notifications = { send: jest.fn().mockResolvedValue(undefined) };
    const tokens = { issue: jest.fn().mockReturnValue('signed-token') };
    const service = new ReviewRequestService({ client: db } as never, {} as never, notifications as never, tokens as never);
    return { service, db, notifications, tokens };
  }

  test.each([['08:59'], ['22:01'], ['00:00'], ['03:30']])(
    'at %s Qatar time nothing is looked up and nothing is sent',
    async (time) => {
      const { service, db, notifications } = makeService();
      const result = await service.run(qatar('2026-12-09', time));
      expect(result).toEqual({ firstAsks: 0, secondAsks: 0, floor: FLOOR });
      expect(db.booking.findMany).not.toHaveBeenCalled();
      expect(db.reviewRequest.findMany).not.toHaveBeenCalled();
      expect(db.reviewRequest.create).not.toHaveBeenCalled();
      expect(db.emailOutbox.create).not.toHaveBeenCalled();
      expect(notifications.send).not.toHaveBeenCalled();
    },
  );

  test.each([['09:00'], ['17:00'], ['22:00']])(
    'at %s Qatar time it looks for completed bookings that may have ended at least three hours ago',
    async (time) => {
      const { service, db } = makeService();
      const now = qatar('2026-12-09', time);
      await service.run(now);
      expect(db.booking.findMany).toHaveBeenCalledTimes(1);
      const { where, select } = db.booking.findMany.mock.calls[0][0];
      expect(where.status).toBe('COMPLETED');
      // A wide bound: three hours ago on the clock furthest ahead (UTC+14).
      // Each row is then judged on its own listing's clock, so the zone is read too.
      expect(where.endDatetime.lte).toEqual(new Date(now.getTime() + 14 * HOUR - 3 * HOUR));
      expect(select.activity.select.country).toEqual({ select: { defaultTimezone: true } });
      // Not older than the launch floor (here later than "30 days ago").
      expect(where.endDatetime.gte).toEqual(FLOOR);
      // The reminders are looked at in the same run.
      expect(db.reviewRequest.findMany).toHaveBeenCalledTimes(1);
    },
  );

  test('the rules that were there before still narrow the search', async () => {
    const { service, db } = makeService();
    await service.run(qatar('2026-12-09', '17:00'));
    expect(db.booking.findMany.mock.calls[0][0].where).toMatchObject({
      status: 'COMPLETED',
      // Not asked yet, the customer still has an account, the listing is live, the money was not returned.
      reviewRequest: null,
      customer: { deletedAt: null, isDeactivated: false },
      activity: { status: 'ACTIVE', deletedAt: null },
      OR: [{ payment: null }, { payment: { status: { notIn: ['REFUNDED', 'REFUND_PENDING'] } } }],
    });
  });

  test('an activity that ended more than 30 days ago is not asked about, however old the launch floor', async () => {
    const { service, db } = makeService();
    db.platformSettings.findUnique.mockResolvedValue({ reviewAskFloor: tagged('2026-01-01', '00:00') });
    await service.run(qatar('2026-12-09', '17:00'));
    const where = db.booking.findMany.mock.calls[0][0].where;
    expect(where.endDatetime.gte).toEqual(new Date(tagged('2026-12-09', '17:00').getTime() - 30 * DAY));
  });

  test('a booking that ended at 2 PM is asked about by the 5 PM run: email and notification with the signed link', async () => {
    const { service, db, notifications, tokens } = makeService();
    db.booking.findMany.mockResolvedValue([BOOKING]);
    const now = qatar('2026-12-09', '17:00');

    const result = await service.run(now);

    expect(result).toMatchObject({ firstAsks: 1, secondAsks: 0 });
    expect(db.reviewRequest.create).toHaveBeenCalledWith({ data: { bookingId: BOOKING.id, customerId: 'cust-1', activityId: 'act-1' } });
    expect(db.reviewRequest.updateMany).toHaveBeenCalledWith({ where: { bookingId: BOOKING.id, firstAskedAt: null }, data: { firstAskedAt: now } });
    expect(tokens.issue).toHaveBeenCalledWith(BOOKING.id, BOOKING.endDatetime);
    const email = db.emailOutbox.create.mock.calls[0][0].data;
    expect(email).toMatchObject({ emailType: 'REVIEW_REQUEST', recipient: 'sara@example.com', bookingId: BOOKING.id });
    expect(email.payload).toMatchObject({ bookingRef: 'JDWL-ABC123', reminder: false, reviewToken: 'signed-token' });
    expect(notifications.send).toHaveBeenCalledTimes(1);
    expect(notifications.send.mock.calls[0][0]).toMatchObject({
      userId: 'cust-1',
      type: 'REVIEW_REQUEST',
      link: '/review/JDWL-ABC123?t=signed-token',
    });
  });

  describe('three hours after the end, on the listing\'s own clock', () => {
    /** BOOKING (ended 14:00 on its own wall clock) on a listing in a country with this time zone. */
    const inZone = (defaultTimezone: string | null) => ({
      ...BOOKING,
      activity: { ...BOOKING.activity, country: defaultTimezone === null ? null : { defaultTimezone } },
    });

    test('a booking the search returns that ended less than three hours ago is left for a later run', async () => {
      const { service, db, notifications } = makeService();
      db.booking.findMany.mockResolvedValue([BOOKING]);

      const result = await service.run(qatar('2026-12-09', '16:59'));

      expect(result).toMatchObject({ firstAsks: 0 });
      expect(db.reviewRequest.create).not.toHaveBeenCalled();
      expect(db.emailOutbox.create).not.toHaveBeenCalled();
      expect(notifications.send).not.toHaveBeenCalled();
    });

    test.each([
      // Qatar listing: 14:00 + 3 h = 17:00 Qatar.
      ['Asia/Qatar', '16:59', 0],
      ['Asia/Qatar', '17:00', 1],
      // Dubai is one hour ahead: 17:00 there is 16:00 in Qatar.
      ['Asia/Dubai', '15:59', 0],
      ['Asia/Dubai', '16:00', 1],
      // Cairo is one hour behind in December: 17:00 there is 18:00 in Qatar.
      ['Africa/Cairo', '17:59', 0],
      ['Africa/Cairo', '18:00', 1],
    ])('a listing on %s time, run at %s Qatar time: %i asked', async (zone, time, asked) => {
      const { service, db } = makeService();
      db.booking.findMany.mockResolvedValue([inZone(zone)]);
      expect((await service.run(qatar('2026-12-09', time))).firstAsks).toBe(asked);
    });

    test.each([[null], ['Not/AZone'], ['']])('a country with no readable time zone (%p) is judged on Qatar time', async (zone) => {
      const early = makeService();
      early.db.booking.findMany.mockResolvedValue([inZone(zone)]);
      expect((await early.service.run(qatar('2026-12-09', '16:59'))).firstAsks).toBe(0);

      const due = makeService();
      due.db.booking.findMany.mockResolvedValue([inZone(zone)]);
      expect((await due.service.run(qatar('2026-12-09', '17:00'))).firstAsks).toBe(1);
    });

    test('a booking that is not due yet does not use up its customer\'s one ask for the listing', async () => {
      const { service, db } = makeService();
      // Same customer and listing twice: the later booking (not due) comes back first here.
      const notDue = { ...BOOKING, id: 'not-due', ref: 'JDWL-LATER1', endDatetime: tagged('2026-12-09', '15:30') };
      db.booking.findMany.mockResolvedValue([notDue, BOOKING]);

      const result = await service.run(qatar('2026-12-09', '17:00'));

      expect(result).toMatchObject({ firstAsks: 1 });
      expect(db.reviewRequest.create).toHaveBeenCalledTimes(1);
      expect(db.reviewRequest.create.mock.calls[0][0].data.bookingId).toBe(BOOKING.id);
    });
  });

  test('a booking another server wrote to the ledger first is not asked about twice', async () => {
    const { service, db, notifications } = makeService();
    db.booking.findMany.mockResolvedValue([BOOKING]);
    // One ledger row per booking: the second insert breaks the unique rule.
    db.reviewRequest.create.mockRejectedValue(
      new Prisma.PrismaClientKnownRequestError('Unique constraint failed', { code: 'P2002', clientVersion: 'test' }),
    );

    const result = await service.run(qatar('2026-12-09', '17:00'));

    expect(result).toMatchObject({ firstAsks: 0 });
    expect(db.reviewRequest.updateMany).not.toHaveBeenCalled();
    expect(db.emailOutbox.create).not.toHaveBeenCalled();
    expect(notifications.send).not.toHaveBeenCalled();
  });

  test('a first ask another server claimed first is not sent twice', async () => {
    const { service, db, notifications } = makeService();
    db.booking.findMany.mockResolvedValue([BOOKING]);
    // The conditional update finds firstAskedAt already set.
    db.reviewRequest.updateMany.mockResolvedValue({ count: 0 });

    const result = await service.run(qatar('2026-12-09', '17:00'));

    expect(result).toMatchObject({ firstAsks: 0 });
    expect(db.emailOutbox.create).not.toHaveBeenCalled();
    expect(notifications.send).not.toHaveBeenCalled();
  });

  test('without a signing secret the link goes out without a token and opens with sign-in', async () => {
    const { service, db, notifications, tokens } = makeService();
    tokens.issue.mockReturnValue(null);
    db.booking.findMany.mockResolvedValue([BOOKING]);

    await service.run(qatar('2026-12-09', '17:00'));

    expect(db.emailOutbox.create.mock.calls[0][0].data.payload).not.toHaveProperty('reviewToken');
    expect(notifications.send.mock.calls[0][0].link).toBe('/review/JDWL-ABC123');
  });

  describe('the reminder', () => {
    /** An open ask as the reminder query returns it, for a booking that ended at `endDatetime`. */
    const openAsk = (endDatetime: Date) => ({
      id: 'ask-1',
      bookingId: BOOKING.id,
      customerId: BOOKING.customerId,
      activityId: BOOKING.activityId,
      booking: {
        ref: BOOKING.ref,
        endDatetime,
        status: 'COMPLETED',
        payment: null,
        customer: { ...BOOKING.customer, deletedAt: null, isDeactivated: false },
        activity: { ...BOOKING.activity, status: 'ACTIVE', deletedAt: null },
      },
    });

    test('goes to asks whose first ask is at least three days old, by email only', async () => {
      expect(SECOND_ASK_AFTER_DAYS).toBe(3);
      const { service, db, notifications } = makeService();
      db.reviewRequest.findMany.mockResolvedValue([openAsk(tagged('2026-12-06', '14:00'))]);
      const now = qatar('2026-12-09', '17:15');

      const result = await service.run(now);

      const where = db.reviewRequest.findMany.mock.calls[0][0].where;
      expect(where.firstAskedAt.lte).toEqual(new Date(now.getTime() - 3 * DAY));
      expect(where).toMatchObject({ secondAskedAt: null, optedOutAt: null, reviewedAt: null });
      expect(result).toMatchObject({ firstAsks: 0, secondAsks: 1 });
      expect(db.reviewRequest.updateMany).toHaveBeenCalledWith({ where: { id: 'ask-1', secondAskedAt: null }, data: { secondAskedAt: now } });
      expect(db.emailOutbox.create).toHaveBeenCalledTimes(1);
      expect(db.emailOutbox.create.mock.calls[0][0].data.payload).toMatchObject({ bookingRef: 'JDWL-ABC123', reminder: true, reviewToken: 'signed-token' });
      expect(notifications.send).not.toHaveBeenCalled();
    });

    test('waits for the ask hours like the first ask', async () => {
      const { service, db } = makeService();
      db.reviewRequest.findMany.mockResolvedValue([openAsk(tagged('2026-12-06', '14:00'))]);
      await service.run(qatar('2026-12-09', '23:00'));
      expect(db.reviewRequest.findMany).not.toHaveBeenCalled();
      expect(db.emailOutbox.create).not.toHaveBeenCalled();
    });

    test('sent after the 30 days of the link: the email goes out without a token', async () => {
      const { service, db, tokens } = makeService();
      // Ended 31 days before this run.
      db.reviewRequest.findMany.mockResolvedValue([openAsk(tagged('2026-11-08', '14:00'))]);

      await service.run(qatar('2026-12-09', '17:00'));

      expect(tokens.issue).not.toHaveBeenCalled();
      expect(db.emailOutbox.create).toHaveBeenCalledTimes(1);
      expect(db.emailOutbox.create.mock.calls[0][0].data.payload).not.toHaveProperty('reviewToken');
    });

    test('is not sent when the customer rated in the meantime', async () => {
      const { service, db } = makeService();
      db.reviewRequest.findMany.mockResolvedValue([openAsk(tagged('2026-12-06', '14:00'))]);
      db.review.findFirst.mockResolvedValue({ id: 'review-1' });

      const result = await service.run(qatar('2026-12-09', '17:00'));

      expect(result).toMatchObject({ secondAsks: 0 });
      expect(db.emailOutbox.create).not.toHaveBeenCalled();
    });
  });
});
