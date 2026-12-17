/**
 * What the hotel endpoints answer with.
 *
 * The rule that matters most: a vendor never receives a hotel's commission.
 * The vendor selects do not read it and the vendor mappers do not write it,
 * even when the row they are given carries it.
 */

import { Prisma } from '@prisma/client';
import {
  ADMIN_HOTEL_SELECT,
  ADMIN_SUMMARY_SELECT,
  AdminHotelRow,
  AdminSummaryRow,
  HOTEL_WORK_SELECT,
  money,
  ROOM_TYPE_SELECT,
  RoomTypeRow,
  toAdminHotelDetail,
  toAdminHotelSummary,
  toArea,
  toDatePrice,
  toRoomBlock,
  toRoomType,
  toVendorHotelDetail,
  toVendorHotelSummary,
  VENDOR_HOTEL_SELECT,
  VENDOR_SUMMARY_SELECT,
  VendorHotelRow,
  VendorSummaryRow,
} from './hotel-mappers';

const dec = (value: string) => new Prisma.Decimal(value);

/** Every key of an object, at any depth. */
function allKeys(value: unknown, found = new Set<string>()): Set<string> {
  if (Array.isArray(value)) {
    value.forEach((item) => allKeys(item, found));
  } else if (value && typeof value === 'object') {
    for (const [key, inner] of Object.entries(value)) {
      found.add(key);
      allKeys(inner, found);
    }
  }
  return found;
}

function roomTypeRow(over: Partial<RoomTypeRow> = {}): RoomTypeRow {
  return {
    id: 'room-1',
    nameEn: 'Deluxe King',
    nameAr: 'غرفة ديلوكس',
    descriptionEn: 'Sea view.',
    descriptionAr: '',
    photos: ['/r1.webp'],
    bedType: 'KING',
    sizeSqm: 42,
    baseAdults: 2,
    maxAdults: 3,
    maxKids: 1,
    maxExtraBeds: 1,
    totalRooms: 12,
    minNights: 1,
    sortOrder: 0,
    status: 'ACTIVE',
    statusReason: null,
    approvedAt: new Date('2027-01-05T10:00:00.000Z'),
    rates: [
      { kind: 'REFUNDABLE', pricePerNight: dec('650'), isActive: true },
      { kind: 'NON_REFUNDABLE', pricePerNight: dec('540.5'), isActive: false },
    ],
    ...over,
  };
}

function adminRow(): AdminHotelRow {
  return {
    id: 'hotel-1',
    slug: 'sea-hotel',
    status: 'ACTIVE',
    titleEn: 'Sea Hotel',
    titleAr: 'فندق البحر',
    descriptionEn: 'A quiet hotel by the sea.',
    descriptionAr: 'فندق هادئ على البحر.',
    cityId: 'city-1',
    city: { id: 'city-1', nameEn: 'Doha', nameAr: 'الدوحة', countryId: 'country-1', country: { currencyCode: 'QAR' } },
    locationAddress: 'Street 1, Doha',
    locationLat: 25.3,
    locationLng: 51.5,
    coverImage: '/cover.webp',
    gallery: ['/a.webp', '/b.webp'],
    checkInTime: '14:00',
    checkOutTime: '11:00',
    createdAt: new Date('2027-01-01T08:00:00.000Z'),
    updatedAt: new Date('2027-01-02T09:30:00.000Z'),
    hotelDetails: {
      starRating: 5,
      amenities: ['WIFI', 'POOL'],
      kidsFreeUnderAge: 6,
      freeKidsDontCount: true,
      extraBedPrice: dec('150'),
      breakfastPrice: dec('60.5'),
      freeCancelHours: 48,
      areaId: 'area-1',
      area: { id: 'area-1', nameEn: 'The Pearl', nameAr: 'اللؤلؤة' },
      commissionPct: dec('12.5'),
    },
    hotelRoomTypes: [roomTypeRow()],
    vendor: { id: 'vendor-1', businessNameEn: 'Sea Hotels', businessNameAr: 'فنادق البحر', slug: 'sea-hotels' },
  };
}

// ─── Commission never reaches a vendor ───────────────────────────────────────

describe('what a vendor is shown', () => {
  it('is read without the commission', () => {
    for (const select of [VENDOR_HOTEL_SELECT, VENDOR_SUMMARY_SELECT, HOTEL_WORK_SELECT, ROOM_TYPE_SELECT]) {
      expect(allKeys(select)).not.toContain('commissionPct');
    }
  });

  it('is read without the vendor block, except on the write path', () => {
    expect(Object.keys(VENDOR_HOTEL_SELECT)).not.toContain('vendor');
    expect(Object.keys(VENDOR_SUMMARY_SELECT)).not.toContain('vendor');
  });

  it('has no commissionPct key even when the row carries a commission', () => {
    // The admin row holds everything. A vendor answer built from it must
    // still leave the commission and the vendor out.
    const detail = toVendorHotelDetail(adminRow() as VendorHotelRow);
    expect(allKeys(detail)).not.toContain('commissionPct');
    expect(JSON.stringify(detail)).not.toContain('commission');
    expect(Object.keys(detail)).not.toContain('vendor');
    expect(Object.keys(detail.hotel).sort()).toEqual(
      [
        'starRating',
        'amenities',
        'kidsFreeUnderAge',
        'freeKidsDontCount',
        'extraBedPrice',
        'breakfastPrice',
        'freeCancelHours',
        'areaId',
        'area',
      ].sort(),
    );
  });

  it('has no commission and no vendor in the list either', () => {
    const summary = toVendorHotelSummary(adminSummaryRow() as VendorSummaryRow);
    expect(allKeys(summary)).not.toContain('commissionPct');
    expect(JSON.stringify(summary)).not.toContain('commission');
    expect(Object.keys(summary)).not.toContain('vendor');
  });

  it('does not pass unknown columns of a row through', () => {
    const row = { ...adminRow(), vendorId: 'vendor-1', countryId: 'row-country', pricePerPerson: dec('650') };
    const detail = toVendorHotelDetail(row as VendorHotelRow);
    expect(allKeys(detail)).not.toContain('vendorId');
    expect(allKeys(detail)).not.toContain('pricePerPerson');
    // countryId is the country of the hotel's city, read through the city.
    expect(detail.countryId).toBe('country-1');
  });
});

describe('what an admin is shown', () => {
  it('is read with the commission and the vendor', () => {
    expect(allKeys(ADMIN_HOTEL_SELECT)).toContain('commissionPct');
    expect(allKeys(ADMIN_SUMMARY_SELECT)).toContain('commissionPct');
    expect(Object.keys(ADMIN_HOTEL_SELECT)).toContain('vendor');
    expect(Object.keys(ADMIN_SUMMARY_SELECT)).toContain('vendor');
  });

  it('has the commission as text with two decimals, and the vendor', () => {
    const detail = toAdminHotelDetail(adminRow());
    expect(detail.hotel.commissionPct).toBe('12.50');
    expect(detail.vendor).toEqual({
      id: 'vendor-1',
      businessNameEn: 'Sea Hotels',
      businessNameAr: 'فنادق البحر',
      slug: 'sea-hotels',
    });
  });

  it('has commissionPct null when the hotel uses the vendor commission', () => {
    const row = adminRow();
    row.hotelDetails!.commissionPct = null;
    const detail = toAdminHotelDetail(row);
    expect(detail.hotel).toHaveProperty('commissionPct', null);
  });

  it('is the vendor answer plus those two things', () => {
    const row = adminRow();
    const { vendor: _vendor, ...rest } = toAdminHotelDetail(row);
    const { commissionPct: _commission, ...hotel } = rest.hotel;
    expect({ ...rest, hotel }).toEqual(toVendorHotelDetail(row));
  });
});

// ─── Hotel detail ────────────────────────────────────────────────────────────

describe('the country and the currency of a hotel', () => {
  it('are read through the city, for the detail and for both lists', () => {
    const city = { select: { id: true, nameEn: true, nameAr: true, countryId: true, country: { select: { currencyCode: true } } } };
    for (const select of [VENDOR_HOTEL_SELECT, ADMIN_HOTEL_SELECT, HOTEL_WORK_SELECT, VENDOR_SUMMARY_SELECT, ADMIN_SUMMARY_SELECT]) {
      expect(select.city).toEqual(city);
    }
  });

  it('come from the city of the hotel, whatever the country of the row says', () => {
    const row = adminRow();
    row.city = { ...row.city, countryId: 'country-om', country: { currencyCode: 'OMR' } };
    for (const detail of [toVendorHotelDetail(row), toAdminHotelDetail(row)]) {
      expect(detail).toMatchObject({ countryId: 'country-om', currency: 'OMR' });
      // The nested city keeps its three keys.
      expect(detail.city).toEqual({ id: 'city-1', nameEn: 'Doha', nameAr: 'الدوحة' });
    }
  });

  it('give every list row its currency and leave the country out of "city"', () => {
    const row = adminSummaryRow();
    row.city = { ...row.city, country: { currencyCode: 'OMR' } };
    for (const summary of [toVendorHotelSummary(row), toAdminHotelSummary(row)]) {
      expect(summary.currency).toBe('OMR');
      expect(summary.city).toEqual({ id: 'city-1', nameEn: 'Doha', nameAr: 'الدوحة' });
      expect(summary).not.toHaveProperty('countryId');
    }
  });
});

describe('toVendorHotelDetail', () => {
  it('answers with the shape the web expects', () => {
    expect(toVendorHotelDetail(adminRow())).toEqual({
      id: 'hotel-1',
      slug: 'sea-hotel',
      status: 'ACTIVE',
      titleEn: 'Sea Hotel',
      titleAr: 'فندق البحر',
      descriptionEn: 'A quiet hotel by the sea.',
      descriptionAr: 'فندق هادئ على البحر.',
      cityId: 'city-1',
      // Exactly these three keys: the country of the row's city is not part of "city".
      city: { id: 'city-1', nameEn: 'Doha', nameAr: 'الدوحة' },
      countryId: 'country-1',
      currency: 'QAR',
      locationAddress: 'Street 1, Doha',
      locationLat: 25.3,
      locationLng: 51.5,
      coverImage: '/cover.webp',
      gallery: ['/a.webp', '/b.webp'],
      checkInTime: '14:00',
      checkOutTime: '11:00',
      hotel: {
        starRating: 5,
        amenities: ['WIFI', 'POOL'],
        kidsFreeUnderAge: 6,
        freeKidsDontCount: true,
        extraBedPrice: '150.00',
        breakfastPrice: '60.50',
        freeCancelHours: 48,
        areaId: 'area-1',
        area: { id: 'area-1', nameEn: 'The Pearl', nameAr: 'اللؤلؤة' },
      },
      roomTypes: [toRoomType(roomTypeRow())],
      goLive: { canGoLive: true, missing: [] },
      createdAt: '2027-01-01T08:00:00.000Z',
      updatedAt: '2027-01-02T09:30:00.000Z',
    });
  });

  it('fills in the usual values for a hotel with no settings row', () => {
    const row = { ...adminRow(), hotelDetails: null, checkInTime: null, checkOutTime: null };
    const detail = toVendorHotelDetail(row as VendorHotelRow);
    expect(detail.hotel).toEqual({
      starRating: null,
      amenities: [],
      kidsFreeUnderAge: 0,
      freeKidsDontCount: false,
      extraBedPrice: null,
      breakfastPrice: null,
      freeCancelHours: 24,
      areaId: null,
      area: null,
    });
    expect(detail.checkInTime).toBe('15:00');
    expect(detail.checkOutTime).toBe('12:00');
  });

  it('says what a new hotel still lacks', () => {
    const row: AdminHotelRow = {
      ...adminRow(),
      descriptionEn: '',
      descriptionAr: '',
      locationAddress: '',
      coverImage: null,
      hotelRoomTypes: [roomTypeRow({ status: 'PENDING' })],
    };
    row.hotelDetails!.starRating = null;
    expect(toVendorHotelDetail(row).goLive).toEqual({
      canGoLive: false,
      missing: ['STARS', 'DESCRIPTION', 'ADDRESS', 'PHOTO', 'ROOM_TYPE'],
    });
  });
});

// ─── Room types, prices, blocks, areas ───────────────────────────────────────

describe('toRoomType', () => {
  it('gives the two rates as one object, prices as text', () => {
    const view = toRoomType(roomTypeRow());
    expect(view.rates).toEqual({
      refundable: { pricePerNight: '650.00', isActive: true },
      nonRefundable: { pricePerNight: '540.50', isActive: false },
    });
    expect(view.approvedAt).toBe('2027-01-05T10:00:00.000Z');
  });

  it('gives null for a rate that was never saved', () => {
    const onlyOne = toRoomType(
      roomTypeRow({ rates: [{ kind: 'NON_REFUNDABLE', pricePerNight: dec('400'), isActive: true }] }),
    );
    expect(onlyOne.rates).toEqual({ refundable: null, nonRefundable: { pricePerNight: '400.00', isActive: true } });
    expect(toRoomType(roomTypeRow({ rates: [] })).rates).toEqual({ refundable: null, nonRefundable: null });
  });

  it('keeps the reason of a refused room type and null for one never approved', () => {
    const view = toRoomType(roomTypeRow({ status: 'BLOCKED', statusReason: 'Photos are missing.', approvedAt: null }));
    expect(view.status).toBe('BLOCKED');
    expect(view.statusReason).toBe('Photos are missing.');
    expect(view.approvedAt).toBeNull();
  });

  it('does not pass the rate kind or other columns through', () => {
    const keys = allKeys(toRoomType(roomTypeRow()));
    expect(keys).not.toContain('kind');
    expect(keys).not.toContain('deletedAt');
    expect(keys).not.toContain('activityId');
  });
});

function adminSummaryRow(): AdminSummaryRow {
  return {
    id: 'hotel-1',
    slug: 'sea-hotel',
    status: 'PENDING',
    titleEn: 'Sea Hotel',
    titleAr: 'فندق البحر',
    coverImage: null,
    city: { id: 'city-1', nameEn: 'Doha', nameAr: 'الدوحة', countryId: 'country-1', country: { currencyCode: 'QAR' } },
    pricePerPerson: dec('540.5'),
    createdAt: new Date('2027-01-01T08:00:00.000Z'),
    hotelRoomTypes: [{ status: 'ACTIVE' }, { status: 'PENDING' }, { status: 'PENDING' }, { status: 'BLOCKED' }],
    hotelDetails: {
      starRating: 4,
      commissionPct: dec('10'),
      area: { id: 'area-1', nameEn: 'The Pearl', nameAr: 'اللؤلؤة' },
    },
    vendor: { id: 'vendor-1', businessNameEn: 'Sea Hotels', businessNameAr: 'فنادق البحر', slug: 'sea-hotels' },
  };
}

describe('hotel list rows', () => {
  it('count the room types and the ones that wait for an admin', () => {
    expect(toVendorHotelSummary(adminSummaryRow())).toEqual({
      id: 'hotel-1',
      slug: 'sea-hotel',
      status: 'PENDING',
      titleEn: 'Sea Hotel',
      titleAr: 'فندق البحر',
      coverImage: null,
      city: { id: 'city-1', nameEn: 'Doha', nameAr: 'الدوحة' },
      area: { id: 'area-1', nameEn: 'The Pearl', nameAr: 'اللؤلؤة' },
      starRating: 4,
      roomTypeCount: 4,
      pendingRoomTypes: 2,
      fromPrice: '540.50',
      currency: 'QAR',
      createdAt: '2027-01-01T08:00:00.000Z',
    });
  });

  it('show 0.00 and no area for a new hotel', () => {
    const row = { ...adminSummaryRow(), pricePerPerson: dec('0'), hotelRoomTypes: [], hotelDetails: null };
    const summary = toVendorHotelSummary(row);
    expect(summary.fromPrice).toBe('0.00');
    expect(summary.area).toBeNull();
    expect(summary.starRating).toBeNull();
    expect(summary.roomTypeCount).toBe(0);
    expect(summary.pendingRoomTypes).toBe(0);
  });

  it('add the vendor and the commission for an admin', () => {
    const summary = toAdminHotelSummary(adminSummaryRow());
    expect(summary.commissionPct).toBe('10.00');
    expect(summary.vendor).toEqual({
      id: 'vendor-1',
      businessNameEn: 'Sea Hotels',
      businessNameAr: 'فنادق البحر',
      slug: 'sea-hotels',
    });
  });
});

describe('money', () => {
  it('writes two decimals, without rounding surprises', () => {
    expect(money(450)).toBe('450.00');
    expect(money('450.5')).toBe('450.50');
    expect(money(dec('1000000'))).toBe('1000000.00');
    expect(money(0.1 + 0.2)).toBe('0.30');
    expect(money(0)).toBe('0.00');
  });
});

describe('toDatePrice', () => {
  it('gives the date as YYYY-MM-DD and prices as text', () => {
    const view = toDatePrice({
      id: 'dp-1',
      date: new Date('2027-04-01T00:00:00.000Z'),
      refundablePrice: dec('700'),
      nonRefundablePrice: null,
      minNights: 3,
    });
    expect(view).toEqual({ date: '2027-04-01', refundablePrice: '700.00', nonRefundablePrice: null, minNights: 3 });
  });
});

describe('toRoomBlock', () => {
  it('gives both dates as YYYY-MM-DD', () => {
    const view = toRoomBlock({
      id: 'block-1',
      startDate: new Date('2027-04-01T00:00:00.000Z'),
      endDate: new Date('2027-04-03T00:00:00.000Z'),
      rooms: null,
      note: 'Painting',
      createdAt: new Date('2027-03-10T07:00:00.000Z'),
    });
    expect(view).toEqual({
      id: 'block-1',
      startDate: '2027-04-01',
      endDate: '2027-04-03',
      rooms: null,
      note: 'Painting',
      createdAt: '2027-03-10T07:00:00.000Z',
    });
  });
});

describe('toArea', () => {
  const row = { id: 'area-1', cityId: 'city-1', nameEn: 'The Pearl', nameAr: 'اللؤلؤة', sortOrder: 2 };

  it('has the hotel count only when one is given (admin)', () => {
    expect(toArea(row, 3)).toEqual({ ...row, hotelCount: 3 });
    expect(toArea(row, 0)).toEqual({ ...row, hotelCount: 0 });
  });

  it('has no hotelCount key for a vendor', () => {
    expect(Object.keys(toArea(row))).not.toContain('hotelCount');
  });

  it('does not pass extra columns through', () => {
    const withCount = { ...row, _count: { hotels: 3 }, createdAt: new Date() };
    expect(toArea(withCount)).toEqual(row);
  });
});
