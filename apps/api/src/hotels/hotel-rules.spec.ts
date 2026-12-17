/**
 * The hotel rules that need no database: lowest price and capacity, the
 * go-live check, which edits an admin hears about, occupancy, dates, prices
 * on dates, closed nights and the slug.
 */

import { BadRequestException, ConflictException } from '@nestjs/common';
import { HOTEL_AMENITIES, HOTEL_LIMITS } from './hotel-constants';
import {
  assertBlockRequest,
  assertCalendarRange,
  assertFutureDates,
  assertHotelPhotoCount,
  assertRatesExist,
  assertRoomOccupancy,
  assertSameIds,
  changedFields,
  computeCapacity,
  computeFromPrice,
  defined,
  galleryWithoutRepeats,
  goLiveCheck,
  hasActiveRate,
  HOTEL_REVIEW_FIELDS,
  hotelEditOutcome,
  hotelSlugBase,
  isEmptyDatePricePatch,
  isReservedSlug,
  mergeDatePrice,
  missingHotelFields,
  notReady,
  planDatePriceWrites,
  ROOM_REVIEW_FIELDS,
  roomTypeEditOutcome,
  slugCandidate,
  sortAmenities,
  uniquePhotos,
  vendorMayToggleRoomType,
} from './hotel-rules';

/** The error a call throws, so a test can read its code and params. */
function thrownBy(run: () => unknown): { errorCode?: string; getResponse(): { params?: Record<string, unknown> } } {
  try {
    run();
  } catch (error) {
    return error as { errorCode?: string; getResponse(): { params?: Record<string, unknown> } };
  }
  throw new Error('Expected the call to throw');
}

const rate = (pricePerNight: number | string, isActive = true) => ({ pricePerNight, isActive });

const room = (over: Partial<Parameters<typeof computeFromPrice>[0][number]> = {}) => ({
  status: 'ACTIVE',
  deletedAt: null,
  totalRooms: 1,
  maxAdults: 2,
  maxKids: 0,
  rates: [rate(500)],
  ...over,
});

const TODAY = '2027-03-10';

describe('defined', () => {
  it('drops what was not sent and keeps null', () => {
    expect(defined({ a: 1, b: undefined, c: null, d: '', e: 0, f: false })).toEqual({
      a: 1,
      c: null,
      d: '',
      e: 0,
      f: false,
    });
  });
});

// ─── Lowest price and capacity ───────────────────────────────────────────────

describe('hasActiveRate', () => {
  it('needs one rate that is on sale', () => {
    expect(hasActiveRate([])).toBe(false);
    expect(hasActiveRate([{ isActive: false }, { isActive: false }])).toBe(false);
    expect(hasActiveRate([{ isActive: false }, { isActive: true }])).toBe(true);
  });
});

describe('computeFromPrice', () => {
  it('is 0 when the hotel has no room types', () => {
    expect(computeFromPrice([])).toBe(0);
  });

  it('is the lowest active rate over all active room types', () => {
    const rooms = [
      room({ rates: [rate(800), rate(650)] }),
      room({ rates: [rate(420.5), rate(900)] }),
    ];
    expect(computeFromPrice(rooms)).toBe(420.5);
  });

  it('reads prices that come back from the database as text', () => {
    // A Decimal column prints as text. "1000.00" must not sort before "450.00".
    const rooms = [room({ rates: [rate('1000.00'), rate('450.00')] })];
    expect(computeFromPrice(rooms)).toBe(450);
  });

  it('leaves out a rate that is off sale', () => {
    const rooms = [room({ rates: [rate(100, false), rate(300)] })];
    expect(computeFromPrice(rooms)).toBe(300);
  });

  it('leaves out room types that are not ACTIVE', () => {
    const rooms = [
      room({ status: 'PENDING', rates: [rate(100)] }),
      room({ status: 'INACTIVE', rates: [rate(110)] }),
      room({ status: 'BLOCKED', rates: [rate(120)] }),
      room({ rates: [rate(700)] }),
    ];
    expect(computeFromPrice(rooms)).toBe(700);
  });

  it('leaves out a removed room type', () => {
    const rooms = [room({ deletedAt: new Date(), rates: [rate(100)] }), room({ rates: [rate(700)] })];
    expect(computeFromPrice(rooms)).toBe(700);
  });

  it('is 0 when nothing is on sale', () => {
    expect(computeFromPrice([room({ rates: [rate(100, false)] })])).toBe(0);
    expect(computeFromPrice([room({ status: 'PENDING' })])).toBe(0);
    expect(computeFromPrice([room({ rates: [] })])).toBe(0);
  });
});

describe('computeCapacity', () => {
  it('is 1 for a hotel with no room types, never 0', () => {
    expect(computeCapacity([], false)).toBe(1);
    expect(computeCapacity([], true)).toBe(1);
  });

  it('adds up every room of every room type, full', () => {
    const rooms = [
      room({ totalRooms: 10, maxAdults: 2, maxKids: 1 }), // 10 x 3
      room({ totalRooms: 4, maxAdults: 4, maxKids: 2 }), // 4 x 6
    ];
    expect(computeCapacity(rooms, false)).toBe(54);
  });

  it('counts children twice when free children are not counted', () => {
    const rooms = [
      room({ totalRooms: 10, maxAdults: 2, maxKids: 1 }), // 10 x 4
      room({ totalRooms: 4, maxAdults: 4, maxKids: 2 }), // 4 x 8
    ];
    expect(computeCapacity(rooms, true)).toBe(72);
  });

  it('counts room types that are not on sale yet', () => {
    const rooms = [room({ status: 'PENDING', totalRooms: 5, maxAdults: 2 })];
    expect(computeCapacity(rooms, false)).toBe(10);
  });

  it('leaves out a removed room type', () => {
    const rooms = [
      room({ deletedAt: new Date(), totalRooms: 100, maxAdults: 4 }),
      room({ totalRooms: 3, maxAdults: 2 }),
    ];
    expect(computeCapacity(rooms, false)).toBe(6);
  });

  it('is 1 when every room type is removed', () => {
    expect(computeCapacity([room({ deletedAt: new Date() })], false)).toBe(1);
  });
});

// ─── Going live ──────────────────────────────────────────────────────────────

describe('goLiveCheck', () => {
  const ready = {
    starRating: 4,
    descriptionEn: 'A quiet hotel by the sea.',
    descriptionAr: 'فندق هادئ على البحر.',
    locationAddress: 'Street 1, Doha',
    coverImage: 'https://cdn.example.com/cover.webp',
    roomTypes: [{ status: 'ACTIVE', deletedAt: null, rates: [{ isActive: true }] }],
  };

  it('passes when nothing is missing', () => {
    expect(goLiveCheck(ready)).toEqual({ canGoLive: true, missing: [] });
  });

  it('lists everything a new hotel still lacks, in a fixed order', () => {
    const empty = {
      starRating: null,
      descriptionEn: '',
      descriptionAr: '',
      locationAddress: '',
      coverImage: null,
      roomTypes: [],
    };
    expect(goLiveCheck(empty)).toEqual({
      canGoLive: false,
      missing: ['STARS', 'DESCRIPTION', 'ADDRESS', 'PHOTO', 'ROOM_TYPE'],
    });
  });

  it('needs the star class', () => {
    expect(goLiveCheck({ ...ready, starRating: null }).missing).toEqual(['STARS']);
    expect(goLiveCheck({ ...ready, starRating: undefined }).missing).toEqual(['STARS']);
  });

  it('needs the description in both languages', () => {
    expect(goLiveCheck({ ...ready, descriptionEn: '' }).missing).toEqual(['DESCRIPTION']);
    expect(goLiveCheck({ ...ready, descriptionAr: '' }).missing).toEqual(['DESCRIPTION']);
    expect(goLiveCheck({ ...ready, descriptionAr: '   ' }).missing).toEqual(['DESCRIPTION']);
  });

  it('needs the address and the cover photo', () => {
    expect(goLiveCheck({ ...ready, locationAddress: ' ' }).missing).toEqual(['ADDRESS']);
    expect(goLiveCheck({ ...ready, coverImage: null }).missing).toEqual(['PHOTO']);
    expect(goLiveCheck({ ...ready, coverImage: '' }).missing).toEqual(['PHOTO']);
  });

  it('needs one ACTIVE room type with a rate on sale', () => {
    const cases = [
      [{ status: 'PENDING', deletedAt: null, rates: [{ isActive: true }] }],
      [{ status: 'INACTIVE', deletedAt: null, rates: [{ isActive: true }] }],
      [{ status: 'BLOCKED', deletedAt: null, rates: [{ isActive: true }] }],
      [{ status: 'ACTIVE', deletedAt: null, rates: [{ isActive: false }] }],
      [{ status: 'ACTIVE', deletedAt: null, rates: [] }],
      [{ status: 'ACTIVE', deletedAt: new Date(), rates: [{ isActive: true }] }],
    ];
    for (const roomTypes of cases) {
      expect(goLiveCheck({ ...ready, roomTypes })).toEqual({ canGoLive: false, missing: ['ROOM_TYPE'] });
    }
  });

  it('is satisfied by one sellable room type among others', () => {
    const roomTypes = [
      { status: 'PENDING', deletedAt: null, rates: [] },
      { status: 'ACTIVE', deletedAt: null, rates: [{ isActive: false }, { isActive: true }] },
    ];
    expect(goLiveCheck({ ...ready, roomTypes }).canGoLive).toBe(true);
  });
});

describe('missingHotelFields', () => {
  it('does not look at room types', () => {
    expect(
      missingHotelFields({
        starRating: 3,
        descriptionEn: 'x',
        descriptionAr: 'x',
        locationAddress: 'x',
        coverImage: '/p.webp',
      }),
    ).toEqual([]);
  });
});

describe('notReady', () => {
  it('is a 409 that names what is missing, comma-joined', () => {
    const error = notReady(['STARS', 'PHOTO']);
    expect(error).toBeInstanceOf(ConflictException);
    expect(error.errorCode).toBe('HOTEL.NOT_READY');
    expect(error.getResponse()).toMatchObject({ params: { missing: 'STARS,PHOTO' } });
  });
});

// ─── Edits an admin wants to know about ──────────────────────────────────────

describe('review fields', () => {
  it('are exactly the fields the contract lists for a hotel', () => {
    expect([...HOTEL_REVIEW_FIELDS].sort()).toEqual(
      [
        'titleEn',
        'titleAr',
        'descriptionEn',
        'descriptionAr',
        'coverImage',
        'gallery',
        'amenities',
        'locationAddress',
        'locationLat',
        'locationLng',
        'cityId',
        'areaId',
        'checkInTime',
        'checkOutTime',
      ].sort(),
    );
  });

  it('are exactly the fields the contract lists for a room type', () => {
    expect([...ROOM_REVIEW_FIELDS].sort()).toEqual(
      [
        'nameEn',
        'nameAr',
        'descriptionEn',
        'descriptionAr',
        'photos',
        'bedType',
        'sizeSqm',
        'baseAdults',
        'maxAdults',
        'maxKids',
        'maxExtraBeds',
      ].sort(),
    );
  });

  it('leave out prices, room counts, minimum stay and the hotel-wide settings', () => {
    const never = [
      'totalRooms',
      'minNights',
      'rates',
      'kidsFreeUnderAge',
      'freeKidsDontCount',
      'extraBedPrice',
      'breakfastPrice',
      'freeCancelHours',
      'starRating',
      'commissionPct',
      'sortOrder',
    ];
    for (const field of never) {
      expect(HOTEL_REVIEW_FIELDS as readonly string[]).not.toContain(field);
      expect(ROOM_REVIEW_FIELDS as readonly string[]).not.toContain(field);
    }
  });
});

describe('changedFields', () => {
  const before = {
    titleEn: 'Sea Hotel',
    titleAr: 'فندق البحر',
    coverImage: null as string | null,
    gallery: ['/a.webp', '/b.webp'],
    locationLat: 25.3,
    areaId: null as string | null,
  };
  const fields = ['titleEn', 'titleAr', 'coverImage', 'gallery', 'locationLat', 'areaId'] as const;

  it('finds nothing when the same values are sent again', () => {
    expect(changedFields(before, { ...before, gallery: ['/a.webp', '/b.webp'] }, fields)).toEqual([]);
  });

  it('finds nothing in an empty request', () => {
    expect(changedFields(before, {}, fields)).toEqual([]);
  });

  it('treats a key that is undefined as not sent', () => {
    expect(changedFields(before, { titleEn: undefined, titleAr: 'فندق' }, fields)).toEqual(['titleAr']);
  });

  it('names each field whose value differs', () => {
    expect(changedFields(before, { titleEn: 'Sea Hotel Doha', locationLat: 25.31 }, fields)).toEqual([
      'titleEn',
      'locationLat',
    ]);
  });

  it('sees a value being set and being cleared', () => {
    expect(changedFields(before, { coverImage: '/c.webp' }, fields)).toEqual(['coverImage']);
    expect(changedFields({ ...before, coverImage: '/c.webp' }, { coverImage: null }, fields)).toEqual(['coverImage']);
    expect(changedFields(before, { coverImage: null, areaId: null }, fields)).toEqual([]);
  });

  it('compares lists item by item, in order', () => {
    expect(changedFields(before, { gallery: ['/a.webp'] }, fields)).toEqual(['gallery']);
    expect(changedFields(before, { gallery: ['/b.webp', '/a.webp'] }, fields)).toEqual(['gallery']);
    expect(changedFields(before, { gallery: ['/a.webp', '/b.webp', '/c.webp'] }, fields)).toEqual(['gallery']);
  });

  it('only looks at the fields it is given', () => {
    const next = { titleEn: 'New', totalRooms: 9 } as Record<string, unknown>;
    expect(changedFields(before, next, ['titleAr'])).toEqual([]);
  });
});

describe('sortAmenities', () => {
  it('puts the codes in the order of the fixed list', () => {
    expect(sortAmenities(['SPA', 'WIFI', 'POOL'])).toEqual(['WIFI', 'POOL', 'SPA']);
  });

  it('makes two saves of the same set compare equal', () => {
    const a = sortAmenities(['GYM', 'PARKING', 'WIFI']);
    const b = sortAmenities(['WIFI', 'GYM', 'PARKING']);
    expect(changedFields({ amenities: a }, { amenities: b }, ['amenities'])).toEqual([]);
  });

  it('does not change the list it is given', () => {
    const sent = ['SPA', 'WIFI'];
    sortAmenities(sent);
    expect(sent).toEqual(['SPA', 'WIFI']);
    expect(sortAmenities([...HOTEL_AMENITIES])).toEqual([...HOTEL_AMENITIES]);
  });
});

describe('hotelEditOutcome', () => {
  const quiet = { notifyAdmins: false, backToPending: false };

  it('does nothing for a save that carried nothing, whatever the status', () => {
    for (const status of ['PENDING', 'ACTIVE', 'INACTIVE', 'BLOCKED']) {
      expect(hotelEditOutcome(status, { sent: 0, reviewChanged: 0 })).toEqual(quiet);
    }
  });

  it('tells admins about a live hotel and leaves it live', () => {
    expect(hotelEditOutcome('ACTIVE', { sent: 2, reviewChanged: 2 })).toEqual({
      notifyAdmins: true,
      backToPending: false,
    });
  });

  it('stays quiet about a live hotel when no field a guest sees changed', () => {
    expect(hotelEditOutcome('ACTIVE', { sent: 3, reviewChanged: 0 })).toEqual(quiet);
  });

  it('sends a blocked hotel back to PENDING and tells admins', () => {
    expect(hotelEditOutcome('BLOCKED', { sent: 1, reviewChanged: 1 })).toEqual({
      notifyAdmins: true,
      backToPending: true,
    });
  });

  it('sends a blocked hotel back on ANY save: a price or a setting is enough', () => {
    expect(hotelEditOutcome('BLOCKED', { sent: 1, reviewChanged: 0 })).toEqual({
      notifyAdmins: true,
      backToPending: true,
    });
  });

  it('stays quiet while the hotel is waiting or switched off', () => {
    expect(hotelEditOutcome('PENDING', { sent: 3, reviewChanged: 3 })).toEqual(quiet);
    expect(hotelEditOutcome('INACTIVE', { sent: 3, reviewChanged: 3 })).toEqual(quiet);
  });
});

describe('roomTypeEditOutcome', () => {
  const approvedAt = new Date('2027-01-05T10:00:00.000Z');
  const quiet = { notifyAdmins: false, backToPending: false };

  it('does nothing for a save that carried nothing', () => {
    expect(roomTypeEditOutcome({ status: 'ACTIVE', approvedAt }, { sent: 0, reviewChanged: 0 })).toEqual(quiet);
    expect(roomTypeEditOutcome({ status: 'BLOCKED', approvedAt: null }, { sent: 0, reviewChanged: 0 })).toEqual(quiet);
  });

  it('tells admins about an approved room type, on sale or paused', () => {
    expect(roomTypeEditOutcome({ status: 'ACTIVE', approvedAt }, { sent: 1, reviewChanged: 1 })).toEqual({
      notifyAdmins: true,
      backToPending: false,
    });
    expect(roomTypeEditOutcome({ status: 'INACTIVE', approvedAt }, { sent: 1, reviewChanged: 1 })).toEqual({
      notifyAdmins: true,
      backToPending: false,
    });
  });

  it('stays quiet about an approved room type when only a price or a room count changed', () => {
    expect(roomTypeEditOutcome({ status: 'ACTIVE', approvedAt }, { sent: 2, reviewChanged: 0 })).toEqual(quiet);
    expect(roomTypeEditOutcome({ status: 'INACTIVE', approvedAt }, { sent: 2, reviewChanged: 0 })).toEqual(quiet);
  });

  it('sends a refused room type back to PENDING', () => {
    expect(roomTypeEditOutcome({ status: 'BLOCKED', approvedAt: null }, { sent: 1, reviewChanged: 1 })).toEqual({
      notifyAdmins: true,
      backToPending: true,
    });
    expect(roomTypeEditOutcome({ status: 'BLOCKED', approvedAt }, { sent: 1, reviewChanged: 1 })).toEqual({
      notifyAdmins: true,
      backToPending: true,
    });
  });

  it('sends a refused room type back on ANY save: a new price is enough', () => {
    expect(roomTypeEditOutcome({ status: 'BLOCKED', approvedAt: null }, { sent: 1, reviewChanged: 0 })).toEqual({
      notifyAdmins: true,
      backToPending: true,
    });
    expect(roomTypeEditOutcome({ status: 'BLOCKED', approvedAt }, { sent: 2, reviewChanged: 0 })).toEqual({
      notifyAdmins: true,
      backToPending: true,
    });
  });

  it('stays quiet for a room type that was never approved', () => {
    expect(roomTypeEditOutcome({ status: 'PENDING', approvedAt: null }, { sent: 4, reviewChanged: 4 })).toEqual(quiet);
    expect(roomTypeEditOutcome({ status: 'INACTIVE', approvedAt: null }, { sent: 4, reviewChanged: 4 })).toEqual(quiet);
  });
});

describe('vendorMayToggleRoomType', () => {
  const approvedAt = new Date();

  it('allows an approved room type that is on sale or paused', () => {
    expect(vendorMayToggleRoomType({ status: 'ACTIVE', approvedAt })).toBe(true);
    expect(vendorMayToggleRoomType({ status: 'INACTIVE', approvedAt })).toBe(true);
  });

  it('refuses a room type that was never approved', () => {
    expect(vendorMayToggleRoomType({ status: 'INACTIVE', approvedAt: null })).toBe(false);
    expect(vendorMayToggleRoomType({ status: 'PENDING', approvedAt: null })).toBe(false);
  });

  it('refuses a room type that waits or was refused, even if approved before', () => {
    expect(vendorMayToggleRoomType({ status: 'PENDING', approvedAt })).toBe(false);
    expect(vendorMayToggleRoomType({ status: 'BLOCKED', approvedAt })).toBe(false);
  });
});

// ─── Photos, occupancy, order ────────────────────────────────────────────────

describe('uniquePhotos', () => {
  it('keeps each photo once, the first time it appears', () => {
    expect(uniquePhotos(['/a.webp', '/b.webp', '/a.webp', '/c.webp', '/b.webp'])).toEqual([
      '/a.webp',
      '/b.webp',
      '/c.webp',
    ]);
  });

  it('leaves a list with no repeat as it is, and does not change the list it was given', () => {
    const sent = ['/b.webp', '/a.webp'];
    expect(uniquePhotos(sent)).toEqual(['/b.webp', '/a.webp']);
    expect(uniquePhotos(sent)).not.toBe(sent);
    expect(uniquePhotos([])).toEqual([]);
  });
});

describe('galleryWithoutRepeats', () => {
  it('drops repeats and the cover photo', () => {
    expect(galleryWithoutRepeats(['/cover.webp', '/a.webp', '/a.webp', '/b.webp'], '/cover.webp')).toEqual([
      '/a.webp',
      '/b.webp',
    ]);
  });

  it('only drops repeats when the hotel has no cover photo', () => {
    expect(galleryWithoutRepeats(['/a.webp', '/a.webp'], null)).toEqual(['/a.webp']);
    expect(galleryWithoutRepeats(['/a.webp', '/b.webp'], undefined)).toEqual(['/a.webp', '/b.webp']);
  });
});

describe('assertHotelPhotoCount', () => {
  const photos = (count: number) => Array.from({ length: count }, (_, i) => `/p${i}.webp`);

  it('allows the gallery one photo less than the limit: the cover takes a place', () => {
    expect(() => assertHotelPhotoCount([])).not.toThrow();
    expect(() => assertHotelPhotoCount(photos(HOTEL_LIMITS.maxPhotos - 1))).not.toThrow();
  });

  it('refuses one more with HOTEL.TOO_MANY_PHOTOS', () => {
    const error = thrownBy(() => assertHotelPhotoCount(photos(HOTEL_LIMITS.maxPhotos)));
    expect(error).toBeInstanceOf(BadRequestException);
    expect(error.errorCode).toBe('HOTEL.TOO_MANY_PHOTOS');
    expect(error.getResponse().params).toEqual({ max: HOTEL_LIMITS.maxPhotos });
  });
});

describe('assertRoomOccupancy', () => {
  it('allows as many adults as the price covers plus the extra beds', () => {
    expect(() => assertRoomOccupancy({ baseAdults: 2, maxAdults: 2, maxExtraBeds: 0 })).not.toThrow();
    expect(() => assertRoomOccupancy({ baseAdults: 2, maxAdults: 3, maxExtraBeds: 1 })).not.toThrow();
    expect(() => assertRoomOccupancy({ baseAdults: 2, maxAdults: 3, maxExtraBeds: 2 })).not.toThrow();
    expect(() => assertRoomOccupancy({ baseAdults: 1, maxAdults: 1, maxExtraBeds: 0 })).not.toThrow();
  });

  it('refuses a price that covers more adults than the room holds', () => {
    const error = thrownBy(() => assertRoomOccupancy({ baseAdults: 3, maxAdults: 2, maxExtraBeds: 0 }));
    expect(error).toBeInstanceOf(BadRequestException);
    expect(error.errorCode).toBe('HOTEL.ROOM_OCCUPANCY');
  });

  it('refuses more adults than the beds allow', () => {
    expect(thrownBy(() => assertRoomOccupancy({ baseAdults: 2, maxAdults: 3, maxExtraBeds: 0 })).errorCode).toBe(
      'HOTEL.ROOM_OCCUPANCY',
    );
    expect(thrownBy(() => assertRoomOccupancy({ baseAdults: 2, maxAdults: 5, maxExtraBeds: 2 })).errorCode).toBe(
      'HOTEL.ROOM_OCCUPANCY',
    );
  });
});

describe('assertSameIds', () => {
  it('accepts the same ids in any order', () => {
    expect(() => assertSameIds(['c', 'a', 'b'], ['a', 'b', 'c'])).not.toThrow();
    expect(() => assertSameIds([], [])).not.toThrow();
  });

  it('refuses a missing id, an unknown id and a repeated id', () => {
    const cases: [string[], string[]][] = [
      [['a', 'b'], ['a', 'b', 'c']],
      [['a', 'b', 'x'], ['a', 'b', 'c']],
      [['a', 'b', 'c', 'd'], ['a', 'b', 'c']],
      [['a', 'a', 'b'], ['a', 'b', 'c']],
      [['a'], []],
    ];
    for (const [sent, current] of cases) {
      const error = thrownBy(() => assertSameIds(sent, current));
      expect(error).toBeInstanceOf(ConflictException);
      expect(error.errorCode).toBe('HOTEL.ORDER_MISMATCH');
    }
  });
});

// ─── Dates ───────────────────────────────────────────────────────────────────

describe('assertCalendarRange', () => {
  it('accepts one day and the widest range', () => {
    expect(() => assertCalendarRange('2027-03-10', '2027-03-10')).not.toThrow();
    const last = new Date(Date.UTC(2027, 2, 10 + HOTEL_LIMITS.maxCalendarRangeDays - 1)).toISOString().slice(0, 10);
    expect(() => assertCalendarRange('2027-03-10', last)).not.toThrow();
  });

  it('refuses a range one day too wide', () => {
    const tooFar = new Date(Date.UTC(2027, 2, 10 + HOTEL_LIMITS.maxCalendarRangeDays)).toISOString().slice(0, 10);
    const error = thrownBy(() => assertCalendarRange('2027-03-10', tooFar));
    expect(error.errorCode).toBe('HOTEL.RANGE_TOO_LONG');
    expect(error.getResponse().params).toEqual({ max: HOTEL_LIMITS.maxCalendarRangeDays });
  });

  it('refuses dates in the wrong order', () => {
    expect(thrownBy(() => assertCalendarRange('2027-03-11', '2027-03-10')).errorCode).toBe('HOTEL.RANGE_INVALID');
  });

  it('refuses a day that does not exist', () => {
    expect(thrownBy(() => assertCalendarRange('2027-02-30', '2027-03-10')).errorCode).toBe('HOTEL.INVALID_DATE');
    expect(thrownBy(() => assertCalendarRange('2027-03-10', '2027-04-31')).errorCode).toBe('HOTEL.INVALID_DATE');
  });
});

describe('assertFutureDates', () => {
  const lastDay = new Date(Date.UTC(2027, 2, 10 + HOTEL_LIMITS.maxDaysAhead)).toISOString().slice(0, 10);
  const dayAfter = new Date(Date.UTC(2027, 2, 11 + HOTEL_LIMITS.maxDaysAhead)).toISOString().slice(0, 10);

  it('accepts today and the last day allowed', () => {
    expect(() => assertFutureDates([TODAY, '2027-03-11', lastDay], TODAY)).not.toThrow();
  });

  it('refuses yesterday', () => {
    const error = thrownBy(() => assertFutureDates(['2027-03-11', '2027-03-09'], TODAY));
    expect(error).toBeInstanceOf(BadRequestException);
    expect(error.errorCode).toBe('HOTEL.DATE_IN_PAST');
    expect(error.getResponse().params).toEqual({ date: '2027-03-09' });
  });

  it('refuses a date beyond the limit', () => {
    const error = thrownBy(() => assertFutureDates([dayAfter], TODAY));
    expect(error.errorCode).toBe('HOTEL.DATE_TOO_FAR');
    expect(error.getResponse().params).toEqual({ date: dayAfter, days: HOTEL_LIMITS.maxDaysAhead });
  });

  it('refuses a day that does not exist', () => {
    expect(thrownBy(() => assertFutureDates(['2027-06-31'], TODAY)).errorCode).toBe('HOTEL.INVALID_DATE');
  });
});

// ─── Prices on chosen dates ──────────────────────────────────────────────────

describe('isEmptyDatePricePatch', () => {
  it('is true only when none of the three values was sent', () => {
    expect(isEmptyDatePricePatch({})).toBe(true);
    expect(
      isEmptyDatePricePatch({ refundablePrice: undefined, nonRefundablePrice: undefined, minNights: undefined }),
    ).toBe(true);
    expect(isEmptyDatePricePatch({ refundablePrice: null })).toBe(false);
    expect(isEmptyDatePricePatch({ nonRefundablePrice: 300 })).toBe(false);
    expect(isEmptyDatePricePatch({ minNights: null })).toBe(false);
  });
});

describe('assertRatesExist', () => {
  it('accepts a price for a rate the room type has', () => {
    expect(() => assertRatesExist({ refundablePrice: 500 }, ['REFUNDABLE'])).not.toThrow();
    expect(() =>
      assertRatesExist({ refundablePrice: 500, nonRefundablePrice: 400 }, ['REFUNDABLE', 'NON_REFUNDABLE']),
    ).not.toThrow();
  });

  it('refuses a price for a rate the room type does not have', () => {
    const refundable = thrownBy(() => assertRatesExist({ refundablePrice: 500 }, ['NON_REFUNDABLE']));
    expect(refundable).toBeInstanceOf(BadRequestException);
    expect(refundable.errorCode).toBe('HOTEL.RATE_MISSING');
    expect(refundable.getResponse().params).toEqual({ kind: 'REFUNDABLE' });

    const nonRefundable = thrownBy(() => assertRatesExist({ nonRefundablePrice: 400 }, ['REFUNDABLE']));
    expect(nonRefundable.errorCode).toBe('HOTEL.RATE_MISSING');
    expect(nonRefundable.getResponse().params).toEqual({ kind: 'NON_REFUNDABLE' });
  });

  it('lets a clear (null) and a minimum stay through without any rate', () => {
    expect(() => assertRatesExist({ refundablePrice: null, nonRefundablePrice: null }, [])).not.toThrow();
    expect(() => assertRatesExist({ minNights: 3 }, [])).not.toThrow();
  });
});

describe('mergeDatePrice', () => {
  const saved = { refundablePrice: '600.00', nonRefundablePrice: '500.00', minNights: 2 };

  it('uses the request alone for a date with no row', () => {
    expect(mergeDatePrice(null, { refundablePrice: 700 })).toEqual({
      refundablePrice: 700,
      nonRefundablePrice: null,
      minNights: null,
    });
  });

  it('keeps the values the request leaves out', () => {
    expect(mergeDatePrice(saved, { refundablePrice: 700 })).toEqual({
      refundablePrice: 700,
      nonRefundablePrice: '500.00',
      minNights: 2,
    });
    expect(mergeDatePrice(saved, { minNights: 4 })).toEqual({
      refundablePrice: '600.00',
      nonRefundablePrice: '500.00',
      minNights: 4,
    });
  });

  it('clears a value sent as null and keeps the others', () => {
    expect(mergeDatePrice(saved, { refundablePrice: null })).toEqual({
      refundablePrice: null,
      nonRefundablePrice: '500.00',
      minNights: 2,
    });
  });

  it('is null when no value is left, so the row can go', () => {
    expect(mergeDatePrice(saved, { refundablePrice: null, nonRefundablePrice: null, minNights: null })).toBeNull();
    expect(
      mergeDatePrice({ refundablePrice: '600.00', nonRefundablePrice: null, minNights: null }, { refundablePrice: null }),
    ).toBeNull();
    expect(mergeDatePrice(null, { refundablePrice: null })).toBeNull();
    expect(mergeDatePrice(null, {})).toBeNull();
  });
});

describe('planDatePriceWrites', () => {
  const row = (id: string, values: Partial<{ refundablePrice: string | null; nonRefundablePrice: string | null; minNights: number | null }>) => ({
    id,
    refundablePrice: null,
    nonRefundablePrice: null,
    minNights: null,
    ...values,
  });

  it('adds a row for each date that has none', () => {
    const writes = planDatePriceWrites(['2027-04-01', '2027-04-02'], new Map(), { refundablePrice: 700 });
    expect(writes).toEqual({ createDates: ['2027-04-01', '2027-04-02'], updateIds: [], deleteIds: [] });
  });

  it('changes the rows that keep a value and adds the missing ones', () => {
    const existing = new Map([['2027-04-01', row('r1', { refundablePrice: '600.00' })]]);
    const writes = planDatePriceWrites(['2027-04-01', '2027-04-02'], existing, { minNights: 3 });
    expect(writes).toEqual({ createDates: ['2027-04-02'], updateIds: ['r1'], deleteIds: [] });
  });

  it('removes a row whose three values end up null', () => {
    const existing = new Map([
      ['2027-04-01', row('r1', { refundablePrice: '600.00' })],
      ['2027-04-02', row('r2', { refundablePrice: '600.00', minNights: 2 })],
    ]);
    const writes = planDatePriceWrites(['2027-04-01', '2027-04-02', '2027-04-03'], existing, {
      refundablePrice: null,
    });
    // r1 had only the price: nothing is left. r2 keeps its minimum stay.
    // 2027-04-03 had no row and gets none.
    expect(writes).toEqual({ createDates: [], updateIds: ['r2'], deleteIds: ['r1'] });
  });

  it('removes every row when all three values are cleared', () => {
    const existing = new Map([
      ['2027-04-01', row('r1', { refundablePrice: '600.00', nonRefundablePrice: '500.00', minNights: 2 })],
      ['2027-04-02', row('r2', { minNights: 5 })],
    ]);
    const writes = planDatePriceWrites(['2027-04-01', '2027-04-02'], existing, {
      refundablePrice: null,
      nonRefundablePrice: null,
      minNights: null,
    });
    expect(writes).toEqual({ createDates: [], updateIds: [], deleteIds: ['r1', 'r2'] });
  });

  it('leaves the rows of other dates alone', () => {
    const existing = new Map([['2027-05-20', row('other', { minNights: 2 })]]);
    const writes = planDatePriceWrites(['2027-04-01'], existing, { nonRefundablePrice: 450 });
    expect(writes).toEqual({ createDates: ['2027-04-01'], updateIds: [], deleteIds: [] });
  });
});

// ─── Closed nights ───────────────────────────────────────────────────────────

describe('assertBlockRequest', () => {
  const block = (over: Partial<{ startDate: string; endDate: string; rooms: number | null }> = {}) => ({
    startDate: '2027-03-12',
    endDate: '2027-03-14',
    ...over,
  });

  it('accepts a block of all rooms or of some rooms', () => {
    expect(() => assertBlockRequest(block(), 5, TODAY)).not.toThrow();
    expect(() => assertBlockRequest(block({ rooms: null }), 5, TODAY)).not.toThrow();
    expect(() => assertBlockRequest(block({ rooms: 1 }), 5, TODAY)).not.toThrow();
    expect(() => assertBlockRequest(block({ rooms: 5 }), 5, TODAY)).not.toThrow();
  });

  it('accepts a single night that starts today', () => {
    expect(() => assertBlockRequest(block({ startDate: TODAY, endDate: TODAY }), 1, TODAY)).not.toThrow();
  });

  it('refuses more rooms than the room type has', () => {
    const error = thrownBy(() => assertBlockRequest(block({ rooms: 6 }), 5, TODAY));
    expect(error).toBeInstanceOf(BadRequestException);
    expect(error.errorCode).toBe('HOTEL.BLOCK_EXCEEDS_ROOMS');
    expect(error.getResponse().params).toEqual({ totalRooms: 5 });
  });

  it('refuses dates in the wrong order', () => {
    const error = thrownBy(() => assertBlockRequest(block({ startDate: '2027-03-15' }), 5, TODAY));
    expect(error.errorCode).toBe('HOTEL.RANGE_INVALID');
  });

  it('refuses a start before today', () => {
    const error = thrownBy(() => assertBlockRequest(block({ startDate: '2027-03-09' }), 5, TODAY));
    expect(error.errorCode).toBe('HOTEL.DATE_IN_PAST');
    expect(error.getResponse().params).toEqual({ date: '2027-03-09' });
  });

  it('refuses an end beyond the limit', () => {
    const end = new Date(Date.UTC(2027, 2, 11 + HOTEL_LIMITS.maxDaysAhead)).toISOString().slice(0, 10);
    const start = new Date(Date.UTC(2027, 2, 9 + HOTEL_LIMITS.maxDaysAhead)).toISOString().slice(0, 10);
    const error = thrownBy(() => assertBlockRequest(block({ startDate: start, endDate: end }), 5, TODAY));
    expect(error.errorCode).toBe('HOTEL.DATE_TOO_FAR');
  });

  it('allows the longest block and refuses one night more', () => {
    const start = '2027-04-01';
    const longest = new Date(Date.UTC(2027, 3, 1 + HOTEL_LIMITS.maxBlockNights - 1)).toISOString().slice(0, 10);
    const tooLong = new Date(Date.UTC(2027, 3, 1 + HOTEL_LIMITS.maxBlockNights)).toISOString().slice(0, 10);
    expect(() => assertBlockRequest(block({ startDate: start, endDate: longest }), 5, TODAY)).not.toThrow();
    const error = thrownBy(() => assertBlockRequest(block({ startDate: start, endDate: tooLong }), 5, TODAY));
    expect(error.errorCode).toBe('HOTEL.RANGE_TOO_LONG');
    expect(error.getResponse().params).toEqual({ max: HOTEL_LIMITS.maxBlockNights });
  });

  it('refuses a day that does not exist', () => {
    expect(thrownBy(() => assertBlockRequest(block({ endDate: '2027-02-30' }), 5, TODAY)).errorCode).toBe(
      'HOTEL.INVALID_DATE',
    );
  });
});

// ─── Slug ────────────────────────────────────────────────────────────────────

describe('hotelSlugBase', () => {
  it('makes a web-safe slug from the English name', () => {
    expect(hotelSlugBase('The Pearl Grand Hotel')).toBe('the-pearl-grand-hotel');
    expect(hotelSlugBase("  St. Regis  Doha & Spa's ")).toBe('st-regis-doha-spas');
    expect(hotelSlugBase('Hotel -- 5*')).toBe('hotel-5');
  });

  it('keeps the base letter of an accented letter', () => {
    expect(hotelSlugBase('Mövenpick Hotel Doha')).toBe('movenpick-hotel-doha');
    expect(hotelSlugBase('Le Méridien')).toBe('le-meridien');
    expect(hotelSlugBase('Hôtel Élysée')).toBe('hotel-elysee');
  });

  it('cuts a long name at 60 characters without a trailing dash', () => {
    const slug = hotelSlugBase(`${'a'.repeat(59)} hotel by the sea`);
    expect(slug).toBe('a'.repeat(59));
    expect(slug.length).toBeLessThanOrEqual(60);
  });

  it('falls back to "hotel" when no Latin letter or digit is left', () => {
    expect(hotelSlugBase('فندق اللؤلؤة')).toBe('hotel');
    expect(hotelSlugBase('***')).toBe('hotel');
  });
});

describe('slugCandidate', () => {
  it('tries the plain slug first, then numbered ones', () => {
    expect(slugCandidate('sea-hotel', 1)).toBe('sea-hotel');
    expect(slugCandidate('sea-hotel', 2)).toBe('sea-hotel-2');
    expect(slugCandidate('sea-hotel', 7)).toBe('sea-hotel-7');
  });
});

describe('isReservedSlug', () => {
  it('knows the words the site keeps for its own pages', () => {
    expect(isReservedSlug('admin')).toBe(true);
    expect(isReservedSlug('sea-hotel')).toBe(false);
  });
});
