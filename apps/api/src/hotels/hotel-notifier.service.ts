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
      `Your hotel "${hotel.titleEn}" was not approved. Reason: ${reason}`,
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
      `The room type "${roomName}" of your hotel "${hotel.titleEn}" was not approved. Reason: ${reason}`,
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

  /** A vendor edited what guests see on a hotel. */
  hotelEdited(hotel: HotelRef, changed: readonly string[], backToPending: boolean): Promise<void> {
    const what = changedLabels(changed);
    return backToPending
      ? this.toAdmins(
          hotel,
          'Hotel to review again',
          `The vendor edited the blocked hotel "${hotel.titleEn}" (${what}). It is waiting for review again.`,
        )
      : this.toAdmins(
          hotel,
          'Live hotel edited',
          `The vendor edited the hotel "${hotel.titleEn}" (${what}). The change was saved without a new review.`,
        );
  }

  /** A vendor edited what guests see on a room type. */
  roomTypeEdited(hotel: HotelRef, roomName: string, changed: readonly string[], backToPending: boolean): Promise<void> {
    const what = changedLabels(changed);
    return backToPending
      ? this.toAdmins(
          hotel,
          'Room type to review again',
          `The vendor edited the refused room type "${roomName}" of the hotel "${hotel.titleEn}" (${what}). It is waiting for review again.`,
        )
      : this.toAdmins(
          hotel,
          'Approved room type edited',
          `The vendor edited the room type "${roomName}" of the hotel "${hotel.titleEn}" (${what}). The change was saved without a new review.`,
        );
  }
}
