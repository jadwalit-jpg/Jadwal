/**
 * The request bodies of the hotel endpoints, checked the way the running app
 * checks them: unknown fields are refused, text numbers in a query are read
 * as numbers.
 *
 * The first block is the important one. A vendor must not be able to set the
 * star class or the commission, so the vendor body does not declare them.
 */

import { ArgumentMetadata, BadRequestException, Type, ValidationPipe } from '@nestjs/common';
import { getMetadataStorage } from 'class-validator';
import { UpdatePlatformSettingsDto } from '../admin/dto/platform-settings.dto';
import {
  AdminHotelsQueryDto,
  AdminHotelStatusDto,
  AdminStatusDto,
  CreateHotelDto,
  UpdateHotelCommissionDto,
} from './dto/admin-hotel.dto';
import { AreasQueryDto, CreateAreaDto, UpdateAreaDto } from './dto/area.dto';
import { CreateRoomBlockDto, DatePricesQueryDto, RoomBlocksQueryDto, SetDatePricesDto } from './dto/calendar.dto';
import { AdminUpdateHotelDetailsDto, UpdateHotelDetailsDto } from './dto/hotel-details.dto';
import {
  CreateRoomTypeDto,
  RoomTypeOrderDto,
  UpdateRoomTypeDto,
  VendorRoomTypeStatusDto,
} from './dto/room-type.dto';
import { isHotelImageUrl, isTwoDecimalNumber } from './dto/validators';
import {
  HOTEL_AMENITIES,
  HOTEL_BED_TYPES,
  HOTEL_LIMITS,
  HOTEL_REFUSAL_REASON_MAX,
  ROOM_REFUSAL_REASON_MAX,
} from './hotel-constants';

// The same options as main.ts.
const pipe = new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true });

function read<T>(dto: Type<T>, value: unknown, type: ArgumentMetadata['type'] = 'body'): Promise<T> {
  return pipe.transform(value, { type, metatype: dto });
}

/** The messages a body is refused with. Empty when it is accepted. */
async function problems(dto: Type<unknown>, value: unknown, type: ArgumentMetadata['type'] = 'body'): Promise<string[]> {
  try {
    await read(dto, value, type);
    return [];
  } catch (error) {
    if (!(error instanceof BadRequestException)) throw error;
    const body = error.getResponse() as { message: string | string[] };
    return Array.isArray(body.message) ? body.message : [body.message];
  }
}

async function expectAccepted(dto: Type<unknown>, value: unknown): Promise<void> {
  expect(await problems(dto, value)).toEqual([]);
}

async function expectRefused(dto: Type<unknown>, value: unknown, about: string): Promise<void> {
  const messages = await problems(dto, value);
  expect(messages.join(' | ')).toContain(about);
}

/** Every property a body class declares a rule for, own and inherited. */
function declaredFields(dto: Type<unknown>): string[] {
  const rules = getMetadataStorage().getTargetValidationMetadatas(dto, '', false, false);
  return [...new Set(rules.map((rule) => rule.propertyName))];
}

/** An id in UUID shape. Built from parts: it is not a secret, only a shape. */
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

const PHOTO = 'https://cdn.example.com/hotels/pool.webp';

// ─── Vendor: no star class, no commission ────────────────────────────────────

describe('UpdateHotelDetailsDto (PATCH /vendor/hotels/:id)', () => {
  const full = {
    titleEn: 'Sea Hotel & Spa',
    titleAr: 'فندق البحر',
    descriptionEn: 'A quiet hotel by the sea.',
    descriptionAr: 'فندق هادئ على البحر.',
    cityId: uuid(1),
    areaId: uuid(2),
    locationAddress: 'Street 1, Doha',
    locationLat: 25.3,
    locationLng: 51.5,
    coverImage: PHOTO,
    gallery: [PHOTO, '/uploads/room.webp'],
    checkInTime: '15:00',
    checkOutTime: '12:00',
    amenities: ['WIFI', 'POOL'],
    kidsFreeUnderAge: 6,
    freeKidsDontCount: true,
    extraBedPrice: 150,
    breakfastPrice: 60.5,
    freeCancelHours: 48,
  };

  it('accepts every field a vendor may send', async () => {
    await expectAccepted(UpdateHotelDetailsDto, full);
  });

  it('accepts an empty body', async () => {
    await expectAccepted(UpdateHotelDetailsDto, {});
  });

  it('does not declare starRating', () => {
    expect(declaredFields(UpdateHotelDetailsDto)).not.toContain('starRating');
  });

  it('does not declare commissionPct', () => {
    expect(declaredFields(UpdateHotelDetailsDto)).not.toContain('commissionPct');
  });

  it('declares exactly the fields of the hotel details form', () => {
    expect(declaredFields(UpdateHotelDetailsDto).sort()).toEqual(Object.keys(full).sort());
  });

  it('refuses starRating from a vendor', async () => {
    await expectRefused(UpdateHotelDetailsDto, { titleEn: 'Sea Hotel', starRating: 5 }, 'property starRating should not exist');
    await expectRefused(UpdateHotelDetailsDto, { starRating: null }, 'property starRating should not exist');
  });

  it('refuses commissionPct from a vendor', async () => {
    await expectRefused(UpdateHotelDetailsDto, { commissionPct: 1 }, 'property commissionPct should not exist');
    await expectRefused(UpdateHotelDetailsDto, { commissionPct: null }, 'property commissionPct should not exist');
  });

  it('refuses the columns the server keeps and the ones only an admin sets', async () => {
    for (const key of ['status', 'slug', 'pricePerPerson', 'capacity', 'listingType', 'vendorId', 'categoryId', 'isFeatured']) {
      await expectRefused(UpdateHotelDetailsDto, { [key]: 1 }, `property ${key} should not exist`);
    }
  });

  it('refuses null where null has no meaning', async () => {
    for (const key of ['titleEn', 'titleAr', 'descriptionEn', 'cityId', 'locationAddress', 'gallery', 'amenities', 'freeCancelHours', 'kidsFreeUnderAge', 'freeKidsDontCount', 'checkInTime']) {
      expect(await problems(UpdateHotelDetailsDto, { [key]: null })).not.toEqual([]);
    }
  });

  it('accepts null where it clears a value', async () => {
    await expectAccepted(UpdateHotelDetailsDto, {
      areaId: null,
      coverImage: null,
      extraBedPrice: null,
      breakfastPrice: null,
    });
  });

  it('needs a real title but lets a description be empty', async () => {
    await expectRefused(UpdateHotelDetailsDto, { titleEn: '' }, 'titleEn');
    await expectRefused(UpdateHotelDetailsDto, { titleEn: '<b>Sea</b>' }, 'Title may only contain');
    await expectRefused(UpdateHotelDetailsDto, { titleAr: 'x'.repeat(201) }, 'titleAr');
    await expectAccepted(UpdateHotelDetailsDto, { descriptionEn: '', descriptionAr: '', locationAddress: '' });
    await expectRefused(UpdateHotelDetailsDto, { descriptionEn: 'x'.repeat(5001) }, 'descriptionEn');
    await expectRefused(UpdateHotelDetailsDto, { locationAddress: 'x'.repeat(501) }, 'locationAddress');
  });

  it('checks ids and the map position', async () => {
    await expectRefused(UpdateHotelDetailsDto, { cityId: 'doha' }, 'cityId');
    await expectRefused(UpdateHotelDetailsDto, { areaId: 'pearl' }, 'areaId');
    await expectRefused(UpdateHotelDetailsDto, { locationLat: 90.1 }, 'locationLat');
    await expectRefused(UpdateHotelDetailsDto, { locationLng: -180.1 }, 'locationLng');
    await expectRefused(UpdateHotelDetailsDto, { locationLat: '25.3' }, 'locationLat');
  });

  it('checks photo addresses', async () => {
    await expectAccepted(UpdateHotelDetailsDto, { coverImage: '/uploads/a.webp', gallery: [] });
    await expectRefused(UpdateHotelDetailsDto, { coverImage: 'not an address' }, 'coverImage');
    await expectRefused(UpdateHotelDetailsDto, { coverImage: 'javascript:alert(1)' }, 'coverImage');
    await expectRefused(UpdateHotelDetailsDto, { gallery: [PHOTO, 'data:image/png;base64,AAAA'] }, 'gallery');
    await expectRefused(UpdateHotelDetailsDto, { gallery: PHOTO }, 'gallery');
    await expectRefused(UpdateHotelDetailsDto, { gallery: [42] }, 'gallery');
  });

  it('keeps a photo that is sent twice once, the first time it appears', async () => {
    const photo = (n: number) => `/uploads/${n}.webp`;
    const body = await read(UpdateHotelDetailsDto, { gallery: [photo(1), photo(2), photo(1), photo(3), photo(2)] });
    expect(body.gallery).toEqual([photo(1), photo(2), photo(3)]);

    // A repeat is not counted against the size of the request.
    const fifty = Array.from({ length: 50 }, (_, n) => photo(n));
    await expectAccepted(UpdateHotelDetailsDto, { gallery: [...fifty, ...fifty] });
    await expectRefused(UpdateHotelDetailsDto, { gallery: [...fifty, photo(50)] }, 'gallery');
    // What is not a list is still refused, not turned into one.
    await expectRefused(UpdateHotelDetailsDto, { gallery: null }, 'gallery');
  });

  it('checks the times', async () => {
    await expectAccepted(UpdateHotelDetailsDto, { checkInTime: '00:00', checkOutTime: '23:59' });
    for (const time of ['24:00', '9:00', '12:60', '12', 'noon']) {
      await expectRefused(UpdateHotelDetailsDto, { checkInTime: time }, 'checkInTime');
    }
  });

  it('takes amenities only from the fixed list, each once', async () => {
    await expectAccepted(UpdateHotelDetailsDto, { amenities: [...HOTEL_AMENITIES] });
    await expectAccepted(UpdateHotelDetailsDto, { amenities: [] });
    await expectRefused(UpdateHotelDetailsDto, { amenities: ['WIFI', 'HELIPAD'] }, 'amenities');
    await expectRefused(UpdateHotelDetailsDto, { amenities: ['WIFI', 'WIFI'] }, 'amenities');
    await expectRefused(UpdateHotelDetailsDto, { amenities: 'WIFI' }, 'amenities');
  });

  it('checks the kids policy and the free-cancellation hours', async () => {
    await expectAccepted(UpdateHotelDetailsDto, { kidsFreeUnderAge: 0, freeCancelHours: 0 });
    await expectAccepted(UpdateHotelDetailsDto, {
      kidsFreeUnderAge: HOTEL_LIMITS.kidsFreeUnderAgeMax,
      freeCancelHours: HOTEL_LIMITS.freeCancelHoursMax,
    });
    await expectRefused(UpdateHotelDetailsDto, { kidsFreeUnderAge: 18 }, 'kidsFreeUnderAge');
    await expectRefused(UpdateHotelDetailsDto, { kidsFreeUnderAge: -1 }, 'kidsFreeUnderAge');
    await expectRefused(UpdateHotelDetailsDto, { kidsFreeUnderAge: 2.5 }, 'kidsFreeUnderAge');
    await expectRefused(UpdateHotelDetailsDto, { freeCancelHours: 2161 }, 'freeCancelHours');
    await expectRefused(UpdateHotelDetailsDto, { freeCancelHours: 1.5 }, 'freeCancelHours');
    await expectRefused(UpdateHotelDetailsDto, { freeKidsDontCount: 'yes' }, 'freeKidsDontCount');
  });

  it('checks the extra bed and breakfast prices', async () => {
    await expectAccepted(UpdateHotelDetailsDto, { extraBedPrice: 0.01, breakfastPrice: HOTEL_LIMITS.maxPricePerNight });
    for (const key of ['extraBedPrice', 'breakfastPrice']) {
      await expectRefused(UpdateHotelDetailsDto, { [key]: 0 }, key);
      await expectRefused(UpdateHotelDetailsDto, { [key]: -5 }, key);
      await expectRefused(UpdateHotelDetailsDto, { [key]: 10.999 }, key);
      await expectRefused(UpdateHotelDetailsDto, { [key]: HOTEL_LIMITS.maxPricePerNight + 1 }, key);
      await expectRefused(UpdateHotelDetailsDto, { [key]: '150' }, key);
    }
  });
});

// ─── Admin ───────────────────────────────────────────────────────────────────

describe('AdminUpdateHotelDetailsDto (PATCH /admin/hotels/:id)', () => {
  it('adds the star class to the vendor fields', async () => {
    const fields = declaredFields(AdminUpdateHotelDetailsDto);
    expect(fields).toContain('starRating');
    expect(fields).toContain('titleEn');
    for (const starRating of [1, 5, null]) {
      await expectAccepted(AdminUpdateHotelDetailsDto, { titleEn: 'Sea Hotel', starRating });
    }
  });

  it('checks the star class', async () => {
    for (const starRating of [0, 6, 3.5, '4']) {
      await expectRefused(AdminUpdateHotelDetailsDto, { starRating }, 'starRating');
    }
  });

  it('does not take the commission: that has its own route', async () => {
    expect(declaredFields(AdminUpdateHotelDetailsDto)).not.toContain('commissionPct');
    await expectRefused(AdminUpdateHotelDetailsDto, { commissionPct: 10 }, 'property commissionPct should not exist');
  });
});

describe('UpdateHotelCommissionDto (PATCH /admin/hotels/:id/commission)', () => {
  it('accepts a percentage or null', async () => {
    for (const commissionPct of [0, 12.5, 100, null]) {
      await expectAccepted(UpdateHotelCommissionDto, { commissionPct });
    }
  });

  it('needs the key', async () => {
    await expectRefused(UpdateHotelCommissionDto, {}, 'commissionPct');
  });

  it('refuses a value out of range or with more than two decimals', async () => {
    for (const commissionPct of [-0.01, 100.01, 12.345, '10']) {
      await expectRefused(UpdateHotelCommissionDto, { commissionPct }, 'commissionPct');
    }
  });
});

describe('CreateHotelDto (POST /admin/hotels)', () => {
  const body = { vendorId: uuid(1), titleEn: 'Sea Hotel', titleAr: 'فندق البحر', cityId: uuid(2) };

  it('needs the vendor, both names and the city', async () => {
    await expectAccepted(CreateHotelDto, body);
    for (const key of Object.keys(body)) {
      const { [key as keyof typeof body]: _left, ...rest } = body;
      await expectRefused(CreateHotelDto, rest, key);
    }
  });

  it('takes the area, the star class and the commission', async () => {
    await expectAccepted(CreateHotelDto, { ...body, areaId: uuid(3), starRating: 5, commissionPct: 12.5 });
    await expectAccepted(CreateHotelDto, { ...body, areaId: null, starRating: null, commissionPct: null });
    await expectRefused(CreateHotelDto, { ...body, starRating: 6 }, 'starRating');
    await expectRefused(CreateHotelDto, { ...body, commissionPct: 101 }, 'commissionPct');
    await expectRefused(CreateHotelDto, { ...body, commissionPct: 1.234 }, 'commissionPct');
  });

  it('refuses anything else, the slug and the status included', async () => {
    for (const key of ['slug', 'status', 'descriptionEn', 'pricePerPerson', 'capacity']) {
      await expectRefused(CreateHotelDto, { ...body, [key]: 'x' }, `property ${key} should not exist`);
    }
  });
});

describe('AdminHotelStatusDto and AdminStatusDto (hotel and room type status)', () => {
  it('accept the three decisions', async () => {
    for (const dto of [AdminHotelStatusDto, AdminStatusDto]) {
      for (const status of ['ACTIVE', 'INACTIVE', 'BLOCKED']) {
        await expectAccepted(dto, { status, reason: 'The photos are not of this hotel.' });
      }
      await expectAccepted(dto, { status: 'ACTIVE' });
    }
  });

  it('refuse PENDING, other words and no status', async () => {
    for (const dto of [AdminHotelStatusDto, AdminStatusDto]) {
      await expectRefused(dto, { status: 'PENDING' }, 'status');
      await expectRefused(dto, { status: 'DELETED' }, 'status');
      await expectRefused(dto, {}, 'status');
    }
  });

  it('take a reason of up to 300 characters for a hotel', async () => {
    // With the hotel's name it must fit in one notification of 500 characters.
    expect(HOTEL_REFUSAL_REASON_MAX).toBe(300);
    await expectAccepted(AdminHotelStatusDto, { status: 'BLOCKED', reason: 'x'.repeat(300) });
    await expectRefused(AdminHotelStatusDto, { status: 'BLOCKED', reason: 'x'.repeat(301) }, 'reason');
    await expectRefused(AdminHotelStatusDto, { status: 'INACTIVE', reason: 'x'.repeat(301) }, 'reason');
  });

  it('take a reason of up to 500 characters for a room type', async () => {
    expect(ROOM_REFUSAL_REASON_MAX).toBe(500);
    await expectAccepted(AdminStatusDto, { status: 'BLOCKED', reason: 'x'.repeat(500) });
    await expectRefused(AdminStatusDto, { status: 'BLOCKED', reason: 'x'.repeat(501) }, 'reason');
  });
});

describe('AdminHotelsQueryDto (GET /admin/hotels)', () => {
  it('reads the page and the limit as numbers', async () => {
    const query = await read(AdminHotelsQueryDto, { page: '3', limit: '50' }, 'query');
    expect(query.page).toBe(3);
    expect(query.limit).toBe(50);
  });

  it('starts at page 1 with 20 rows', async () => {
    const query = await read(AdminHotelsQueryDto, {}, 'query');
    expect(query.page).toBe(1);
    expect(query.limit).toBe(20);
  });

  it('checks the limit, the status and the vendor id', async () => {
    expect(await problems(AdminHotelsQueryDto, { limit: '101' }, 'query')).not.toEqual([]);
    expect(await problems(AdminHotelsQueryDto, { page: '0' }, 'query')).not.toEqual([]);
    expect(await problems(AdminHotelsQueryDto, { page: '1.5' }, 'query')).not.toEqual([]);
    expect(await problems(AdminHotelsQueryDto, { status: 'DELETED' }, 'query')).not.toEqual([]);
    expect(await problems(AdminHotelsQueryDto, { vendorId: 'abc' }, 'query')).not.toEqual([]);
    expect(await problems(AdminHotelsQueryDto, { search: 'x'.repeat(201) }, 'query')).not.toEqual([]);
    expect(
      await problems(AdminHotelsQueryDto, { status: 'PENDING', vendorId: uuid(1), search: 'sea' }, 'query'),
    ).toEqual([]);
  });
});

describe('AdminHotelsQueryDto: a page far past the end', () => {
  it('accepts page 100000 and refuses the next one', async () => {
    expect(await problems(AdminHotelsQueryDto, { page: '100000' }, 'query')).toEqual([]);
    expect(await problems(AdminHotelsQueryDto, { page: '100001' }, 'query')).not.toEqual([]);
  });

  it('refuses a page so large that the database could not skip to it', async () => {
    // Before the limit this number reached the database and the answer was a 500.
    for (const page of ['9999999999999999999999', '1e30', 'Infinity']) {
      const messages = await problems(AdminHotelsQueryDto, { page }, 'query');
      expect(messages.join(' | ')).toContain('page');
    }
  });
});

// ─── Room types ──────────────────────────────────────────────────────────────

describe('CreateRoomTypeDto', () => {
  const body = {
    nameEn: 'Deluxe King',
    nameAr: 'غرفة ديلوكس',
    bedType: 'KING',
    baseAdults: 2,
    maxAdults: 3,
    totalRooms: 12,
  };

  it('needs the names, the bed type, the adults and the number of rooms', async () => {
    await expectAccepted(CreateRoomTypeDto, body);
    for (const key of Object.keys(body)) {
      const { [key as keyof typeof body]: _left, ...rest } = body;
      await expectRefused(CreateRoomTypeDto, rest, key);
    }
  });

  it('accepts the whole form', async () => {
    await expectAccepted(CreateRoomTypeDto, {
      ...body,
      descriptionEn: 'Sea view.',
      descriptionAr: '',
      photos: [PHOTO],
      sizeSqm: 42,
      maxKids: 2,
      maxExtraBeds: 1,
      minNights: 2,
      rates: {
        refundable: { pricePerNight: 650, isActive: true },
        nonRefundable: { pricePerNight: 540.5, isActive: false },
      },
    });
  });

  it('takes the bed type only from the fixed list', async () => {
    for (const bedType of HOTEL_BED_TYPES) await expectAccepted(CreateRoomTypeDto, { ...body, bedType });
    await expectRefused(CreateRoomTypeDto, { ...body, bedType: 'WATERBED' }, 'bedType');
  });

  it('checks every number against its limit', async () => {
    const limits: [string, number, number][] = [
      ['baseAdults', 1, HOTEL_LIMITS.maxAdultsPerRoom],
      ['maxAdults', 1, HOTEL_LIMITS.maxAdultsPerRoom],
      ['maxKids', 0, HOTEL_LIMITS.maxKidsPerRoom],
      ['maxExtraBeds', 0, HOTEL_LIMITS.maxExtraBedsPerRoom],
      ['totalRooms', 1, HOTEL_LIMITS.maxRoomsPerType],
      ['minNights', 1, HOTEL_LIMITS.maxMinNights],
      ['sizeSqm', 1, 10000],
    ];
    for (const [key, min, max] of limits) {
      expect(await problems(CreateRoomTypeDto, { ...body, [key]: min })).toEqual([]);
      expect(await problems(CreateRoomTypeDto, { ...body, [key]: max })).toEqual([]);
      await expectRefused(CreateRoomTypeDto, { ...body, [key]: min - 1 }, key);
      await expectRefused(CreateRoomTypeDto, { ...body, [key]: max + 1 }, key);
      await expectRefused(CreateRoomTypeDto, { ...body, [key]: min + 0.5 }, key);
    }
  });

  it('checks the texts and the photos', async () => {
    await expectRefused(CreateRoomTypeDto, { ...body, nameEn: '' }, 'nameEn');
    await expectRefused(CreateRoomTypeDto, { ...body, nameAr: 'x'.repeat(HOTEL_LIMITS.nameMax + 1) }, 'nameAr');
    await expectRefused(
      CreateRoomTypeDto,
      { ...body, descriptionEn: 'x'.repeat(HOTEL_LIMITS.roomDescriptionMax + 1) },
      'descriptionEn',
    );
    const photos = Array.from({ length: HOTEL_LIMITS.maxPhotos + 1 }, (_, i) => `/p${i}.webp`);
    await expectAccepted(CreateRoomTypeDto, { ...body, photos: photos.slice(1) });
    await expectRefused(CreateRoomTypeDto, { ...body, photos }, 'photos');
    await expectRefused(CreateRoomTypeDto, { ...body, photos: ['pool'] }, 'photos');
  });

  it('checks each rate', async () => {
    const withRate = (rate: unknown) => ({ ...body, rates: { refundable: rate } });
    await expectAccepted(CreateRoomTypeDto, withRate({ pricePerNight: HOTEL_LIMITS.maxPricePerNight, isActive: true }));
    await expectRefused(CreateRoomTypeDto, withRate({ pricePerNight: 0, isActive: true }), 'pricePerNight');
    await expectRefused(CreateRoomTypeDto, withRate({ pricePerNight: -10, isActive: true }), 'pricePerNight');
    await expectRefused(CreateRoomTypeDto, withRate({ pricePerNight: 99.999, isActive: true }), 'pricePerNight');
    await expectRefused(
      CreateRoomTypeDto,
      withRate({ pricePerNight: HOTEL_LIMITS.maxPricePerNight + 1, isActive: true }),
      'pricePerNight',
    );
    await expectRefused(CreateRoomTypeDto, withRate({ pricePerNight: '650', isActive: true }), 'pricePerNight');
    await expectRefused(CreateRoomTypeDto, withRate({ pricePerNight: 650 }), 'isActive');
    await expectRefused(CreateRoomTypeDto, withRate({ pricePerNight: 650, isActive: true, kind: 'REFUNDABLE' }), 'kind');
    await expectRefused(CreateRoomTypeDto, withRate(null), 'refundable');
    // JSON writes this price as 1e-7. It must be refused, not end in a 500.
    await expectRefused(CreateRoomTypeDto, withRate({ pricePerNight: 1e-7, isActive: true }), 'pricePerNight');
  });

  it('refuses a list in place of the rates or of one rate', async () => {
    const rate = { pricePerNight: 650, isActive: true };
    await expectRefused(CreateRoomTypeDto, { ...body, rates: [] }, 'rates must be an object');
    await expectRefused(CreateRoomTypeDto, { ...body, rates: [{ refundable: rate }] }, 'rates must be an object');
    await expectRefused(CreateRoomTypeDto, { ...body, rates: { refundable: [] } }, 'refundable must be an object');
    await expectRefused(CreateRoomTypeDto, { ...body, rates: { nonRefundable: [rate] } }, 'nonRefundable must be an object');
    await expectRefused(UpdateRoomTypeDto, { rates: [] }, 'rates must be an object');
    await expectRefused(UpdateRoomTypeDto, { rates: { refundable: [rate] } }, 'refundable must be an object');
  });

  it('knows only the two rates', async () => {
    await expectRefused(
      CreateRoomTypeDto,
      { ...body, rates: { weekend: { pricePerNight: 650, isActive: true } } },
      'weekend',
    );
  });

  it('refuses the status and the other values the server keeps', async () => {
    for (const key of ['status', 'statusReason', 'approvedAt', 'sortOrder', 'deletedAt', 'activityId']) {
      await expectRefused(CreateRoomTypeDto, { ...body, [key]: 'x' }, `property ${key} should not exist`);
    }
  });
});

describe('room type photos', () => {
  const photo = (n: number) => `/uploads/room-${n}.webp`;
  const create = { nameEn: 'Family Suite', nameAr: 'جناح عائلي', bedType: 'MIXED', baseAdults: 2, maxAdults: 2, totalRooms: 6 };

  it('keep a photo that is sent twice once, on a new room type and on an edit', async () => {
    const sent = [photo(1), photo(2), photo(1)];
    expect((await read(CreateRoomTypeDto, { ...create, photos: sent })).photos).toEqual([photo(1), photo(2)]);
    expect((await read(UpdateRoomTypeDto, { photos: sent })).photos).toEqual([photo(1), photo(2)]);
  });

  it('count the photos after the repeats are dropped', async () => {
    const full = Array.from({ length: HOTEL_LIMITS.maxPhotos }, (_, n) => photo(n));
    await expectAccepted(UpdateRoomTypeDto, { photos: [...full, photo(0)] });
    await expectAccepted(CreateRoomTypeDto, { ...create, photos: [...full, ...full] });
    await expectRefused(UpdateRoomTypeDto, { photos: [...full, photo(HOTEL_LIMITS.maxPhotos)] }, 'photos');
  });
});

describe('UpdateRoomTypeDto', () => {
  it('lets every field be left out', async () => {
    await expectAccepted(UpdateRoomTypeDto, {});
    await expectAccepted(UpdateRoomTypeDto, { totalRooms: 8 });
    await expectAccepted(UpdateRoomTypeDto, { rates: { nonRefundable: { pricePerNight: 400, isActive: true } } });
  });

  it('accepts null only for the room size', async () => {
    await expectAccepted(UpdateRoomTypeDto, { sizeSqm: null });
    for (const key of ['nameEn', 'bedType', 'baseAdults', 'maxKids', 'totalRooms', 'minNights', 'photos', 'rates']) {
      expect(await problems(UpdateRoomTypeDto, { [key]: null })).not.toEqual([]);
    }
  });

  it('uses the same limits as a new room type', async () => {
    await expectRefused(UpdateRoomTypeDto, { maxAdults: HOTEL_LIMITS.maxAdultsPerRoom + 1 }, 'maxAdults');
    await expectRefused(UpdateRoomTypeDto, { bedType: 'SOFA' }, 'bedType');
    await expectRefused(UpdateRoomTypeDto, { status: 'ACTIVE' }, 'property status should not exist');
  });
});

describe('RoomTypeOrderDto', () => {
  it('takes a list of ids', async () => {
    await expectAccepted(RoomTypeOrderDto, { ids: [uuid(1), uuid(2)] });
    await expectAccepted(RoomTypeOrderDto, { ids: [] });
    await expectRefused(RoomTypeOrderDto, { ids: [uuid(1), 'second'] }, 'ids');
    await expectRefused(RoomTypeOrderDto, { ids: uuid(1) }, 'ids');
    await expectRefused(RoomTypeOrderDto, {}, 'ids');
  });
});

describe('VendorRoomTypeStatusDto', () => {
  it('lets a vendor pause and resume only', async () => {
    await expectAccepted(VendorRoomTypeStatusDto, { status: 'ACTIVE' });
    await expectAccepted(VendorRoomTypeStatusDto, { status: 'INACTIVE' });
    await expectRefused(VendorRoomTypeStatusDto, { status: 'BLOCKED' }, 'status');
    await expectRefused(VendorRoomTypeStatusDto, { status: 'PENDING' }, 'status');
    await expectRefused(VendorRoomTypeStatusDto, { status: 'ACTIVE', reason: 'x' }, 'property reason should not exist');
  });
});

// ─── Calendar ────────────────────────────────────────────────────────────────

describe('SetDatePricesDto', () => {
  it('accepts dates with any of the three values', async () => {
    await expectAccepted(SetDatePricesDto, { dates: ['2027-04-01'], refundablePrice: 700 });
    await expectAccepted(SetDatePricesDto, {
      dates: ['2027-04-01', '2027-04-02'],
      refundablePrice: null,
      nonRefundablePrice: 450.25,
      minNights: 3,
    });
    await expectAccepted(SetDatePricesDto, { dates: ['2027-04-01'], minNights: null });
  });

  it('needs between one date and the limit, each once', async () => {
    await expectRefused(SetDatePricesDto, { dates: [], minNights: 2 }, 'dates');
    await expectRefused(SetDatePricesDto, { minNights: 2 }, 'dates');
    await expectRefused(SetDatePricesDto, { dates: ['2027-04-01', '2027-04-01'], minNights: 2 }, 'dates');
    const many = Array.from({ length: HOTEL_LIMITS.maxDatesPerRequest + 1 }, (_, i) =>
      new Date(Date.UTC(2027, 0, 1 + i)).toISOString().slice(0, 10),
    );
    await expectAccepted(SetDatePricesDto, { dates: many.slice(1), minNights: 2 });
    await expectRefused(SetDatePricesDto, { dates: many, minNights: 2 }, 'dates');
  });

  it('needs dates written YYYY-MM-DD', async () => {
    for (const date of ['01-04-2027', '2027-4-1', '2027-04-01T00:00:00Z', 20270401]) {
      await expectRefused(SetDatePricesDto, { dates: [date], minNights: 2 }, 'Dates must look like');
    }
  });

  it('checks prices like rate prices and the minimum stay', async () => {
    const dates = ['2027-04-01'];
    for (const key of ['refundablePrice', 'nonRefundablePrice']) {
      await expectRefused(SetDatePricesDto, { dates, [key]: 0 }, key);
      await expectRefused(SetDatePricesDto, { dates, [key]: 10.001 }, key);
      await expectRefused(SetDatePricesDto, { dates, [key]: HOTEL_LIMITS.maxPricePerNight + 1 }, key);
    }
    await expectRefused(SetDatePricesDto, { dates, minNights: 0 }, 'minNights');
    await expectRefused(SetDatePricesDto, { dates, minNights: HOTEL_LIMITS.maxMinNights + 1 }, 'minNights');
    await expectRefused(SetDatePricesDto, { dates, minNights: 1.5 }, 'minNights');
  });
});

describe('DatePricesQueryDto and RoomBlocksQueryDto', () => {
  it('need both dates for prices', async () => {
    expect(await problems(DatePricesQueryDto, { from: '2027-04-01', to: '2027-04-30' }, 'query')).toEqual([]);
    expect(await problems(DatePricesQueryDto, { from: '2027-04-01' }, 'query')).not.toEqual([]);
    expect(await problems(DatePricesQueryDto, { to: '2027-04-30' }, 'query')).not.toEqual([]);
    expect(await problems(DatePricesQueryDto, { from: 'april', to: '2027-04-30' }, 'query')).not.toEqual([]);
  });

  it('let the dates be left out for blocks', async () => {
    expect(await problems(RoomBlocksQueryDto, {}, 'query')).toEqual([]);
    expect(await problems(RoomBlocksQueryDto, { from: '2027-04-01', to: '2027-04-30' }, 'query')).toEqual([]);
    expect(await problems(RoomBlocksQueryDto, { from: '1 April' }, 'query')).not.toEqual([]);
  });
});

describe('CreateRoomBlockDto', () => {
  const body = { startDate: '2027-04-01', endDate: '2027-04-03' };

  it('closes all rooms or a number of rooms', async () => {
    await expectAccepted(CreateRoomBlockDto, body);
    await expectAccepted(CreateRoomBlockDto, { ...body, rooms: null });
    await expectAccepted(CreateRoomBlockDto, { ...body, rooms: 3, note: 'Painting the third floor' });
  });

  it('checks the dates, the rooms and the note', async () => {
    await expectRefused(CreateRoomBlockDto, { startDate: '2027-04-01' }, 'endDate');
    await expectRefused(CreateRoomBlockDto, { ...body, startDate: '1/4/2027' }, 'Dates must look like');
    await expectRefused(CreateRoomBlockDto, { ...body, rooms: 0 }, 'rooms');
    await expectRefused(CreateRoomBlockDto, { ...body, rooms: 1.5 }, 'rooms');
    await expectRefused(CreateRoomBlockDto, { ...body, note: 'x'.repeat(201) }, 'note');
    await expectRefused(CreateRoomBlockDto, { ...body, note: null }, 'note');
  });
});

// ─── Areas and the Stays switch ──────────────────────────────────────────────

describe('area bodies', () => {
  it('need a city and both names to add an area', async () => {
    const body = { cityId: uuid(1), nameEn: 'The Pearl', nameAr: 'اللؤلؤة' };
    await expectAccepted(CreateAreaDto, body);
    await expectAccepted(CreateAreaDto, { ...body, sortOrder: 3 });
    await expectRefused(CreateAreaDto, { ...body, cityId: 'doha' }, 'cityId');
    await expectRefused(CreateAreaDto, { ...body, nameEn: '' }, 'nameEn');
    await expectRefused(CreateAreaDto, { ...body, nameEn: 'x'.repeat(HOTEL_LIMITS.areaNameMax + 1) }, 'nameEn');
    await expectRefused(CreateAreaDto, { ...body, nameAr: '<i>x</i>' }, 'Name may only contain');
    await expectRefused(CreateAreaDto, { ...body, sortOrder: -1 }, 'sortOrder');
  });

  it('let an area be renamed or moved in the list, but not moved to another city', async () => {
    await expectAccepted(UpdateAreaDto, {});
    await expectAccepted(UpdateAreaDto, { nameEn: 'West Bay', sortOrder: 0 });
    await expectRefused(UpdateAreaDto, { nameEn: null }, 'nameEn');
    await expectRefused(UpdateAreaDto, { cityId: uuid(2) }, 'property cityId should not exist');
  });

  it('save a name with single spaces and no space at either end', async () => {
    const created = await read(CreateAreaDto, { cityId: uuid(1), nameEn: '  West   Bay ', nameAr: 'الخليج \t الغربي' });
    expect(created.nameEn).toBe('West Bay');
    expect(created.nameAr).toBe('الخليج الغربي');

    const renamed = await read(UpdateAreaDto, { nameEn: 'The  Pearl', nameAr: ' اللؤلؤة ' });
    expect(renamed.nameEn).toBe('The Pearl');
    expect(renamed.nameAr).toBe('اللؤلؤة');
    // A name left out stays left out.
    expect(await read(UpdateAreaDto, { sortOrder: 2 })).toEqual({ sortOrder: 2 });
  });

  it('refuse a name of spaces only, and count the length after the spaces are joined', async () => {
    const body = { cityId: uuid(1), nameEn: 'The Pearl', nameAr: 'اللؤلؤة' };
    await expectRefused(CreateAreaDto, { ...body, nameEn: '    ' }, 'nameEn');
    await expectRefused(UpdateAreaDto, { nameAr: '  ' }, 'nameAr');
    const longest = 'x'.repeat(HOTEL_LIMITS.areaNameMax - 2);
    await expectAccepted(CreateAreaDto, { ...body, nameEn: `a      ${longest}` });
    await expectRefused(CreateAreaDto, { ...body, nameEn: `ab ${longest}` }, 'nameEn');
  });

  it('filter the list by city', async () => {
    expect(await problems(AreasQueryDto, {}, 'query')).toEqual([]);
    expect(await problems(AreasQueryDto, { cityId: uuid(1) }, 'query')).toEqual([]);
    expect(await problems(AreasQueryDto, { cityId: 'doha' }, 'query')).not.toEqual([]);
  });
});

describe('UpdatePlatformSettingsDto', () => {
  it('takes the Stays switch as true or false', async () => {
    await expectAccepted(UpdatePlatformSettingsDto, { staysEnabled: true });
    await expectAccepted(UpdatePlatformSettingsDto, { staysEnabled: false });
    await expectAccepted(UpdatePlatformSettingsDto, {});
    await expectRefused(UpdatePlatformSettingsDto, { staysEnabled: 'yes' }, 'staysEnabled');
    await expectRefused(UpdatePlatformSettingsDto, { staysEnabled: 1 }, 'staysEnabled');
  });

  it('refuses null for the Stays switch: the column cannot hold it', async () => {
    await expectRefused(UpdatePlatformSettingsDto, { staysEnabled: null }, 'staysEnabled must be a boolean value');
    await expectRefused(UpdatePlatformSettingsDto, { platformName: 'Jadwal', staysEnabled: null }, 'staysEnabled');
    // Left out, or sent as undefined, changes nothing and is accepted.
    await expectAccepted(UpdatePlatformSettingsDto, { staysEnabled: undefined });
    await expectAccepted(UpdatePlatformSettingsDto, { platformName: 'Jadwal' });
  });

  it('still lets the older settings be cleared with null', async () => {
    await expectAccepted(UpdatePlatformSettingsDto, { aboutText: null, supportPhone: null });
  });
});

// ─── Photo addresses ─────────────────────────────────────────────────────────

describe('isHotelImageUrl', () => {
  it('accepts a web address and a path on this site', () => {
    expect(isHotelImageUrl('https://cdn.example.com/hotels/a.webp')).toBe(true);
    expect(isHotelImageUrl('http://cdn.example.com/a.jpg?w=800')).toBe(true);
    expect(isHotelImageUrl('/uploads/hotels/a.webp')).toBe(true);
    expect(isHotelImageUrl('/p.webp')).toBe(true);
  });

  it('refuses everything else', () => {
    const refused = [
      '',
      'pool',
      'cdn.example.com/a.webp',
      'ftp://cdn.example.com/a.webp',
      'javascript:alert(1)',
      'data:image/png;base64,AAAA',
      '//cdn.example.com/a.webp',
      '/uploads/a b.webp',
      '/uploads\\a.webp',
      `https://cdn.example.com/${'a'.repeat(2000)}`,
      42,
      null,
      undefined,
      ['/p.webp'],
    ];
    for (const value of refused) expect(isHotelImageUrl(value)).toBe(false);
  });
});

// ─── Prices and percentages ──────────────────────────────────────────────────

describe('isTwoDecimalNumber', () => {
  it('accepts a number with up to two decimals', () => {
    for (const value of [0, 1, 0.01, 0.07, 12.5, 99.99, 100, -0.01, HOTEL_LIMITS.maxPricePerNight]) {
      expect({ value, ok: isTwoDecimalNumber(value) }).toEqual({ value, ok: true });
    }
  });

  it('refuses more decimals, numbers written as 1e-7, and everything that is not a number', () => {
    for (const value of [0.001, 99.999, 12.345, 1e-7, 5e-10, -1e-7, 0.1 + 0.2, NaN, Infinity, '12.50', null, undefined, [12.5]]) {
      expect({ value, ok: isTwoDecimalNumber(value) }).toEqual({ value, ok: false });
    }
  });

  it('refuses a tiny number on every price and on the commission', async () => {
    await expectRefused(UpdateHotelDetailsDto, { breakfastPrice: 1e-7 }, 'breakfastPrice');
    await expectRefused(UpdateHotelDetailsDto, { extraBedPrice: 1e-7 }, 'extraBedPrice');
    await expectRefused(SetDatePricesDto, { dates: ['2027-04-01'], refundablePrice: 1e-7 }, 'refundablePrice');
    await expectRefused(SetDatePricesDto, { dates: ['2027-04-01'], nonRefundablePrice: 1e-7 }, 'nonRefundablePrice');
    await expectRefused(UpdateHotelCommissionDto, { commissionPct: 1e-7 }, 'commissionPct');
  });
});
