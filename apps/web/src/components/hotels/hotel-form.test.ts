import type { HotelDetail, HotelRoomType } from '@/lib/hotel-types';
import {
  cleanNumber,
  hotelChanges,
  hotelErrorCode,
  hotelErrorText,
  hotelToForm,
  latinDigits,
  missingWords,
  moveId,
  parseCommission,
  parseMoney,
  rebaseHotelForm,
  roomFromPrice,
  roomInput,
  roomToForm,
  validateHotel,
  validateRoom,
} from './hotel-form';

const photo = (n: number) => `https://cdn.example.com/hotel/${n}.jpg`;

const room: HotelRoomType = {
  id: 'room-1',
  nameEn: 'Deluxe King',
  nameAr: 'ديلوكس كينغ',
  descriptionEn: '',
  descriptionAr: '',
  photos: [photo(1)],
  bedType: 'KING',
  sizeSqm: 32,
  baseAdults: 2,
  maxAdults: 3,
  maxKids: 1,
  maxExtraBeds: 1,
  totalRooms: 12,
  minNights: 1,
  sortOrder: 0,
  status: 'ACTIVE',
  statusReason: null,
  approvedAt: '2026-12-01T00:00:00.000Z',
  rates: {
    refundable: { pricePerNight: '450.00', isActive: true },
    nonRefundable: { pricePerNight: '390.00', isActive: false },
  },
};

// A hotel as the admin creates it: names and a city, nothing else yet.
const fresh: HotelDetail = {
  id: 'hotel-1',
  slug: 'pearl-hotel',
  status: 'PENDING',
  titleEn: 'Pearl Hotel',
  titleAr: 'فندق اللؤلؤة',
  descriptionEn: '',
  descriptionAr: '',
  cityId: 'city-doha',
  city: { id: 'city-doha', nameEn: 'Doha', nameAr: 'الدوحة' },
  countryId: 'country-qa',
  currency: 'QAR',
  locationAddress: '',
  locationLat: 25.2854,
  locationLng: 51.531,
  coverImage: null,
  gallery: [],
  checkInTime: '15:00',
  checkOutTime: '12:00',
  hotel: {
    starRating: null,
    amenities: [],
    kidsFreeUnderAge: 0,
    freeKidsDontCount: false,
    extraBedPrice: null,
    breakfastPrice: null,
    freeCancelHours: 24,
    areaId: null,
    area: null,
  },
  roomTypes: [],
  goLive: { canGoLive: false, missing: ['STARS', 'DESCRIPTION', 'ADDRESS', 'PHOTO', 'ROOM_TYPE'] },
  createdAt: '2026-12-01T00:00:00.000Z',
  updatedAt: '2026-12-01T00:00:00.000Z',
};

describe('numbers typed on a phone', () => {
  test('Arabic and Persian digits become Latin digits', () => {
    expect(latinDigits('٤٥٠')).toBe('450');
    expect(latinDigits('۱۲٫۵')).toBe('12.5');
    expect(latinDigits('12,5')).toBe('12.5');
  });

  test('a number box keeps digits only, a price box also the decimal point', () => {
    expect(cleanNumber('1a2 ٣', false)).toBe('123');
    expect(cleanNumber('QAR 450.50', true)).toBe('450.50');
    expect(cleanNumber('4.5', false)).toBe('45');
  });

  test('parseMoney: empty is null, a good price is a number, the rest is NaN', () => {
    expect(parseMoney('')).toBeNull();
    expect(parseMoney('  ')).toBeNull();
    expect(parseMoney('450')).toBe(450);
    expect(parseMoney('450.5')).toBe(450.5);
    expect(parseMoney('450.555')).toBeNaN();
    expect(parseMoney('0')).toBeNaN();
    expect(parseMoney('1000000')).toBe(1_000_000);
    expect(parseMoney('1000000.01')).toBeNaN();
    expect(parseMoney('4.')).toBeNaN();
  });

  test('parseCommission: empty means the usual commission', () => {
    expect(parseCommission('')).toBeNull();
    expect(parseCommission('12.5')).toBe(12.5);
    expect(parseCommission('0')).toBe(0);
    expect(parseCommission('100')).toBe(100);
    expect(parseCommission('100.01')).toBeUndefined();
    expect(parseCommission('1.234')).toBeUndefined();
    expect(parseCommission('abc')).toBeUndefined();
  });
});

describe('hotel form <-> API', () => {
  test('hotelToForm puts the cover first and turns numbers into text', () => {
    const form = hotelToForm({
      ...fresh,
      coverImage: photo(1),
      gallery: [photo(2), photo(3)],
      hotel: { ...fresh.hotel, extraBedPrice: '80.00', breakfastPrice: '45.50', areaId: 'area-1' },
    });
    expect(form.photos).toEqual([photo(1), photo(2), photo(3)]);
    expect(form.extraBedPrice).toBe('80');
    expect(form.breakfastPrice).toBe('45.5');
    expect(form.areaId).toBe('area-1');
    expect(form.freeCancelHours).toBe('24');
  });

  test('an untouched form sends nothing', () => {
    const saved = hotelToForm(fresh);
    expect(hotelChanges(saved, saved, 'vendor')).toEqual({});
    expect(hotelChanges(saved, saved, 'admin')).toEqual({});
  });

  test('only changed fields are sent, so the empty description of a new hotel is left alone', () => {
    const saved = hotelToForm(fresh);
    const body = hotelChanges({ ...saved, titleEn: ' Pearl Hotel Doha ', amenities: ['WIFI'] }, saved, 'vendor');
    expect(body).toEqual({ titleEn: 'Pearl Hotel Doha', amenities: ['WIFI'] });
    expect(body).not.toHaveProperty('descriptionEn');
    expect(body).not.toHaveProperty('locationAddress');
  });

  test('the first photo is the cover and the rest is the gallery', () => {
    const saved = hotelToForm(fresh);
    const body = hotelChanges({ ...saved, photos: [photo(1), photo(2)] }, saved, 'vendor');
    expect(body).toEqual({ coverImage: photo(1), gallery: [photo(2)] });

    const withPhotos = hotelToForm({ ...fresh, coverImage: photo(1), gallery: [photo(2)] });
    expect(hotelChanges({ ...withPhotos, photos: [] }, withPhotos, 'vendor')).toEqual({ coverImage: null, gallery: [] });
  });

  test('a vendor never sends the star rating, an admin does', () => {
    const saved = hotelToForm(fresh);
    const form = { ...saved, starRating: 4 };
    expect(hotelChanges(form, saved, 'vendor')).toEqual({});
    expect(hotelChanges(form, saved, 'admin')).toEqual({ starRating: 4 });
  });

  test('a new city always carries its area, and the pin moves as a pair', () => {
    const saved = hotelToForm({ ...fresh, hotel: { ...fresh.hotel, areaId: 'area-1' } });
    expect(hotelChanges({ ...saved, cityId: 'city-wakra', areaId: '' }, saved, 'vendor')).toEqual({
      cityId: 'city-wakra',
      areaId: null,
    });
    expect(hotelChanges({ ...saved, locationLat: 25.3 }, saved, 'vendor')).toEqual({ locationLat: 25.3, locationLng: 51.531 });
  });

  test('prices: empty clears, text becomes a number', () => {
    const saved = hotelToForm({ ...fresh, hotel: { ...fresh.hotel, extraBedPrice: '80.00' } });
    const body = hotelChanges({ ...saved, extraBedPrice: '', breakfastPrice: '45.5', freeCancelHours: '72' }, saved, 'vendor');
    expect(body).toEqual({ extraBedPrice: null, breakfastPrice: 45.5, freeCancelHours: 72 });
  });

  test('amenities are compared and sent in the order of the fixed list', () => {
    const saved = hotelToForm({ ...fresh, hotel: { ...fresh.hotel, amenities: ['WIFI', 'PARKING', 'POOL'] } });
    // WIFI switched off and on again lands at the end of the list in the form.
    expect(hotelChanges({ ...saved, amenities: ['PARKING', 'POOL', 'WIFI'] }, saved, 'vendor')).toEqual({});
    expect(hotelChanges({ ...saved, amenities: ['GYM', 'POOL', 'WIFI'] }, saved, 'vendor')).toEqual({
      amenities: ['WIFI', 'POOL', 'GYM'],
    });
  });

  test('a price that cannot be read is a change, also in a box that was empty', () => {
    const saved = hotelToForm(fresh);
    for (const typed of ['0', '5.', '1.234']) {
      const body = hotelChanges({ ...saved, extraBedPrice: typed }, saved, 'vendor');
      expect([typed, Object.keys(body)]).toEqual([typed, ['extraBedPrice']]);
      expect([typed, validateHotel({ ...saved, extraBedPrice: typed }, saved, false).extraBedPrice]).toEqual([typed, ['price']]);
    }
    // The same text in both forms is still a change, so the bar stays until it is fixed.
    const bad = { ...saved, breakfastPrice: '0' };
    expect(Object.keys(hotelChanges(bad, bad, 'vendor'))).toEqual(['breakfastPrice']);
  });

  test('"free children do not take a place" is saved as off when no child stays free', () => {
    const saved = hotelToForm(fresh);
    expect(hotelChanges({ ...saved, freeKidsDontCount: true }, saved, 'vendor')).toEqual({});
    expect(hotelChanges({ ...saved, kidsFreeUnderAge: '6', freeKidsDontCount: true }, saved, 'vendor')).toEqual({
      kidsFreeUnderAge: 6,
      freeKidsDontCount: true,
    });
  });
});

describe('rebaseHotelForm: the hotel was loaded again while the form has changes', () => {
  const seen = hotelToForm({ ...fresh, hotel: { ...fresh.hotel, areaId: 'area-1' } });

  test('keeps what the user changed and takes the rest from the loaded hotel', () => {
    const form = { ...seen, descriptionEn: 'A quiet hotel by the sea.', amenities: ['WIFI'] };
    const loaded = { ...seen, titleEn: 'Pearl Hotel Doha', starRating: 5, checkInTime: '14:00' };
    const next = rebaseHotelForm(form, seen, loaded);
    expect(next).toEqual({ ...loaded, descriptionEn: 'A quiet hotel by the sea.', amenities: ['WIFI'] });
    // The next save sends the user's two fields only, not the old title or stars.
    expect(hotelChanges(next, loaded, 'admin')).toEqual({ descriptionEn: 'A quiet hotel by the sea.', amenities: ['WIFI'] });
  });

  test('a field both sides changed keeps what the user typed', () => {
    const next = rebaseHotelForm({ ...seen, titleEn: 'Mine' }, seen, { ...seen, titleEn: 'Theirs' });
    expect(next.titleEn).toBe('Mine');
  });

  test('a field that was touched and left with the same value follows the loaded hotel', () => {
    const start = { ...seen, descriptionEn: 'A quiet hotel by the sea.', amenities: ['WIFI', 'PARKING'], extraBedPrice: '50' };
    // Wi-Fi off and on again (the order changes), a space after the text, the same price typed another way.
    const form = {
      ...start,
      locationAddress: 'New address',
      amenities: ['PARKING', 'WIFI'],
      descriptionEn: 'A quiet hotel by the sea. ',
      extraBedPrice: '50.0',
    };
    const loaded = { ...start, amenities: ['WIFI', 'PARKING', 'GYM'], descriptionEn: 'Fifty rooms by the sea.', extraBedPrice: '80' };
    const next = rebaseHotelForm(form, start, loaded);
    expect(next).toEqual({ ...loaded, locationAddress: 'New address' });
    expect(hotelChanges(next, loaded, 'vendor')).toEqual({ locationAddress: 'New address' });
  });

  test('a box nobody changed keeps its text as typed', () => {
    const start = { ...seen, titleEn: 'Pearl Hotel', descriptionEn: 'A quiet hotel.', extraBedPrice: '50', freeCancelHours: '0' };
    // Half-typed: a space before the next word, a new line, a price on its way to 50.05, an emptied box.
    const form = { ...start, locationAddress: 'New address', titleEn: 'Pearl Hotel ', descriptionEn: 'A quiet hotel.\n', extraBedPrice: '50.0', freeCancelHours: '' };
    // The same hotel again; the other side only set the stars.
    expect(rebaseHotelForm(form, start, { ...start, starRating: 5 })).toEqual({ ...form, starRating: 5 });
  });

  test('the kids switch is judged by the switch, not by the age box', () => {
    const start = { ...seen, kidsFreeUnderAge: '6', freeKidsDontCount: false };
    // Switched on, and the age box emptied to type another age.
    const renamed = { ...start, titleEn: 'Pearl Hotel Doha' };
    const mineOn = rebaseHotelForm({ ...start, freeKidsDontCount: true, kidsFreeUnderAge: '' }, start, renamed);
    expect(mineOn.freeKidsDontCount).toBe(true);
    expect(hotelChanges({ ...mineOn, kidsFreeUnderAge: '8' }, renamed, 'vendor')).toEqual({ kidsFreeUnderAge: 8, freeKidsDontCount: true });

    // The user only set the age to 0. The other side switched it off: that is not sent back as on.
    const on = { ...start, freeKidsDontCount: true };
    const off = { ...on, freeKidsDontCount: false };
    const theirsOff = rebaseHotelForm({ ...on, kidsFreeUnderAge: '0' }, on, off);
    expect([theirsOff.kidsFreeUnderAge, theirsOff.freeKidsDontCount]).toEqual(['0', false]);
    expect(hotelChanges({ ...theirsOff, kidsFreeUnderAge: '4' }, off, 'vendor')).toEqual({ kidsFreeUnderAge: 4 });
  });

  test('a price that cannot be read stays in its box', () => {
    const next = rebaseHotelForm({ ...seen, breakfastPrice: '5.' }, seen, { ...seen, breakfastPrice: '40' });
    expect(next.breakfastPrice).toBe('5.');
  });

  test('photos the user changed stay, cover and gallery together', () => {
    const start = { ...seen, photos: [photo(1), photo(2)] };
    const next = rebaseHotelForm({ ...start, photos: [photo(2), photo(1)] }, start, { ...start, photos: [photo(1), photo(2), photo(3)] });
    expect(next.photos).toEqual([photo(2), photo(1)]);
  });

  test('an untouched form becomes the loaded hotel', () => {
    const loaded = { ...seen, titleAr: 'فندق اللؤلؤة الدوحة', photos: [photo(1)] };
    expect(rebaseHotelForm(seen, seen, loaded)).toEqual(loaded);
  });

  test('the area comes from the side the city comes from', () => {
    // The other side moved the hotel to another city: the area the user picked belongs to the old one.
    const theirs = rebaseHotelForm({ ...seen, areaId: 'area-2' }, seen, { ...seen, cityId: 'city-wakra', areaId: '' });
    expect([theirs.cityId, theirs.areaId]).toEqual(['city-wakra', '']);
    // The user moved it: the user's city and area stay together.
    const mine = rebaseHotelForm({ ...seen, cityId: 'city-khor', areaId: '' }, seen, { ...seen, areaId: 'area-3' });
    expect([mine.cityId, mine.areaId]).toEqual(['city-khor', '']);
    // Nobody changed the city: the user's area stays.
    expect(rebaseHotelForm({ ...seen, areaId: 'area-2' }, seen, { ...seen, titleEn: 'New' }).areaId).toBe('area-2');
  });

  test('the pin moves as a pair', () => {
    const next = rebaseHotelForm({ ...seen, locationLat: 25.3 }, seen, { ...seen, locationLat: 25.1, locationLng: 51.2 });
    expect([next.locationLat, next.locationLng]).toEqual([25.3, 51.531]);
  });
});

describe('validateHotel', () => {
  const saved = hotelToForm(fresh);

  test('a new hotel with empty description and address passes', () => {
    expect(validateHotel(saved, saved, false)).toEqual({});
    expect(validateHotel(saved, saved, true)).toEqual({});
  });

  test('names are needed and take only title characters', () => {
    const errors = validateHotel({ ...saved, titleEn: ' ', titleAr: 'فندق <b>' }, saved, false);
    expect(errors.titleEn).toEqual(['required']);
    expect(errors.titleAr).toEqual(['titleChars']);
    expect(validateHotel({ ...saved, titleEn: 'x'.repeat(201) }, saved, false).titleEn).toEqual(['tooLong', { max: 200 }]);
  });

  test('a live hotel cannot lose its description or address', () => {
    const filled = { ...saved, descriptionEn: 'A quiet hotel by the sea.', locationAddress: 'Corniche Street' };
    const errors = validateHotel({ ...filled, descriptionEn: '', locationAddress: '  ' }, filled, true);
    expect(errors.descriptionEn).toEqual(['required']);
    expect(errors.locationAddress).toEqual(['required']);
    expect(errors.descriptionAr).toBeUndefined();
  });

  test('a hotel that is not live may empty them again, as the server allows', () => {
    const filled = { ...saved, descriptionEn: 'A quiet hotel by the sea.', locationAddress: 'Corniche Street' };
    expect(validateHotel({ ...filled, descriptionEn: '', locationAddress: '  ' }, filled, false)).toEqual({});
  });

  test('numbers must be inside their limits', () => {
    const errors = validateHotel(
      { ...saved, kidsFreeUnderAge: '18', freeCancelHours: '2161', extraBedPrice: '0', breakfastPrice: '12.345' },
      saved,
      false,
    );
    expect(errors.kidsFreeUnderAge).toEqual(['number', { min: 0, max: 17 }]);
    expect(errors.freeCancelHours).toEqual(['number', { min: 0, max: 2160 }]);
    expect(errors.extraBedPrice).toEqual(['price']);
    expect(errors.breakfastPrice).toEqual(['price']);
    expect(validateHotel({ ...saved, kidsFreeUnderAge: '', freeCancelHours: '' }, saved, false)).toMatchObject({
      kidsFreeUnderAge: ['number', { min: 0, max: 17 }],
      freeCancelHours: ['number', { min: 0, max: 2160 }],
    });
  });

  test('city and times are needed', () => {
    const errors = validateHotel({ ...saved, cityId: '', checkInTime: '', checkOutTime: '' }, saved, false);
    expect(Object.keys(errors).sort()).toEqual(['checkInTime', 'checkOutTime', 'cityId']);
  });
});

describe('room type form', () => {
  const good = {
    ...roomToForm(),
    nameEn: 'Deluxe King',
    nameAr: 'ديلوكس كينغ',
    bedType: 'KING',
    totalRooms: '12',
    refundable: { price: '450', on: true },
  };

  test('a blank form starts with 2 adults, 1 night and the refundable rate on', () => {
    const blank = roomToForm();
    expect(blank).toMatchObject({ baseAdults: '2', maxAdults: '2', maxKids: '0', maxExtraBeds: '0', minNights: '1', totalRooms: '' });
    expect(blank.refundable).toEqual({ price: '', on: true });
    expect(blank.nonRefundable).toEqual({ price: '', on: false });
  });

  test('a saved room type fills the form', () => {
    const form = roomToForm(room);
    expect(form).toMatchObject({ nameEn: 'Deluxe King', sizeSqm: '32', maxAdults: '3', totalRooms: '12' });
    expect(form.refundable).toEqual({ price: '450', on: true });
    expect(form.nonRefundable).toEqual({ price: '390', on: false });
    expect(roomToForm({ ...room, sizeSqm: null }).sizeSqm).toBe('');
  });

  test('a complete form passes', () => {
    expect(validateRoom(good)).toEqual({});
  });

  test('names, bed type and number of rooms are needed', () => {
    const errors = validateRoom(roomToForm());
    expect(errors.nameEn).toEqual(['required']);
    expect(errors.nameAr).toEqual(['required']);
    expect(errors.bedType).toEqual(['required']);
    expect(errors.totalRooms).toEqual(['number', { min: 1, max: 1000 }]);
    // The refundable rate is on but has no price yet.
    expect(errors.refundable).toEqual(['price']);
    expect(errors.nonRefundable).toBeUndefined();
  });

  test('max adults cannot be more than the covered adults plus the extra beds', () => {
    expect(validateRoom({ ...good, baseAdults: '2', maxAdults: '3', maxExtraBeds: '0' }).maxAdults).toEqual(['occupancy']);
    expect(validateRoom({ ...good, baseAdults: '2', maxAdults: '3', maxExtraBeds: '1' })).toEqual({});
    expect(validateRoom({ ...good, baseAdults: '3', maxAdults: '2' }).baseAdults).toEqual(['baseAdults']);
  });

  test('limits and optional fields', () => {
    expect(validateRoom({ ...good, sizeSqm: '' }).sizeSqm).toBeUndefined();
    expect(validateRoom({ ...good, sizeSqm: '0' }).sizeSqm).toEqual(['number', { min: 1, max: 10000 }]);
    expect(validateRoom({ ...good, minNights: '31' }).minNights).toEqual(['number', { min: 1, max: 30 }]);
    expect(validateRoom({ ...good, maxExtraBeds: '6' }).maxExtraBeds).toEqual(['number', { min: 0, max: 5 }]);
    expect(validateRoom({ ...good, nameEn: 'x'.repeat(121) }).nameEn).toEqual(['tooLong', { max: 120 }]);
    expect(validateRoom({ ...good, descriptionAr: 'x'.repeat(2001) }).descriptionAr).toEqual(['tooLong', { max: 2000 }]);
    expect(validateRoom({ ...good, nonRefundable: { price: '12.345', on: false } }).nonRefundable).toEqual(['price']);
  });

  test('roomInput: a new room type sends only the rates that have a price', () => {
    const body = roomInput(good);
    expect(body).toMatchObject({ nameEn: 'Deluxe King', bedType: 'KING', sizeSqm: null, baseAdults: 2, totalRooms: 12, minNights: 1 });
    expect(body.rates).toEqual({ refundable: { pricePerNight: 450, isActive: true } });
    expect(roomInput({ ...good, refundable: { price: '', on: false } })).not.toHaveProperty('rates');
  });

  test('roomInput: a saved rate whose price is cleared is switched off, never removed', () => {
    const form = { ...roomToForm(room), nonRefundable: { price: '', on: true } };
    expect(roomInput(form, room).rates).toEqual({
      refundable: { pricePerNight: 450, isActive: true },
      nonRefundable: { pricePerNight: 390, isActive: false },
    });
  });

  test('roomFromPrice is the lowest price that is on sale', () => {
    expect(roomFromPrice(room)).toBe(450);
    expect(roomFromPrice({ ...room, rates: { ...room.rates, nonRefundable: { pricePerNight: '390.00', isActive: true } } })).toBe(390);
    expect(roomFromPrice({ ...room, rates: { refundable: null, nonRefundable: null } })).toBeNull();
  });

  test('moveId swaps with the neighbour and stops at the ends', () => {
    expect(moveId(['a', 'b', 'c'], 'b', -1)).toEqual(['b', 'a', 'c']);
    expect(moveId(['a', 'b', 'c'], 'b', 1)).toEqual(['a', 'c', 'b']);
    expect(moveId(['a', 'b', 'c'], 'a', -1)).toBeNull();
    expect(moveId(['a', 'b', 'c'], 'c', 1)).toBeNull();
    expect(moveId(['a', 'b', 'c'], 'x', 1)).toBeNull();
  });
});

describe('server errors', () => {
  const failed = (errorCode: unknown, params?: Record<string, unknown>) => ({ response: { data: { errorCode, params } } });
  // Stands in for the translator: known keys answer with a readable text.
  const texts: Record<string, string> = {
    'errors.generic': 'Something went wrong',
    'errors.NOT_READY': 'Not ready',
    'missing.STARS': 'star rating',
    'missing.PHOTO': 'cover photo',
    listJoin: ', ',
  };
  const tt = (key: string, options?: Record<string, unknown>) => {
    const text = texts[key] ?? String(options?.defaultValue ?? key);
    return options?.missing ? `${text}: ${String(options.missing)}` : text;
  };
  const other = (_err: unknown, fallback: string) => `other: ${fallback}`;

  test('hotelErrorCode reads HOTEL.* codes only', () => {
    expect(hotelErrorCode(failed('HOTEL.NOT_READY'))).toBe('NOT_READY');
    expect(hotelErrorCode(failed('BOOKING.NOT_FOUND'))).toBeNull();
    expect(hotelErrorCode(failed('HOTEL.not_ready'))).toBeNull();
    expect(hotelErrorCode(failed('HOTEL.A.B'))).toBeNull();
    expect(hotelErrorCode(failed(42))).toBeNull();
    expect(hotelErrorCode(new Error('offline'))).toBeNull();
    expect(hotelErrorCode(undefined)).toBeNull();
  });

  test('missingWords turns the codes into words and drops anything odd', () => {
    expect(missingWords('STARS,PHOTO', tt)).toBe('star rating, cover photo');
    expect(missingWords('STARS,<b>,PHOTO', tt)).toBe('star rating, cover photo');
    expect(missingWords('NEW_CODE', tt)).toBe('NEW_CODE');
    expect(missingWords(undefined, tt)).toBe('');
    expect(missingWords(7, tt)).toBe('');
  });

  test('a known hotel code gets its own message, with the missing points', () => {
    expect(hotelErrorText(failed('HOTEL.NOT_READY', { missing: 'STARS,PHOTO' }), tt, other)).toBe('Not ready: star rating, cover photo');
  });

  test('an unknown hotel code and every other error go to the app-wide reader', () => {
    expect(hotelErrorText(failed('HOTEL.SOMETHING_NEW'), tt, other)).toBe('other: Something went wrong');
    expect(hotelErrorText(failed('BOOKING.NOT_FOUND'), tt, other)).toBe('other: Something went wrong');
    expect(hotelErrorText(new Error('offline'), tt, other)).toBe('other: Something went wrong');
  });
});
