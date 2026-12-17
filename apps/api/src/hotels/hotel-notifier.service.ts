import { Injectable, Logger } from '@nestjs/common';
import { NotificationService } from '../common/services/notification.service';

interface HotelRef {
  id: string;
  titleEn: string;
  vendor: { userId: string; slug: string };
}

/** Review fields as an admin would call them. Two fields may share a label. */
const FIELD_LABELS: Record<string, string> = {
  titleEn: 'English name',
  titleAr: 'Arabic name',
  nameEn: 'English name',
  nameAr: 'Arabic name',
  descriptionEn: 'English description',
  descriptionAr: 'Arabic description',
  coverImage: 'cover photo',
  gallery: 'photos',
  photos: 'photos',
  amenities: 'amenities',
  locationAddress: 'address',
  locationLat: 'map location',
  locationLng: 'map location',
  cityId: 'city',
  areaId: 'area',
  checkInTime: 'check-in time',
  checkOutTime: 'check-out time',
  bedType: 'bed type',
  sizeSqm: 'room size',
  baseAdults: 'adults covered by the price',
  maxAdults: 'most adults',
  maxKids: 'most children',
  maxExtraBeds: 'extra beds',
};

/** "English name, photos" for a list of changed fields. */
export function changedLabels(fields: readonly string[]): string {
  return [...new Set(fields.map((field) => FIELD_LABELS[field] ?? field))].join(', ');
}

/** " (English name, photos)", or nothing when no field a guest sees changed. */
const inBrackets = (fields: readonly string[]) => (fields.length > 0 ? ` (${changedLabels(fields)})` : '');

/** A notification holds this many characters. NotificationService cuts the rest off. */
const MESSAGE_MAX = 500;
/** A hotel's name in a refusal. A name may be 200 characters long. */
const HOTEL_NAME_MAX = 150;
/** Below this a cut name says nothing. */
const NAME_MIN = 12;

/** A name of at most `max` characters. A name that was cut ends in "…". */
export function shortName(name: string, max: number): string {
  if (name.length <= max) return name;
  return max > 0 ? `${name.slice(0, max - 1)}…` : '';
}

/**
 * What the vendor reads when a hotel is refused. The reason is never cut:
 * it is at most 300 characters, the name at most 150 here, and the sentence
 * then always fits in a notification.
 */
export function hotelRefusalMessage(hotelName: string, reason: string): string {
  return `Your hotel "${shortName(hotelName, HOTEL_NAME_MAX)}" was not approved. Reason: ${reason}`;
}

/**
 * The same for a room type. Its reason may be 500 characters, as long as a
 * whole notification, so the names give way and the reason never does:
 * first both names are shortened, then the hotel's name is left out, and a
 * reason that needs all the room goes alone under the title "Room type not
 * approved". The full reason is also kept on the room type.
 */
export function roomRefusalMessage(roomName: string, hotelName: string, reason: string): string {
  const withBoth = (room: string, hotel: string) =>
    `The room type "${room}" of your hotel "${hotel}" was not approved. Reason: ${reason}`;
  const forBoth = MESSAGE_MAX - withBoth('', '').length;
  if (forBoth >= 2 * NAME_MIN) {
    // A short name leaves its unused share to the other one.
    const half = Math.floor(forBoth / 2);
    const roomMax = Math.max(half, forBoth - hotelName.length);
    const room = shortName(roomName, roomMax);
    return withBoth(room, shortName(hotelName, Math.min(HOTEL_NAME_MAX, forBoth - room.length)));
  }

  const withRoom = (room: string) => `The room type "${room}" was not approved. Reason: ${reason}`;
  const forRoom = MESSAGE_MAX - withRoom('').length;
  if (forRoom >= NAME_MIN) return withRoom(shortName(roomName, forRoom));

  return reason;
}

/**
 * The in-app notifications hotels send. A notification is a courtesy: a
 * failure here is logged and never undoes the change that was just saved.
 * Each call is awaited so the notification exists when the request answers.
 */
@Injectable()
export class HotelNotifier {
  private readonly logger = new Logger(HotelNotifier.name);

  constructor(private readonly notifications: NotificationService) {}

  /** Vendor portal pages live under /vendor/<vendor slug>/. */
  private vendorLink(hotel: HotelRef): string {
    return `/vendor/${hotel.vendor.slug}/hotels/${hotel.id}`;
  }

  private adminLink(hotel: { id: string }): string {
    return `/admin/hotels/${hotel.id}`;
  }

  private async toVendor(
    hotel: HotelRef,
    type: 'SYSTEM' | 'ACTIVITY_APPROVED' | 'ACTIVITY_REJECTED',
    title: string,
    message: string,
  ): Promise<void> {
    try {
      await this.notifications.send({
        userId: hotel.vendor.userId,
        type,
        title,
        message,
        link: this.vendorLink(hotel),
      });
    } catch {
      this.logger.error(`Hotel notification to the vendor failed (${type})`);
    }
  }

  private async toAdmins(hotel: { id: string }, title: string, message: string): Promise<void> {
    try {
      await this.notifications.notifyAdmins({ type: 'SYSTEM', title, message, link: this.adminLink(hotel) });
    } catch {
      this.logger.error('Hotel notification to admins failed');
    }
  }

  /** An admin added a hotel to the vendor's account. */
  hotelAdded(hotel: HotelRef): Promise<void> {
    return this.toVendor(
      hotel,
      'SYSTEM',
      'Hotel added',
      `The hotel "${hotel.titleEn}" was added to your account. Open it to add the details and the rooms.`,
    );
  }

  /** An admin approved (ACTIVE) or refused (BLOCKED) the hotel. */
  hotelDecided(hotel: HotelRef, status: 'ACTIVE' | 'BLOCKED', reason?: string): Promise<void> {
    if (status === 'ACTIVE') {
      return this.toVendor(
        hotel,
        'ACTIVITY_APPROVED',
        'Hotel approved',
        `Your hotel "${hotel.titleEn}" has been approved.`,
      );
    }
    return this.toVendor(
      hotel,
      'ACTIVITY_REJECTED',
      'Hotel not approved',
      hotelRefusalMessage(hotel.titleEn, reason ?? ''),
    );
  }

  /** An admin approved or refused a room type. */
  roomTypeDecided(hotel: HotelRef, roomName: string, status: 'ACTIVE' | 'BLOCKED', reason?: string): Promise<void> {
    if (status === 'ACTIVE') {
      return this.toVendor(
        hotel,
        'ACTIVITY_APPROVED',
        'Room type approved',
        `The room type "${roomName}" of your hotel "${hotel.titleEn}" has been approved.`,
      );
    }
    return this.toVendor(
      hotel,
      'ACTIVITY_REJECTED',
      'Room type not approved',
      roomRefusalMessage(roomName, hotel.titleEn, reason ?? ''),
    );
  }

  /** A vendor added a room type. It waits for an admin. */
  roomTypeAdded(hotel: HotelRef, roomName: string): Promise<void> {
    return this.toAdmins(
      hotel,
      'New room type to review',
      `The hotel "${hotel.titleEn}" added the room type "${roomName}". It is waiting for approval.`,
    );
  }

  /**
   * A vendor edited what guests see on a live hotel, or saved a refused
   * hotel. A refused hotel goes back for review on any save, so `changed`
   * (the fields a guest sees) may be empty then: a new price is enough.
   */
  hotelEdited(hotel: HotelRef, changed: readonly string[], backToPending: boolean): Promise<void> {
    const what = inBrackets(changed);
    return backToPending
      ? this.toAdmins(
          hotel,
          'Hotel to review again',
          `The vendor edited the blocked hotel "${hotel.titleEn}"${what}. It is waiting for review again.`,
        )
      : this.toAdmins(
          hotel,
          'Live hotel edited',
          `The vendor edited the hotel "${hotel.titleEn}"${what}. The change was saved without a new review.`,
        );
  }

  /** The same for a room type. */
  roomTypeEdited(hotel: HotelRef, roomName: string, changed: readonly string[], backToPending: boolean): Promise<void> {
    const what = inBrackets(changed);
    return backToPending
      ? this.toAdmins(
          hotel,
          'Room type to review again',
          `The vendor edited the refused room type "${roomName}" of the hotel "${hotel.titleEn}"${what}. It is waiting for review again.`,
        )
      : this.toAdmins(
          hotel,
          'Approved room type edited',
          `The vendor edited the room type "${roomName}" of the hotel "${hotel.titleEn}"${what}. The change was saved without a new review.`,
        );
  }
}
