import { baseTemplate, escapeHtml, ctaButton, type RenderedEmail } from './base';
import type { EmailLanguage } from '../../common/utils/locale';
import { formatGuestLines, readGuestLines } from '../../bookings/guest-types';

export interface BookingConfirmationData {
  customerName: string;
  activityTitle: string;
  date: string;
  time?: string;
  guests: number;
  /** Guest lines (kids prices), shown instead of the plain count when present. */
  guestBreakdown?: unknown;
  totalAmount: string;
  currency: string;
  bookingId: string;
  locationAddress?: string;
  mapsLink?: string;
  /**
   * Wanasa points the customer will earn once the booking is COMPLETED (after
   * the event). Computed by the caller via LoyaltyService.computeEarnedPoints so
   * it exactly matches what will be awarded. Omit / 0 = don't show the reward
   * line (e.g. a booking fully paid with points earns nothing).
   */
  pointsToEarn?: number;
  /**
   * Paid add-ons chosen at booking time, already priced by the server
   * (quantity × unit price, charged once per booking). Omit / empty = no row.
   */
  addons?: { name: string; nameAr?: string; qty: number; total: string }[];
}

const STRINGS: Record<
  EmailLanguage,
  {
    subject: string;
    heading: string;
    greeting: (name: string) => string;
    preview: (activity: string) => string;
    labels: { reference: string; activity: string; date: string; time: string; guests: string; addons: string; total: string; location: string };
    mapsButton: string;
    viewButton: string;
    questions: string;
    points: { title: string; caption: string; unit: string };
  }
> = {
  EN: {
    subject: 'Booking Confirmed — AL Jadwal',
    heading: 'Booking Confirmed &#10003;',
    greeting: (name) => `Hi ${name}, your booking has been confirmed! Here are your details:`,
    preview: (activity) => `Your booking for ${activity} is confirmed!`,
    labels: { reference: 'Reference', activity: 'Activity', date: 'Date', time: 'Time', guests: 'Guests', addons: 'Add-ons', total: 'Total', location: 'Location' },
    mapsButton: 'Open in Google Maps',
    viewButton: 'View Booking',
    questions: 'If you have any questions, reply to this email and our team will help.',
    points: {
      title: 'Wanasa points on the way',
      caption: 'Added to your balance after your activity ends. 1 point = 1 QAR.',
      unit: 'points',
    },
  },
  AR: {
    subject: 'تأكيد الحجز — AL Jadwal',
    heading: 'تم تأكيد الحجز &#10003;',
    greeting: (name) => `مرحبًا ${name}، تم تأكيد حجزك! إليك التفاصيل:`,
    preview: (activity) => `تم تأكيد حجزك للنشاط ${activity}!`,
    labels: { reference: 'المرجع', activity: 'النشاط', date: 'التاريخ', time: 'الوقت', guests: 'الضيوف', addons: 'الإضافات', total: 'الإجمالي', location: 'الموقع' },
    mapsButton: 'افتح في خرائط Google',
    viewButton: 'عرض الحجز',
    questions: 'إذا كان لديك أي استفسار، يمكنك الرد على هذا البريد وسيساعدك فريقنا.',
    points: {
      title: 'نقاط ونسة في طريقها إليك',
      caption: 'تُضاف إلى رصيدك بعد انتهاء نشاطك. كل نقطة = 1 ريال.',
      unit: 'نقطة',
    },
  },
};

export function bookingConfirmationTemplate(
  data: BookingConfirmationData,
  locale: EmailLanguage = 'EN',
): RenderedEmail {
  const t = STRINGS[locale];
  const endAlign = locale === 'AR' ? 'left' : 'right';

  const name = escapeHtml(data.customerName);
  const activity = escapeHtml(data.activityTitle);
  const date = escapeHtml(data.date);
  const time = data.time ? escapeHtml(data.time) : null;
  // "2 Adults, 2 Kids (3-10), 1 Under 3" for a booking with kids prices.
  const guestsText = formatGuestLines(data.guestBreakdown, locale) ?? String(data.guests);
  const guests = escapeHtml(guestsText);
  const total = escapeHtml(data.totalAmount);
  const currency = escapeHtml(data.currency);
  const bookingId = escapeHtml(data.bookingId);
  const address = data.locationAddress ? escapeHtml(data.locationAddress) : null;
  const mapsLink = data.mapsLink || null;
  const viewUrl = `{{APP_URL}}/bookings/${bookingId}`;

  const addonsText = (data.addons ?? []).map((a) => `${locale === 'AR' && a.nameAr ? a.nameAr : a.name} × ${a.qty} — ${data.currency} ${a.total}`);
  const addonsRow = addonsText.length
    ? `<tr>
        <td style="padding: 10px 16px; font-family: Arial, sans-serif; font-size: 14px; color: #6b7280; border-bottom: 1px solid #f3f4f6; vertical-align: top;">${t.labels.addons}</td>
        <td style="padding: 10px 16px; font-family: Arial, sans-serif; font-size: 14px; color: #111827; font-weight: 600; border-bottom: 1px solid #f3f4f6; text-align: ${endAlign};">${addonsText.map(escapeHtml).join('<br>')}</td>
      </tr>`
    : '';

  const timeRow = time
    ? `<tr>
        <td style="padding: 10px 16px; font-family: Arial, sans-serif; font-size: 14px; color: #6b7280; border-bottom: 1px solid #f3f4f6;">${t.labels.time}</td>
        <td style="padding: 10px 16px; font-family: Arial, sans-serif; font-size: 14px; color: #111827; font-weight: 600; border-bottom: 1px solid #f3f4f6; text-align: ${endAlign};">${time}</td>
      </tr>`
    : '';

  const locationSection = address
    ? `
      <table role="presentation" cellspacing="0" cellpadding="0" border="0" width="100%" style="margin-top: 20px;">
        <tr>
          <td style="font-family: Arial, sans-serif; font-size: 14px; color: #6b7280; padding-bottom: 4px;">
            <strong style="color: #111827;">${t.labels.location}</strong>
          </td>
        </tr>
        <tr>
          <td style="font-family: Arial, sans-serif; font-size: 14px; color: #374151; padding-bottom: 8px;">
            ${address}
          </td>
        </tr>
        ${mapsLink ? `<tr><td>${ctaButton(t.mapsButton, mapsLink)}</td></tr>` : ''}
      </table>`
    : '';

  // Wanasa reward — shown only when the booking will earn points (a cash
  // booking); a points-paid booking earns 0 so this stays hidden. A branded
  // badge (points value) + a short line making clear the points land AFTER the
  // activity ends — not at booking time.
  const pointsValue = data.pointsToEarn && data.pointsToEarn > 0 ? data.pointsToEarn.toFixed(2) : null;
  const badgeCell = pointsValue
    ? `<td width="76" valign="middle" align="center" style="width: 76px; background-color: #7c3aed; border-radius: 10px; padding: 12px 6px;">
            <div style="font-family: Arial, sans-serif; font-size: 20px; font-weight: bold; color: #ffffff; line-height: 22px;">+${pointsValue}</div>
            <div style="font-family: Arial, sans-serif; font-size: 10px; font-weight: bold; color: #ede9fe; text-transform: uppercase; letter-spacing: 1px;">${t.points.unit}</div>
          </td>`
    : '';
  const textCell = pointsValue
    ? `<td valign="middle" style="padding: 0 14px;">
            <div style="font-family: Arial, sans-serif; font-size: 15px; font-weight: bold; color: #4c1d95; padding-bottom: 3px;">${t.points.title}</div>
            <div style="font-family: Arial, sans-serif; font-size: 13px; color: #6b7280; line-height: 19px;">${t.points.caption}</div>
          </td>`
    : '';
  const pointsSection = pointsValue
    ? `
      <table role="presentation" cellspacing="0" cellpadding="0" border="0" width="100%" style="margin-top: 16px; background-color: #faf5ff; border: 1px solid #e9d5ff; border-radius: 12px;">
        <tr>
          <td style="padding: 14px 16px;">
            <table role="presentation" cellspacing="0" cellpadding="0" border="0" width="100%">
              <tr>${locale === 'AR' ? textCell + badgeCell : badgeCell + textCell}</tr>
            </table>
          </td>
        </tr>
      </table>`
    : '';

  const content = `
    <table role="presentation" cellspacing="0" cellpadding="0" border="0" width="100%">
      <tr>
        <td style="font-family: Arial, sans-serif; font-size: 22px; font-weight: bold; color: #111827; padding-bottom: 8px;">
          ${t.heading}
        </td>
      </tr>
      <tr>
        <td style="font-family: Arial, sans-serif; font-size: 15px; color: #374151; padding-bottom: 24px; line-height: 22px;">
          ${t.greeting(name)}
        </td>
      </tr>
    </table>

    <!-- Booking details table -->
    <table role="presentation" cellspacing="0" cellpadding="0" border="0" width="100%" style="border: 1px solid #e5e7eb; border-radius: 8px; overflow: hidden;">
      <tr>
        <td style="padding: 10px 16px; font-family: Arial, sans-serif; font-size: 14px; color: #6b7280; border-bottom: 1px solid #f3f4f6;">${t.labels.reference}</td>
        <td style="padding: 10px 16px; font-family: Arial, sans-serif; font-size: 14px; color: #111827; font-weight: 600; border-bottom: 1px solid #f3f4f6; text-align: ${endAlign}; font-variant-numeric: tabular-nums;">${bookingId}</td>
      </tr>
      <tr>
        <td style="padding: 10px 16px; font-family: Arial, sans-serif; font-size: 14px; color: #6b7280; border-bottom: 1px solid #f3f4f6;">${t.labels.activity}</td>
        <td style="padding: 10px 16px; font-family: Arial, sans-serif; font-size: 14px; color: #111827; font-weight: 600; border-bottom: 1px solid #f3f4f6; text-align: ${endAlign};">${activity}</td>
      </tr>
      <tr>
        <td style="padding: 10px 16px; font-family: Arial, sans-serif; font-size: 14px; color: #6b7280; border-bottom: 1px solid #f3f4f6;">${t.labels.date}</td>
        <td style="padding: 10px 16px; font-family: Arial, sans-serif; font-size: 14px; color: #111827; font-weight: 600; border-bottom: 1px solid #f3f4f6; text-align: ${endAlign};">${date}</td>
      </tr>
      ${timeRow}
      <tr>
        <td style="padding: 10px 16px; font-family: Arial, sans-serif; font-size: 14px; color: #6b7280; border-bottom: 1px solid #f3f4f6;">${t.labels.guests}</td>
        <td style="padding: 10px 16px; font-family: Arial, sans-serif; font-size: 14px; color: #111827; font-weight: 600; border-bottom: 1px solid #f3f4f6; text-align: ${endAlign};">${guests}</td>
      </tr>
      ${addonsRow}
      <tr style="background-color: #f0f9ff;">
        <td style="padding: 12px 16px; font-family: Arial, sans-serif; font-size: 15px; color: #0284c7; font-weight: bold;">${t.labels.total}</td>
        <td style="padding: 12px 16px; font-family: Arial, sans-serif; font-size: 15px; color: #0284c7; font-weight: bold; text-align: ${endAlign};">${currency} ${total}</td>
      </tr>
    </table>

    ${pointsSection}

    ${locationSection}

    ${ctaButton(t.viewButton, viewUrl)}

    <table role="presentation" cellspacing="0" cellpadding="0" border="0" width="100%">
      <tr>
        <td style="font-family: Arial, sans-serif; font-size: 13px; color: #9ca3af; text-align: center; padding-top: 8px;">
          ${t.questions}
        </td>
      </tr>
    </table>`;

  const L = t.labels;
  const text = [
    t.greeting(data.customerName),
    '',
    `${L.reference}: ${data.bookingId}`,
    `${L.activity}: ${data.activityTitle}`,
    `${L.date}: ${data.date}`,
    ...(data.time ? [`${L.time}: ${data.time}`] : []),
    `${L.guests}: ${guestsText}`,
    ...(addonsText.length ? [`${L.addons}: ${addonsText.join('; ')}`] : []),
    `${L.total}: ${data.currency} ${data.totalAmount}`,
    ...(data.pointsToEarn && data.pointsToEarn > 0
      ? ['', `${t.points.title}: +${data.pointsToEarn.toFixed(2)} ${t.points.unit} — ${t.points.caption}`]
      : []),
    ...(data.locationAddress ? ['', `${L.location}: ${data.locationAddress}`] : []),
    ...(data.mapsLink ? [data.mapsLink] : []),
    '',
    `${t.viewButton}: ${viewUrl}`,
    '',
    t.questions,
  ].join('\n');

  return {
    subject: t.subject,
    html: baseTemplate(content, { locale, previewText: t.preview(data.activityTitle) }),
    text,
  };
}
