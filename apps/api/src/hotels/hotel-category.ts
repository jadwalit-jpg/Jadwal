import { BusinessBadRequestException } from '../common/exceptions/business-exception';
import { HOTELS_CATEGORY_ID } from './hotel-constants';

/**
 * The Hotels category is kept for hotel rows: an activity may not use it as
 * its category or sub-category. Used by the vendor and the admin activity forms.
 */
export function assertNotHotelsCategory(...categoryIds: Array<string | null | undefined>) {
  if (categoryIds.includes(HOTELS_CATEGORY_ID)) {
    throw new BusinessBadRequestException(
      'HOTEL.CATEGORY_RESERVED',
      'This category is for hotels only. Choose another category.',
    );
  }
}

/**
 * The Hotels category row is kept as it is: every hotel points at it. Only
 * its commission may be changed.
 */
export function hotelsCategoryLocked() {
  return new BusinessBadRequestException(
    'HOTEL.CATEGORY_LOCKED',
    'The Hotels category cannot be changed here. Only its commission can be edited.',
  );
}
