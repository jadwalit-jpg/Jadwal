/**
 * Every hotel call the web app makes, written once for the vendor routes and
 * once for the admin routes. Each path is spelled out in full on purpose:
 * scripts/check-api-contract.mjs reads these literals and fails the build when
 * one of them has no controller route behind it.
 */
import api from '@/lib/api';
import type {
  HotelArea,
  HotelDatePrice,
  HotelDetail,
  HotelDetailsInput,
  HotelPlace,
  HotelRoomBlock,
  HotelRoomType,
  HotelRoomTypeInput,
  HotelStatus,
  HotelSummary,
} from '@/lib/hotel-types';

export interface StatusBody {
  status: HotelStatus;
  reason?: string;
}

export interface DatePricesBody {
  dates: string[];
  refundablePrice?: number | null;
  nonRefundablePrice?: number | null;
  minNights?: number | null;
}

export interface BlockBody {
  startDate: string;
  endDate: string;
  rooms: number | null;
  note?: string;
}

/** The calls the editor needs. Both sides offer the same set. */
export interface HotelApi {
  detail(id: string): Promise<HotelDetail>;
  update(id: string, body: HotelDetailsInput): Promise<HotelDetail>;
  areas(cityId: string): Promise<HotelArea[]>;
  addRoom(id: string, body: HotelRoomTypeInput): Promise<HotelRoomType>;
  editRoom(id: string, roomId: string, body: Partial<HotelRoomTypeInput>): Promise<HotelRoomType>;
  removeRoom(id: string, roomId: string): Promise<unknown>;
  orderRooms(id: string, ids: string[]): Promise<HotelRoomType[]>;
  roomStatus(id: string, roomId: string, body: StatusBody): Promise<HotelRoomType>;
  datePrices(id: string, roomId: string, from: string, to: string): Promise<HotelDatePrice[]>;
  setDatePrices(id: string, roomId: string, body: DatePricesBody): Promise<HotelDatePrice[]>;
  blocks(id: string, roomId: string): Promise<HotelRoomBlock[]>;
  addBlock(id: string, roomId: string, body: BlockBody): Promise<HotelRoomBlock>;
  removeBlock(id: string, roomId: string, blockId: string): Promise<unknown>;
}

const body = <T>(call: Promise<{ data: unknown }>): Promise<T> => call.then((r) => r.data as T);

export const vendorHotelApi: HotelApi & { list(): Promise<HotelSummary[]> } = {
  list: () => body(api.get('/vendor/hotels')),
  detail: (id) => body(api.get(`/vendor/hotels/${id}`)),
  update: (id, input) => body(api.patch(`/vendor/hotels/${id}`, input)),
  areas: (cityId) => body(api.get('/vendor/hotel-areas', { params: { cityId } })),
  addRoom: (id, input) => body(api.post(`/vendor/hotels/${id}/room-types`, input)),
  editRoom: (id, roomId, input) => body(api.patch(`/vendor/hotels/${id}/room-types/${roomId}`, input)),
  removeRoom: (id, roomId) => body(api.delete(`/vendor/hotels/${id}/room-types/${roomId}`)),
  orderRooms: (id, ids) => body(api.put(`/vendor/hotels/${id}/room-types/order`, { ids })),
  roomStatus: (id, roomId, input) => body(api.patch(`/vendor/hotels/${id}/room-types/${roomId}/status`, input)),
  datePrices: (id, roomId, from, to) =>
    body(api.get(`/vendor/hotels/${id}/room-types/${roomId}/date-prices`, { params: { from, to } })),
  setDatePrices: (id, roomId, input) => body(api.put(`/vendor/hotels/${id}/room-types/${roomId}/date-prices`, input)),
  blocks: (id, roomId) => body(api.get(`/vendor/hotels/${id}/room-types/${roomId}/blocks`)),
  addBlock: (id, roomId, input) => body(api.post(`/vendor/hotels/${id}/room-types/${roomId}/blocks`, input)),
  removeBlock: (id, roomId, blockId) => body(api.delete(`/vendor/hotels/${id}/room-types/${roomId}/blocks/${blockId}`)),
};

export interface AdminHotelApi extends HotelApi {
  /** null = the vendor's usual commission. */
  setCommission(id: string, commissionPct: number | null): Promise<HotelDetail>;
  setStatus(id: string, body: StatusBody): Promise<HotelDetail>;
}

export const adminHotelApi: AdminHotelApi = {
  detail: (id) => body(api.get(`/admin/hotels/${id}`)),
  update: (id, input) => body(api.patch(`/admin/hotels/${id}`, input)),
  areas: (cityId) => body(api.get('/admin/areas', { params: { cityId } })),
  addRoom: (id, input) => body(api.post(`/admin/hotels/${id}/room-types`, input)),
  editRoom: (id, roomId, input) => body(api.patch(`/admin/hotels/${id}/room-types/${roomId}`, input)),
  removeRoom: (id, roomId) => body(api.delete(`/admin/hotels/${id}/room-types/${roomId}`)),
  orderRooms: (id, ids) => body(api.put(`/admin/hotels/${id}/room-types/order`, { ids })),
  roomStatus: (id, roomId, input) => body(api.patch(`/admin/hotels/${id}/room-types/${roomId}/status`, input)),
  datePrices: (id, roomId, from, to) =>
    body(api.get(`/admin/hotels/${id}/room-types/${roomId}/date-prices`, { params: { from, to } })),
  setDatePrices: (id, roomId, input) => body(api.put(`/admin/hotels/${id}/room-types/${roomId}/date-prices`, input)),
  blocks: (id, roomId) => body(api.get(`/admin/hotels/${id}/room-types/${roomId}/blocks`)),
  addBlock: (id, roomId, input) => body(api.post(`/admin/hotels/${id}/room-types/${roomId}/blocks`, input)),
  removeBlock: (id, roomId, blockId) => body(api.delete(`/admin/hotels/${id}/room-types/${roomId}/blocks/${blockId}`)),
  setCommission: (id, commissionPct) => body(api.patch(`/admin/hotels/${id}/commission`, { commissionPct })),
  setStatus: (id, input) => body(api.patch(`/admin/hotels/${id}/status`, input)),
};

// ─── Public lists ────────────────────────────────────────────

export interface CatalogCity extends HotelPlace {
  countryId: string;
}

export interface CatalogCountry {
  id: string;
  currencyCode: string;
}

// A hotel answer names its city but not its country. The editor finds the
// country (for the city list) and its currency through these two public lists.
export const catalogCities = (): Promise<CatalogCity[]> => body(api.get('/catalog/cities'));
export const catalogCountries = (): Promise<CatalogCountry[]> => body(api.get('/catalog/countries'));
