import {
  BusinessBadRequestException,
  BusinessConflictException,
} from '../common/exceptions/business-exception';

type Params = Record<string, string | number>;

/**
 * Every hotel rule answers with an errorCode 'HOTEL.<CODE>' so the web can
 * show its own translated text. Two statuses are used:
 *   400: the request itself is wrong (a date in the past, too many photos).
 *   409: the request is fine but the saved data does not allow it yet
 *        (hotel not ready, name already taken, a limit is reached).
 */
export function hotelBadRequest(code: string, message: string, params?: Params) {
  return new BusinessBadRequestException(`HOTEL.${code}`, message, params);
}

export function hotelConflict(code: string, message: string, params?: Params) {
  return new BusinessConflictException(`HOTEL.${code}`, message, params);
}
