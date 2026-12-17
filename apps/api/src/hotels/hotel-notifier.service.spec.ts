/**
 * The notifications hotels send, and the one rule that matters most here:
 * a vendor always reads the whole reason of a refusal. A notification holds
 * 500 characters, so a long name gives way and the reason never does.
 */

import { HOTEL_REFUSAL_REASON_MAX, ROOM_REFUSAL_REASON_MAX } from './hotel-constants';
import {
  changedLabels,
  hotelRefusalMessage,
  HotelNotifier,
  roomRefusalMessage,
  shortName,
} from './hotel-notifier.service';

/** What NotificationService keeps of a message. */
const MESSAGE_MAX = 500;

const HOTEL = {
  id: 'hotel-1',
  titleEn: 'Sea Hotel',
  vendor: { userId: 'user-1', slug: 'sea-hotels' },
};

function build() {
  const notifications = {
    send: jest.fn().mockResolvedValue(undefined),
    notifyAdmins: jest.fn().mockResolvedValue(undefined),
  };
  // The notifier only needs these two calls of the real service.
  const sut = new HotelNotifier(notifications as never);
  return { sut, notifications };
}

/** The message of the only notification that was sent. */
const sentMessage = (fn: jest.Mock): string => fn.mock.calls[0][0].message; // reads the test double

describe('shortName', () => {
  it('leaves a name that fits as it is', () => {
    expect(shortName('Sea Hotel', 9)).toBe('Sea Hotel');
    expect(shortName('', 5)).toBe('');
  });

  it('cuts a longer name and ends it with "…"', () => {
    expect(shortName('Sea Hotel Doha', 9)).toBe('Sea Hote…');
    expect(shortName('Sea Hotel Doha', 9)).toHaveLength(9);
    expect(shortName('Sea Hotel', 1)).toBe('…');
    expect(shortName('Sea Hotel', 0)).toBe('');
  });
});

describe('hotelRefusalMessage', () => {
  it('names the hotel and gives the reason', () => {
    expect(hotelRefusalMessage('Sea Hotel', 'The photos are not of this hotel.')).toBe(
      'Your hotel "Sea Hotel" was not approved. Reason: The photos are not of this hotel.',
    );
  });

  it('fits the longest name and the longest reason in one notification', () => {
    const reason = `${'r'.repeat(HOTEL_REFUSAL_REASON_MAX - 4)} end`;
    const message = hotelRefusalMessage('H'.repeat(200), reason);
    expect(message.length).toBeLessThanOrEqual(MESSAGE_MAX);
    expect(message.endsWith(`Reason: ${reason}`)).toBe(true);
    // The name is the part that was cut.
    expect(message).toContain(`"${'H'.repeat(149)}…"`);
  });

  it('keeps a name of up to 150 characters whole', () => {
    const name = 'H'.repeat(150);
    expect(hotelRefusalMessage(name, 'x')).toContain(`"${name}"`);
  });
});

describe('roomRefusalMessage', () => {
  it('names the room type and the hotel when there is room', () => {
    expect(roomRefusalMessage('Deluxe King', 'Sea Hotel', 'The photos show another room.')).toBe(
      'The room type "Deluxe King" of your hotel "Sea Hotel" was not approved. Reason: The photos show another room.',
    );
  });

  it('never cuts the reason, whatever its length and the length of the names', () => {
    const names = [
      ['Deluxe King', 'Sea Hotel'],
      ['R'.repeat(120), 'H'.repeat(200)],
      ['R'.repeat(120), 'Sea'],
      ['King', 'H'.repeat(200)],
    ];
    for (const [room, hotel] of names) {
      for (let length = 1; length <= ROOM_REFUSAL_REASON_MAX; length += 1) {
        const reason = `${'r'.repeat(length - 1)}!`;
        const message = roomRefusalMessage(room, hotel, reason);
        expect(message.length).toBeLessThanOrEqual(MESSAGE_MAX);
        expect(message.endsWith(reason)).toBe(true);
      }
    }
  });

  it('shortens both names first', () => {
    const message = roomRefusalMessage('R'.repeat(120), 'H'.repeat(200), 'r'.repeat(300));
    expect(message).toMatch(/^The room type "R+…" of your hotel "H+…" was not approved\. Reason: r{300}$/);
    expect(message.length).toBeLessThanOrEqual(MESSAGE_MAX);
  });

  it('gives a short name its full length and the rest to the other name', () => {
    const message = roomRefusalMessage('King', 'H'.repeat(200), 'r'.repeat(300));
    expect(message).toContain('The room type "King" of your hotel "H');
    expect(message).toHaveLength(MESSAGE_MAX);
  });

  it('leaves the hotel out when the reason needs the room', () => {
    const message = roomRefusalMessage('Deluxe King', 'Sea Hotel', 'r'.repeat(440));
    expect(message).toBe(`The room type "Deluxe King" was not approved. Reason: ${'r'.repeat(440)}`);
  });

  it('sends the reason alone when it is as long as a whole notification', () => {
    const reason = 'r'.repeat(ROOM_REFUSAL_REASON_MAX);
    expect(roomRefusalMessage('Deluxe King', 'Sea Hotel', reason)).toBe(reason);
  });
});

describe('HotelNotifier: a refusal', () => {
  it('tells the vendor the whole reason for a hotel', async () => {
    const { sut, notifications } = build();
    const reason = 'r'.repeat(HOTEL_REFUSAL_REASON_MAX);
    await sut.hotelDecided({ ...HOTEL, titleEn: 'H'.repeat(200) }, 'BLOCKED', reason);
    expect(notifications.send).toHaveBeenCalledWith({
      userId: 'user-1',
      type: 'ACTIVITY_REJECTED',
      title: 'Hotel not approved',
      message: expect.stringMatching(new RegExp(`Reason: r{${HOTEL_REFUSAL_REASON_MAX}}$`)),
      link: '/vendor/sea-hotels/hotels/hotel-1',
    });
    expect(sentMessage(notifications.send).length).toBeLessThanOrEqual(MESSAGE_MAX);
  });

  it('tells the vendor the whole reason for a room type', async () => {
    const { sut, notifications } = build();
    const reason = 'r'.repeat(ROOM_REFUSAL_REASON_MAX);
    await sut.roomTypeDecided({ ...HOTEL, titleEn: 'H'.repeat(200) }, 'R'.repeat(120), 'BLOCKED', reason);
    expect(notifications.send).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'ACTIVITY_REJECTED', title: 'Room type not approved', message: reason }),
    );
  });

  it('keeps the usual sentences for an approval', async () => {
    const { sut, notifications } = build();
    await sut.hotelDecided(HOTEL, 'ACTIVE');
    await sut.roomTypeDecided(HOTEL, 'Deluxe King', 'ACTIVE');
    expect(notifications.send.mock.calls.map(([sent]) => sent.message)).toEqual([ // reads the test double
      'Your hotel "Sea Hotel" has been approved.',
      'The room type "Deluxe King" of your hotel "Sea Hotel" has been approved.',
    ]);
  });
});

describe('HotelNotifier: a vendor edit', () => {
  it('names the fields that changed, each label once', async () => {
    expect(changedLabels(['titleEn', 'gallery', 'locationLat', 'locationLng'])).toBe(
      'English name, photos, map location',
    );
    const { sut, notifications } = build();
    await sut.hotelEdited(HOTEL, ['titleEn', 'gallery'], false);
    expect(sentMessage(notifications.notifyAdmins)).toBe(
      'The vendor edited the hotel "Sea Hotel" (English name, photos). The change was saved without a new review.',
    );
  });

  it('writes no empty brackets when a refused hotel is saved with no field a guest sees', async () => {
    const { sut, notifications } = build();
    await sut.hotelEdited(HOTEL, [], true);
    expect(notifications.notifyAdmins).toHaveBeenCalledWith({
      type: 'SYSTEM',
      title: 'Hotel to review again',
      message: 'The vendor edited the blocked hotel "Sea Hotel". It is waiting for review again.',
      link: '/admin/hotels/hotel-1',
    });
  });

  it('does the same for a refused room type', async () => {
    const { sut, notifications } = build();
    await sut.roomTypeEdited(HOTEL, 'Deluxe King', [], true);
    await sut.roomTypeEdited(HOTEL, 'Deluxe King', ['photos'], true);
    expect(notifications.notifyAdmins.mock.calls.map(([sent]) => sent.message)).toEqual([ // reads the test double
      'The vendor edited the refused room type "Deluxe King" of the hotel "Sea Hotel". It is waiting for review again.',
      'The vendor edited the refused room type "Deluxe King" of the hotel "Sea Hotel" (photos). It is waiting for review again.',
    ]);
  });

  it('does not fail the request when a notification cannot be sent', async () => {
    const { sut, notifications } = build();
    notifications.notifyAdmins.mockRejectedValue(new Error('down')); // the test double fails
    notifications.send.mockRejectedValue(new Error('down')); // the test double fails
    await expect(sut.hotelEdited(HOTEL, [], true)).resolves.toBeUndefined();
    await expect(sut.hotelDecided(HOTEL, 'BLOCKED', 'No.')).resolves.toBeUndefined();
  });
});
