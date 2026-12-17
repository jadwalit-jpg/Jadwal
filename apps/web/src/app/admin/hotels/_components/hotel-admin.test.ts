import type { HotelArea } from '@/lib/hotel-types';
import {
  HOTEL_STATUS_LABEL,
  USUAL_COMMISSION,
  areaChanges,
  areaNameTaken,
  commissionLabel,
  currencyByCity,
  fromPriceLabel,
  hotelCountLabel,
  hotelErrorWords,
  nameProblem,
  parseCommission,
  parseOrder,
} from './hotel-admin';

const area = (extra: Partial<HotelArea> = {}): HotelArea => ({
  id: 'area-1',
  cityId: 'city-doha',
  nameEn: 'West Bay',
  nameAr: 'الخليج الغربي',
  sortOrder: 2,
  hotelCount: 0,
  ...extra,
});

/** An error the way axios hands it over when the API refuses a request. */
const refused = (errorCode: string, params?: Record<string, unknown>, message = 'Server words') => ({
  response: { data: { statusCode: 409, message, errorCode, ...(params ? { params } : {}) } },
});

describe('status words', () => {
  it('has plain words for every hotel status', () => {
    expect(HOTEL_STATUS_LABEL).toEqual({
      PENDING: 'Waiting for approval',
      ACTIVE: 'Live',
      INACTIVE: 'Offline',
      BLOCKED: 'Refused',
    });
  });
});

describe('commissionLabel', () => {
  it('prints the hotel commission without trailing zeros', () => {
    expect(commissionLabel('12.50')).toBe('12.5%');
    expect(commissionLabel('15.00')).toBe('15%');
    expect(commissionLabel('0.00')).toBe('0%');
  });

  it("says the vendor's usual commission is used when the hotel has none", () => {
    expect(commissionLabel(null)).toBe(USUAL_COMMISSION);
    expect(commissionLabel(undefined)).toBe(USUAL_COMMISSION);
    expect(commissionLabel('')).toBe(USUAL_COMMISSION);
    expect(commissionLabel('abc')).toBe(USUAL_COMMISSION);
  });
});

describe('fromPriceLabel', () => {
  it('prints the lowest price with its currency', () => {
    expect(fromPriceLabel('450.00', 'QAR')).toBe('450 QAR');
    expect(fromPriceLabel('1250.50', 'QAR')).toBe('1,250.5 QAR');
  });

  it('prints the number alone while the currency is not known', () => {
    expect(fromPriceLabel('450.00')).toBe('450');
  });

  it('gives nothing when no room is on sale yet', () => {
    expect(fromPriceLabel('0.00', 'QAR')).toBeNull();
    expect(fromPriceLabel('', 'QAR')).toBeNull();
    expect(fromPriceLabel('abc', 'QAR')).toBeNull();
  });
});

describe('parseCommission', () => {
  it("reads an empty box as the vendor's usual commission", () => {
    expect(parseCommission('')).toBeNull();
    expect(parseCommission('   ')).toBeNull();
  });

  it('reads a percent from 0 to 100 with up to 2 decimals', () => {
    expect(parseCommission('0')).toBe(0);
    expect(parseCommission(' 12.5 ')).toBe(12.5);
    expect(parseCommission('99.99')).toBe(99.99);
    expect(parseCommission('100')).toBe(100);
  });

  it('refuses anything else', () => {
    for (const raw of ['100.01', '101', '-1', '12.345', '12,5', 'ten', '1e2', '.5', '5.']) {
      expect(parseCommission(raw)).toBeUndefined();
    }
  });
});

describe('parseOrder', () => {
  it('reads an empty box as 0', () => {
    expect(parseOrder('')).toBe(0);
    expect(parseOrder('  ')).toBe(0);
  });

  it('reads a whole number from 0 to 10000', () => {
    expect(parseOrder('0')).toBe(0);
    expect(parseOrder(' 7 ')).toBe(7);
    expect(parseOrder('10000')).toBe(10000);
  });

  it('refuses anything else', () => {
    for (const raw of ['10001', '-1', '1.5', 'two', '123456']) {
      expect(parseOrder(raw)).toBeUndefined();
    }
  });
});

describe('nameProblem', () => {
  it('accepts names in English and Arabic', () => {
    expect(nameProblem('Pearl Hotel & Spa: Doha', 'hotel')).toBeNull();
    expect(nameProblem('فندق اللؤلؤة', 'hotel')).toBeNull();
    expect(nameProblem("The Pearl (Qanat Quartier), St. Regis' side", 'area')).toBeNull();
    expect(nameProblem('الخليج الغربي', 'area')).toBeNull();
  });

  it('asks for a name when the box is empty', () => {
    expect(nameProblem('', 'hotel')).toBe('Write a name.');
    expect(nameProblem('   ', 'area')).toBe('Write a name.');
  });

  it('says how long a name may be', () => {
    expect(nameProblem('a'.repeat(200), 'hotel')).toBeNull();
    expect(nameProblem('a'.repeat(201), 'hotel')).toBe('Use at most 200 characters.');
    expect(nameProblem('a'.repeat(80), 'area')).toBeNull();
    expect(nameProblem('a'.repeat(81), 'area')).toBe('Use at most 80 characters.');
  });

  it('names the characters that are allowed', () => {
    expect(nameProblem('Pearl Hotel #1', 'hotel')).toBe("Use letters, numbers, spaces and - ' ( ) , . + & : only.");
    expect(nameProblem('West Bay / Corniche', 'area')).toBe("Use letters, numbers, spaces and - ' ( ) , . only.");
    // "&" and ":" are fine in a hotel name but not in an area name, as in the API.
    expect(nameProblem('Bay & Beach', 'area')).not.toBeNull();
  });

  it('needs at least one letter or number', () => {
    expect(nameProblem('---', 'hotel')).not.toBeNull();
    expect(nameProblem("(.)", 'area')).not.toBeNull();
  });
});

describe('areaNameTaken', () => {
  const areas = [area(), area({ id: 'area-2', nameEn: 'The Pearl' })];

  it('finds the same English name whatever the capitals and spaces around it', () => {
    expect(areaNameTaken(areas, 'west bay')).toBe(true);
    expect(areaNameTaken(areas, '  THE PEARL ')).toBe(true);
    expect(areaNameTaken(areas, 'Lusail')).toBe(false);
  });

  it('does not count the area that is being renamed', () => {
    expect(areaNameTaken(areas, 'West Bay', 'area-1')).toBe(false);
    expect(areaNameTaken(areas, 'The Pearl', 'area-1')).toBe(true);
  });
});

describe('areaChanges', () => {
  it('keeps only what changed', () => {
    const saved = area();
    expect(areaChanges(saved, { nameEn: 'West Bay', nameAr: 'الخليج الغربي', sortOrder: 2 })).toEqual({});
    expect(areaChanges(saved, { nameEn: 'West Bay North', nameAr: 'الخليج الغربي', sortOrder: 2 })).toEqual({
      nameEn: 'West Bay North',
    });
    expect(areaChanges(saved, { nameEn: 'West Bay', nameAr: 'الدفنة', sortOrder: 0 })).toEqual({
      nameAr: 'الدفنة',
      sortOrder: 0,
    });
  });
});

describe('hotelCountLabel', () => {
  it('counts the hotels in plain words', () => {
    expect(hotelCountLabel(0)).toBe('No hotels');
    expect(hotelCountLabel(undefined)).toBe('No hotels');
    expect(hotelCountLabel(1)).toBe('Used by 1 hotel');
    expect(hotelCountLabel(3)).toBe('Used by 3 hotels');
  });
});

describe('currencyByCity', () => {
  it("gives each city the currency of its country", () => {
    const byCity = currencyByCity(
      [
        { id: 'doha', countryId: 'qa' },
        { id: 'dubai', countryId: 'ae' },
        { id: 'lost', countryId: 'gone' },
      ],
      [
        { id: 'qa', currencyCode: 'QAR' },
        { id: 'ae', currencyCode: 'AED' },
      ],
    );
    expect(byCity.get('doha')).toBe('QAR');
    expect(byCity.get('dubai')).toBe('AED');
    expect(byCity.has('lost')).toBe(false);
  });

  it('is empty while the lists are still loading', () => {
    expect(currencyByCity([], []).size).toBe(0);
  });
});

describe('hotelErrorWords', () => {
  it('says each hotel rule in plain words', () => {
    expect(hotelErrorWords(refused('HOTEL.VENDOR_NOT_ACTIVE'))).toBe(
      'This vendor is not approved, or the account is suspended. Choose an approved vendor.',
    );
    expect(hotelErrorWords(refused('HOTEL.CITY_NOT_IN_COUNTRY'))).toBe(
      "This city is not in the vendor's country. Choose another city.",
    );
    expect(hotelErrorWords(refused('HOTEL.AREA_NOT_IN_CITY'))).toBe(
      'This area is not in the chosen city. Choose another area.',
    );
    expect(hotelErrorWords(refused('HOTEL.AREA_EXISTS'))).toBe('This city already has an area with this name.');
  });

  it('counts the hotels that still use an area', () => {
    expect(hotelErrorWords(refused('HOTEL.AREA_IN_USE', { hotels: 1 }))).toBe(
      'A hotel uses this area. Move it to another area first.',
    );
    expect(hotelErrorWords(refused('HOTEL.AREA_IN_USE', { hotels: 3 }))).toBe(
      '3 hotels use this area. Move them to another area first.',
    );
    // No count, or a count that is not a number: the safe wording.
    expect(hotelErrorWords(refused('HOTEL.AREA_IN_USE'))).toBe('A hotel uses this area. Move it to another area first.');
    expect(hotelErrorWords(refused('HOTEL.AREA_IN_USE', { hotels: '3' }))).toBe(
      'A hotel uses this area. Move it to another area first.',
    );
  });

  it('says how many areas a city may have', () => {
    expect(hotelErrorWords(refused('HOTEL.TOO_MANY_AREAS', { max: 100 }))).toBe('A city can have up to 100 areas.');
    expect(hotelErrorWords(refused('HOTEL.TOO_MANY_AREAS'))).toBe('This city has reached the limit of areas.');
  });

  it("leaves every other error to the server's own message", () => {
    expect(hotelErrorWords(refused('HOTEL.NOT_READY'))).toBeNull();
    expect(hotelErrorWords(refused('BOOKING.SLOT_BUSY'))).toBeNull();
    expect(hotelErrorWords({ response: { data: { message: 'Bad Request' } } })).toBeNull();
    expect(hotelErrorWords(new Error('Network Error'))).toBeNull();
    expect(hotelErrorWords(null)).toBeNull();
    expect(hotelErrorWords(undefined)).toBeNull();
  });
});
