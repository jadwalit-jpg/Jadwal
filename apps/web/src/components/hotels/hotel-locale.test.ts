/**
 * The hotel screens print keys under vendor.hotels. A key that is missing in
 * one language, or one the code uses but nobody wrote, shows as a raw key to
 * the user. These tests catch both before a person does.
 */
import fs from 'fs';
import path from 'path';
import enVendor from '@/locales/en.vendor.json';
import arVendor from '@/locales/ar.vendor.json';
import { CANCEL_PRESETS } from './hotel-form';

type Dict = { [key: string]: string | Dict };

const en = (enVendor as unknown as { hotels: Dict }).hotels;
const ar = (arVendor as unknown as { hotels: Dict }).hotels;

function leaves(dict: Dict, prefix = ''): Record<string, string> {
  return Object.entries(dict).reduce<Record<string, string>>((out, [key, value]) => {
    const full = prefix ? `${prefix}.${key}` : key;
    return typeof value === 'string' ? { ...out, [full]: value } : { ...out, ...leaves(value, full) };
  }, {});
}

const enText = leaves(en);
const arText = leaves(ar);
const holes = (text: string) => (text.match(/\{\{\w+\}\}/g) ?? []).sort();

describe('vendor.hotels strings', () => {
  test('English and Arabic have the same keys', () => {
    expect(Object.keys(arText).sort()).toEqual(Object.keys(enText).sort());
  });

  test('no text is empty, and no Arabic text was left in English', () => {
    for (const [key, text] of Object.entries(enText)) expect([key, text.trim() === '']).toEqual([key, false]);
    for (const [key, text] of Object.entries(arText)) {
      // listJoin is only the Arabic comma.
      expect([key, key === 'listJoin' || /[\u0600-\u06FF]/.test(text)]).toEqual([key, true]);
    }
  });

  test('each text takes the same {{values}} in both languages', () => {
    for (const key of Object.keys(enText)) expect([key, holes(arText[key])]).toEqual([key, holes(enText[key])]);
  });

  test('no {{value}} is named after an i18next option', () => {
    // t(key, { lng: 51.5 }) is read as "print in language 51.5" and the raw key is shown.
    const reserved = /\{\{(lng|lngs|ns|context|defaultValue|replace|ordinal|postProcess|fallbackLng|returnObjects|joinArrays|interpolation)\}\}/;
    expect(Object.entries({ ...enText, ...arText }).filter(([, text]) => reserved.test(text))).toEqual([]);
  });

  test('no plural forms: Arabic has more of them than English, which would break the key match', () => {
    expect(Object.keys(enText).filter((key) => /_(zero|one|two|few|many|other)$/.test(key))).toEqual([]);
  });

  test('every status, go-live point and cancellation choice has its text', () => {
    const needed = [
      ...['PENDING', 'ACTIVE', 'INACTIVE', 'BLOCKED'].flatMap((s) => [`status.${s}`, `roomStatus.${s}`, `statusNote.${s}`]),
      ...['ACTIVE', 'INACTIVE', 'BLOCKED'].flatMap((s) => [`admin.confirm.${s}`, `admin.confirmBody.${s}`]),
      ...['STARS', 'DESCRIPTION', 'ADDRESS', 'PHOTO', 'ROOM_TYPE'].map((m) => `missing.${m}`),
      ...CANCEL_PRESETS.map((hours) => `details.cancel.h${hours}`),
      ...['details', 'rooms', 'prices'].map((tab) => `tabs.${tab}`),
      // Built from field names in hotel-room-form.tsx.
      ...['sizeSqm', 'totalRooms', 'minNights', 'baseAdults', 'maxAdults', 'maxKids', 'maxExtraBeds', 'nameEn', 'nameAr'].map((f) => `rooms.${f}`),
      ...['totalRooms', 'minNights', 'baseAdults', 'maxExtraBeds', 'refundable', 'nonRefundable'].map((f) => `rooms.${f}Hint`),
      'rooms.refundable',
      'rooms.nonRefundable',
      'details.descriptionEn',
      'details.descriptionAr',
    ];
    expect(needed.filter((key) => !(key in enText))).toEqual([]);
  });

  test('every HOTEL.* error code of the API has a message', () => {
    const codes = [
      'NOT_READY',
      'VENDOR_NOT_ACTIVE',
      'CITY_NOT_IN_COUNTRY',
      'AREA_NOT_IN_CITY',
      'ORDER_MISMATCH',
      'AREA_EXISTS',
      'AREA_IN_USE',
      'TOO_MANY_PHOTOS',
      'ROOM_OCCUPANCY',
      'TOO_MANY_ROOM_TYPES',
      'BLOCK_EXCEEDS_ROOMS',
      'NOTHING_TO_SET',
      'RATE_MISSING',
      'TOO_MANY_BLOCKS',
      'ROOM_NEEDS_RATE',
      'ROOM_NOT_APPROVED',
      'CATEGORY_RESERVED',
      'CATEGORY_LOCKED',
      'DATE_IN_PAST',
      'DATE_TOO_FAR',
      'INVALID_DATE',
      'RANGE_INVALID',
      'RANGE_TOO_LONG',
      'REASON_REQUIRED',
    ];
    expect(codes.filter((code) => !(`errors.${code}` in enText))).toEqual([]);
    expect(enText['errors.generic']).toBeTruthy();
    expect(enText['errors.NOT_READY']).toContain('{{missing}}');
  });

  test('texts added for the calendar, the photos and the address search', () => {
    const needed = ['form.datePast', 'form.photosUploading', 'rooms.offSale', 'details.addressSearch'];
    expect(needed.filter((key) => !(key in enText))).toEqual([]);
  });

  test('the commission message says how many decimals are allowed', () => {
    expect(enText['form.percent']).toContain('2 decimals');
    expect(arText['form.percent']).toContain('خانتين عشريتين');
  });
});

describe('keys used by the hotel screens', () => {
  const here = __dirname;
  const app = path.join(here, '..', '..', 'app');
  const files = fs
    .readdirSync(here)
    .filter((name) => /\.tsx?$/.test(name) && !name.includes('.test.'))
    .map((name) => path.join(here, name));
  const read = (file: string) => fs.readFileSync(file, 'utf8');

  test('every key written out in the code exists', () => {
    const used = new Set<string>();
    for (const file of files) {
      const source = read(file);
      // tt('save'), tt(ok ? 'admin.ready' : 'admin.notReady'), done('saved')
      for (const call of source.matchAll(/\b(?:tt|done)\(([^)]*)\)/g)) {
        for (const key of call[1].matchAll(/'([a-z][\w.]*)'/g)) used.add(key[1]);
      }
      // Keys handed on as a value: { ok: 'rooms.moved' }, setStatus(room, 'ACTIVE', 'rooms.approved')
      for (const key of source.matchAll(/'((?:list|details|admin|rooms|prices|form|errors)\.[\w.]+)'/g)) used.add(key[1]);
    }
    expect(used.size).toBeGreaterThan(120);
    expect([...used].filter((key) => !(key in enText)).sort()).toEqual([]);
  });

  test('every field error has its message under form', () => {
    const used = new Set<string>();
    for (const name of ['hotel-form.ts', 'hotel-calendar.ts', 'hotel-prices.tsx']) {
      // errors.titleEn = ['required'], errors.minNights = ['number', { min: 1, max }]
      for (const error of read(path.join(here, name)).matchAll(/\['([a-zA-Z]+)'(?:, \{[^}]*\})?\]/g)) used.add(error[1]);
    }
    expect(used.size).toBeGreaterThan(8);
    expect([...used].filter((key) => !(`form.${key}` in enText)).sort()).toEqual([]);
  });

  test('the menu entry in the vendor sidebar has its text', () => {
    expect(read(path.join(app, 'vendor', '_components', 'vendor-sidebar.tsx'))).toContain("t('vendor.hotels.nav')");
    expect(enText.nav).toBeTruthy();
  });
});
