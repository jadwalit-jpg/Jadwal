'use client';

/**
 * Interactive / animated body of the bespoke "Red Sea Escape" landing page.
 * Holds: Framer-Motion scroll reveals (whileInView) and the mobile sticky CTA
 * that slides up once the hero has scrolled out of view.
 *
 * Fonts (Playfair_Display + Noto_Naskh_Arabic) are loaded in page.tsx via
 * next/font and applied as the `--font-redsea-serif` / `--font-redsea-ar` CSS
 * variables on the page wrapper, so this component just references them with
 * `font-[family-name:var(--font-redsea-serif)]`.
 *
 * The words are in `_copy.ts`, in English and in Arabic. /ar/redsea is the
 * Arabic page: Arabic copy, the Arabic face, and no capitals or letter-spacing.
 */

import { useEffect, useRef, useState } from 'react';
import Image from 'next/image';
import { usePathname } from 'next/navigation';
import { motion } from 'framer-motion';
import { Sparkles } from 'lucide-react';
import { fbTrack } from '@/lib/fb-pixel';
import { whatsappHref } from '@/lib/whatsapp';
import { stripLocalePrefix } from '@/lib/locale-path';
import { useBottomBarSpace } from '@/lib/bottom-bar';
import { currencyLabel } from '@/lib/money';
import { ar, en, type RedSeaCopy } from './_copy';

// Same number + wa.me format as the floating WhatsApp button (lib/whatsapp.ts).
// The "DM us" pre-fill is unchanged.
const WA = whatsappHref('RED SEA');

/**
 * Per-package WhatsApp deep link (item 5): the pre-filled message names the
 * package and points back to the Red Sea page, in the page's language.
 */
function packageWhatsappHref(tier: (typeof TIERS)[number], isAr: boolean): string {
  const pkg = `${tier.name} ${tier.room} (3 nights)`;
  const text = isAr
    ? `مرحباً الجدول، أرغب بالاستفسار عن باقة البحر الأحمر: ${tier.name} ${tier.room} (3 ليالٍ). أرجو إرسال التفاصيل. https://jadwal.qa/ar/redsea`
    : `Hi AL Jadwal, I'm interested in the Red Sea package: ${pkg}. Please send me details. https://jadwal.qa/redsea`;
  return whatsappHref(text);
}

// Meta Pixel conversion for the WhatsApp CTA — the page's primary goal is a
// WhatsApp inquiry, so a click is a Lead. No-ops unless the pixel loaded after
// cookie consent (see lib/fb-pixel.ts). Opens in a new tab, so the beacon has
// time to send from the still-open page.
function trackWhatsappLead() {
  fbTrack('Lead', { content_name: 'Red Sea Escape', content_category: 'redsea' });
}

/** Shared scroll-reveal wrapper — matches the .reveal CSS (fade + rise). */
function Reveal({ children, className = '' }: { children: React.ReactNode; className?: string }) {
  return (
    <motion.div
      initial={{ opacity: 0, y: 22 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, amount: 0.2 }}
      transition={{ duration: 0.7, ease: 'easeOut' }}
      className={className}
    >
      {children}
    </motion.div>
  );
}

const serif = 'font-[family-name:var(--font-redsea-serif)]';
const arFont = 'font-[family-name:var(--font-redsea-ar)]';

/**
 * The small gold line above a heading. The English page pairs the Latin label
 * with a short Arabic line (`accent`); the Arabic page shows its own label
 * alone. On phones the Latin label is 14px (it was 11px), a little tighter so
 * it still shares one line with the Arabic at 390px.
 */
function Eyebrow({ text, accent, isAr }: { text: string; accent: string; isAr: boolean }) {
  const line =
    'flex flex-wrap items-center justify-center gap-x-[0.7em] gap-y-1 text-[clamp(11px,1.4vw,13px)] font-bold text-[#B8965A]';
  const arabic = `${arFont} text-[1.35em] font-medium tracking-normal`;
  if (isAr) {
    return (
      <p className={line}>
        <span className={arabic}>{text}</span>
      </p>
    );
  }
  return (
    <p className={`${line} uppercase`}>
      <span className="ps-[0.32em] tracking-[0.32em] max-sm:ps-[0.22em] max-sm:text-[14px] max-sm:tracking-[0.22em]">
        {text}
      </span>
      <span className="opacity-70 max-sm:text-[14px]">·</span>
      <span className={arabic} dir="rtl">
        {accent}
      </span>
    </p>
  );
}

/** WhatsApp brand mark (Simple Icons, CC0) — same path as components/whatsapp-float.tsx. */
function WhatsAppGlyph() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false" className="h-4 w-4 fill-white shrink-0">
      <path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 0 1-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 0 1-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 0 1 2.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0 0 12.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 0 0 5.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 0 0-3.48-8.413Z" />
    </svg>
  );
}

function GoldButton({ label, isAr, className = '' }: { label: string; isAr: boolean; className?: string }) {
  return (
    <a
      href={WA}
      target="_blank"
      rel="noopener noreferrer"
      onClick={trackWhatsappLead}
      className={`inline-flex items-center gap-[0.7em] bg-[#B8965A] px-8 py-[17px] font-bold text-white transition-[transform,background] duration-300 hover:-translate-y-0.5 hover:bg-[#D4AF6E] ${
        isAr ? 'text-base' : 'text-sm uppercase tracking-[0.12em]'
      } ${className}`}
    >
      <Sparkles className="h-[1.15em] w-[1.15em]" aria-hidden="true" /> {label}
    </a>
  );
}

/**
 * The phone-only WhatsApp bar. It is on the page only while it is shown: it
 * publishes its height so the cookie banner and toasts sit above it, and they
 * must not make room for a bar that is still off screen (the hero has its own
 * button). `jadwal-bar-safe` keeps the button clear of the iPhone home
 * indicator.
 *
 * It slides in with the site's own CSS animation (the one toasts use), so
 * this page needs nothing more from the motion library than it already had.
 * When the hero comes back into view the bar is simply taken away.
 */
function StickyCta({ children }: { children: React.ReactNode }) {
  const barRef = useBottomBarSpace<HTMLDivElement>();
  return (
    <div
      ref={barRef}
      className="jadwal-bar-safe animate-slide-in-up fixed inset-x-0 bottom-0 z-40 border-t border-[#B8965A]/35 bg-[#141A26]/95 px-4 pt-4 backdrop-blur-md sm:hidden"
    >
      {children}
    </div>
  );
}

/**
 * Room at the end of the page on phones, so the last lines can be read above
 * the bar: the bar's height plus the footer's usual 40px. The bar is 16px, the
 * button (56px at most) and its safe-area padding. That sum is there from the
 * first paint, so the page does not grow when the bar appears; the height the
 * bar publishes takes over only if the bar is ever taller.
 */
const BAR_CLEARANCE =
  'max-sm:pb-[calc(max(var(--jadwal-bottom-bar,0px),4.5rem+max(0.75rem,env(safe-area-inset-bottom,0px)))+2.5rem)]';

const TIERS = [
  { name: 'Essential', room: 'Classic Resort View', price: 'QAR 12,060', voucher: 'SAR 1,000', feature: false },
  { name: 'Premier', room: 'Classic Lagoon View', price: 'QAR 13,000', voucher: 'SAR 1,500', feature: false },
  { name: 'Signature', room: 'Classic Sea View', price: 'QAR 13,500', voucher: 'SAR 1,500', feature: true },
  { name: 'Iconic', room: 'Classic Beachfront', price: 'QAR 15,200', voucher: 'SAR 2,500', feature: false },
];

// The experience names come from the copy; the prices are data and stay here.
function experiences(c: RedSeaCopy) {
  const { underwater, water, land } = c.days;
  return [
    {
      k: underwater.label,
      t: underwater.title,
      by: underwater.by,
      items: [
        [underwater.snorkel, 'SAR 650'],
        [underwater.dive, 'SAR 1,400'],
        [underwater.boat, 'SAR 2,000/hr'],
      ],
    },
    {
      k: water.label,
      t: water.title,
      by: water.by,
      items: [
        [water.yoga, 'SAR 250'],
        [water.seabob, 'SAR 650'],
        [water.esurf, 'SAR 850'],
      ],
    },
    {
      k: land.label,
      t: land.title,
      by: land.by,
      items: [
        [land.hike, 'SAR 350'],
        [land.actionPass, 'SAR 900'],
        [land.astronomy, 'SAR 700'],
      ],
    },
  ];
}

/**
 * Prices are written once, the English way ("QAR 12,060", "SAR 2,000/hr"), and
 * the English page prints them as written. The Arabic page shows the same
 * amount with the Arabic currency name after it: "12,060 ر.ق". Display only.
 */
function priceLabel(price: string, c: RedSeaCopy, isAr: boolean): string {
  const parts = /^([A-Z]{3}) ([\d,]+)(\/hr)?$/.exec(price);
  if (!parts) return price;
  const [, code, amount, perHour] = parts;
  const money = isAr ? `${amount} ${currencyLabel(code, 'ar')}` : `${code} ${amount}`;
  return perHour ? c.days.perHour.replace('{{price}}', money) : money;
}

export default function RedSeaClient() {
  const [showSticky, setShowSticky] = useState(false);
  const heroRef = useRef<HTMLElement | null>(null);
  // /ar/redsea → the Arabic page: Arabic copy, pre-filled WhatsApp message and
  // labels. Same URL-is-the-source-of-truth rule as LocaleLink.
  const pathname = usePathname();
  const isAr = stripLocalePrefix(pathname ?? '/').lang === 'ar';
  const c = isAr ? ar : en;

  // Arabic has no capital letters and its letters join, so the Arabic page
  // drops `uppercase` and every letter-spacing (spacing pulls the letters
  // apart), has no italics, and sets headings in the page's Arabic face with
  // taller lines for the marks above and below the letters.
  const caps = (tracking: string) => (isAr ? '' : `uppercase ${tracking}`);
  const spaced = (tracking: string) => (isAr ? '' : tracking);
  const display = isAr ? arFont : serif;
  const h2 = `${display} text-[clamp(30px,5.4vw,52px)] font-semibold ${
    isAr ? 'leading-[1.4]' : 'leading-[1.08] tracking-[-0.01em]'
  }`;
  // The coloured part of a heading. In Arabic it stays whole when the line wraps.
  const accent = isAr ? 'inline-block' : 'italic font-medium';
  // Names, numbers and links that stay in Latin letters keep the site's own face.
  const latin = isAr ? 'font-outfit' : '';

  useEffect(() => {
    const hero = heroRef.current;
    if (!hero) return;
    const io = new IntersectionObserver(
      ([entry]) => setShowSticky(!entry.isIntersecting),
      { threshold: 0 },
    );
    io.observe(hero);
    return () => io.disconnect();
  }, []);

  return (
    <div className={isAr ? arFont : undefined}>
      {/* ===================== HERO ===================== */}
      <header
        ref={heroRef}
        className="relative flex min-h-[100svh] flex-col items-center justify-center overflow-hidden bg-[#1A2230] px-0 pb-24 pt-[120px] text-center text-[#FAF7F2]"
      >
        <Image
          src="/redsea/redsea-1.webp"
          alt={c.hero.imageAlt}
          fill
          priority
          sizes="100vw"
          // Served directly (no on-the-fly AVIF re-encode). The source is an
          // already-optimized 134KB WebP, so Next's optimizer only added a slow
          // first-request AVIF encode (blank hero until done → a refresh then
          // showed the cached variant) for negligible byte savings. Direct +
          // priority-preloaded + Cloudflare-cached as a static asset = instant,
          // reliable first paint. The blur placeholder fills the sub-second wait.
          unoptimized
          placeholder="blur"
          blurDataURL="data:image/webp;base64,UklGRmIAAABXRUJQVlA4IFYAAADwAQCdASoQAAsAA4BaJbACdAEMV6mMNAAA/kEsITIlDMAInddVuhlmajApNI3hyqf6n0DE/WDz5W2kg/5IxZ+CdNRcUeHEXOYCqDOvDM1p9ub+PoAAAA=="
          className="object-cover object-[center_38%]"
        />
        <div className="absolute inset-0 bg-gradient-to-b from-[#141A26]/[0.78] via-[#141A26]/[0.38] to-[#141A26]/[0.88]" />
        <div className="pointer-events-none absolute inset-[clamp(16px,3vw,30px)] border-[1.5px] border-[#B8965A]/55" />

        <div className="relative max-w-[840px] px-[26px]">
          <Eyebrow isAr={isAr} text={c.hero.eyebrow} accent="جدول يقدّم" />
          <h1
            className={`${display} mt-[0.32em] text-[clamp(46px,11vw,104px)] font-semibold ${
              isAr ? 'leading-[1.3]' : 'leading-none tracking-[-0.015em]'
            }`}
          >
            {c.hero.titleLead} <span className={`${accent} text-[#D4AF6E]`}>{c.hero.titleAccent}</span>
          </h1>
          {/* The Arabic page already has this line as its title. */}
          {isAr ? null : (
            <p className={`${arFont} mt-[0.45em] text-[clamp(22px,5vw,40px)] font-medium leading-[1.7] text-[#FAF7F2]/95`} dir="rtl">
              رحلة البحر الأحمر.
            </p>
          )}
          <p
            className={`mt-[30px] font-medium text-[#FAF7F2]/80 ${
              isAr ? 'text-[clamp(15px,2vw,17px)]' : 'text-[clamp(13px,2vw,16px)] uppercase tracking-[0.12em] max-sm:text-[14px]'
            }`}
          >
            {c.hero.tagline}
          </p>
          <div className="mt-[42px] flex flex-col items-center gap-4">
            <GoldButton isAr={isAr} label={c.cta} />
            {/* On phones the number is a 44px tap target; the negative margin
                keeps the line where it was. */}
            <p className={`text-[13px] text-[#FAF7F2]/60 max-sm:-my-3 ${spaced('tracking-[0.06em]')}`}>
              {c.hero.orMessage}{' '}
              <a
                href={WA}
                target="_blank"
                rel="noopener noreferrer"
                dir="ltr"
                className={`text-[#FAF7F2]/85 max-sm:inline-flex max-sm:min-h-11 max-sm:items-center ${latin}`}
              >
                <span className="border-b border-[#B8965A]/50">+974 7749 9399</span>
              </a>
            </p>
          </div>
        </div>

        <div
          className={`absolute bottom-[34px] left-1/2 flex -translate-x-1/2 flex-col items-center gap-2 text-[11px] text-[#FAF7F2]/55 ${caps('tracking-[0.3em]')}`}
        >
          <span className="block h-[34px] w-px bg-gradient-to-b from-[#B8965A]/70 to-transparent" />
          {c.hero.discover}
        </div>
      </header>

      {/* ===================== PROPOSITION ===================== */}
      <section className="bg-[#FAF7F2] px-[clamp(22px,5vw,56px)] py-[clamp(64px,9vw,112px)]">
        <Reveal className="mx-auto max-w-[1120px]">
          <div className="mx-auto max-w-[760px] text-center">
            <Eyebrow isAr={isAr} text={c.idea.eyebrow} accent="الفكرة" />
            <h2 className={`${h2} mt-5`}>
              {c.idea.title1}
              <br />
              <span className={`${accent} text-[#B8965A]`}>{c.idea.title2}</span>
            </h2>
            {/* The Arabic page already has this line as its heading. */}
            {isAr ? null : (
              <p className={`${arFont} mx-auto mt-[14px] text-[clamp(19px,3.6vw,30px)] font-medium leading-[1.7] text-[#4A4A4A]`} dir="rtl">
                أخبرنا بما تحب · ونتولّى الباقي
              </p>
            )}
            <p className="mx-auto mt-[30px] max-w-[620px] text-[clamp(16px,2.3vw,19px)] leading-[1.7] text-[#4A4A4A]">
              {c.idea.body}
            </p>
          </div>
          <div className="mt-[54px] flex flex-col flex-wrap border-y border-[#E5E5E5] sm:flex-row sm:justify-center">
            {[
              ['2.5', c.stats.hours, c.stats.directFlight],
              ['3', c.stats.perWeek, c.stats.flightDays],
              ['3', '', c.stats.nights],
            ].map(([n, unit, label], i) => (
              <div
                key={label}
                className={`min-w-[140px] flex-1 px-[18px] py-[30px] text-center ${i > 0 ? 'border-t border-[#E5E5E5] sm:border-s sm:border-t-0' : ''}`}
              >
                <div className={`${display} text-[clamp(34px,5vw,46px)] font-semibold leading-none text-[#1A2230]`}>
                  {n}
                  {unit ? <small className="text-[0.5em]"> {unit}</small> : null}
                </div>
                <div className={`mt-3 text-[12px] text-[#6B6B6B] ${caps('tracking-[0.16em]')}`}>{label}</div>
              </div>
            ))}
          </div>
        </Reveal>
      </section>

      {/* ===================== INCLUDED ===================== */}
      <section className="bg-[#1A2230] px-[clamp(22px,5vw,56px)] py-[clamp(64px,9vw,112px)] text-[#FAF7F2]">
        <Reveal className="mx-auto max-w-[1120px]">
          <div className="mx-auto max-w-[760px] text-center">
            <Eyebrow isAr={isAr} text={c.included.eyebrow} accent="تشمل كل رحلة" />
            <h2 className={`${h2} mt-5 text-white`}>{c.included.title}</h2>
          </div>
          <div className="mx-auto mt-[52px] max-w-[760px]">
            {c.included.items.map(([bold, rest], i) => (
              <div
                key={bold}
                className={`flex items-baseline gap-[22px] border-b border-white/10 py-6 ${i === 0 ? 'border-t' : ''}`}
              >
                <span className={`${serif} flex-none translate-y-0.5 text-[20px] leading-none text-[#D4AF6E]`}>—</span>
                <span className="min-w-0 text-[clamp(16px,2.3vw,19px)] text-[#FAF7F2]/90">
                  <b className="font-semibold text-white">{bold}</b>
                  {rest}
                </span>
              </div>
            ))}
          </div>
        </Reveal>
      </section>

      {/* ===================== TIERS ===================== */}
      <section id="views" className="bg-[#FAF7F2] px-[clamp(22px,5vw,56px)] py-[clamp(64px,9vw,112px)]">
        <Reveal className="mx-auto max-w-[1120px]">
          <div className="mx-auto max-w-[760px] text-center">
            <Eyebrow isAr={isAr} text={c.tiers.eyebrow} accent="اختر إطلالتك" />
            <h2 className={`${h2} mt-5`}>{c.tiers.title}</h2>
            <p className={`mt-[18px] text-[13px] text-[#6B6B6B] ${caps('tracking-[0.14em]')}`}>{c.tiers.note}</p>
          </div>
          <div className="mt-[50px] grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {TIERS.map((t) => (
              // The whole card is ONE WhatsApp link (item 5) — a nested <a>
              // would be invalid HTML, so the "Enquire on WhatsApp" control
              // below is a styled span inside the same link. Opens in a new
              // tab with a pre-filled message naming the package.
              <a
                key={t.name}
                href={packageWhatsappHref(t, isAr)}
                target="_blank"
                rel="noopener noreferrer"
                onClick={trackWhatsappLead}
                aria-label={
                  isAr
                    ? `استفسر عبر واتساب عن باقة ${t.name} ${t.room}`
                    : `Enquire on WhatsApp about the ${t.name} ${t.room} package`
                }
                className={`group relative flex min-w-0 flex-col p-[34px_26px_30px] no-underline transition-[transform,box-shadow] duration-300 hover:-translate-y-1 hover:shadow-[0_18px_40px_-24px_rgba(26,34,48,0.35)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#B8965A] ${
                  t.feature ? 'border-[1.5px] border-[#B8965A] bg-[#F4EFE6]' : 'border border-[#E5E5E5] bg-white'
                }`}
              >
                {t.feature ? (
                  <div
                    className={`absolute -top-[11px] left-1/2 -translate-x-1/2 whitespace-nowrap bg-[#B8965A] px-[14px] py-1.5 text-[10px] font-bold text-white ${caps('tracking-[0.16em]')}`}
                  >
                    {c.tiers.mostChosen}
                  </div>
                ) : null}
                {/* Package and room names are brand names: Latin letters in both languages. */}
                <div className={`${serif} text-[26px] font-semibold text-[#1A2230]`}>{t.name}</div>
                <div className={`mt-1.5 min-h-[34px] text-[13px] text-[#6B6B6B] ${spaced('tracking-[0.06em]')} ${latin}`}>{t.room}</div>
                <div className={`${display} mt-5 text-[30px] font-semibold leading-none text-[#0F1419]`}>
                  {priceLabel(t.price, c, isAr)}
                </div>
                <div className={`mt-2 text-[12px] text-[#6B6B6B] ${caps('tracking-[0.12em]')}`}>{c.tiers.perCouple}</div>
                <div
                  className={`mt-[22px] border-t border-[#E5E5E5] pt-[18px] leading-[1.5] text-[#4A4A4A] ${isAr ? 'text-[15px]' : 'text-[13.5px]'}`}
                >
                  {c.tiers.credit} <b className="font-bold text-[#B8965A]">{priceLabel(t.voucher, c, isAr)}</b>
                </div>
                {/* On phones the label is 14px. Below 360px that is wider than
                    the card, so it gets less side padding and letter-spacing
                    there; if it still wraps, the lines are centred. Centring
                    is phone-only so the wrapped desktop label stays as it was. */}
                <span
                  className={`mt-5 inline-flex items-center justify-center gap-2 bg-[#25D366] px-4 py-3 font-bold text-white transition-[background] duration-300 group-hover:bg-[#1ebe5b] max-sm:text-center ${
                    isAr ? 'text-[15px]' : 'text-[12px] uppercase tracking-[0.12em] max-[360px]:px-2 max-[360px]:tracking-[0.04em]'
                  }`}
                >
                  <WhatsAppGlyph />
                  {c.tiers.enquire}
                </span>
              </a>
            ))}
          </div>
        </Reveal>
      </section>

      {/* ===================== DESIGN YOUR DAYS ===================== */}
      <section className="bg-[#141A26] px-[clamp(22px,5vw,56px)] py-[clamp(64px,9vw,112px)] text-[#FAF7F2]">
        <Reveal className="mx-auto max-w-[1120px]">
          <div className="mx-auto max-w-[760px] text-center">
            <Eyebrow isAr={isAr} text={c.days.eyebrow} accent="صمّم أيامك" />
            <h2 className={`${h2} mt-5 text-white`}>{c.days.title}</h2>
            <p className="mx-auto mt-[26px] max-w-[600px] text-[clamp(15px,2.1vw,17px)] text-[#FAF7F2]/70">
              {c.days.body}
            </p>
          </div>
          <div className="mt-[56px] grid grid-cols-1 gap-px bg-white/10 lg:grid-cols-3">
            {experiences(c).map((d) => (
              <div key={d.k} className="min-w-0 bg-[#141A26] p-[38px_30px]">
                <div className={`text-[11px] text-[#D4AF6E] ${caps('tracking-[0.2em]')}`}>{d.k}</div>
                <div className={`${display} mt-3 text-[24px] font-semibold text-white`}>{d.t}</div>
                <div className={`mt-1 text-[12px] text-[#6B6B6B] ${spaced('tracking-[0.04em]')}`}>{d.by}</div>
                <ul className="mt-[22px]">
                  {d.items.map(([name, price], i) => (
                    <li
                      key={name}
                      className={`flex justify-between gap-[14px] py-[11px] text-[15px] text-[#FAF7F2]/85 ${
                        i < d.items.length - 1 ? 'border-b border-white/[0.08]' : ''
                      }`}
                    >
                      <span className="min-w-0">{name}</span>
                      <span
                        className={`self-center whitespace-nowrap text-[#D4AF6E] ${isAr ? 'text-[14px]' : 'text-[12.5px] tracking-[0.04em]'}`}
                      >
                        {priceLabel(price, c, isAr)}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </Reveal>
      </section>

      {/* ===================== DETAILS ===================== */}
      <section className="bg-[#F4EFE6] px-[clamp(22px,5vw,56px)] py-[clamp(64px,9vw,112px)]">
        <Reveal className="mx-auto max-w-[1120px]">
          <div className="mx-auto max-w-[760px] text-center">
            <Eyebrow isAr={isAr} text={c.details.eyebrow} accent="معلومات مهمة" />
            <h2 className={`${h2} mt-5`}>{c.details.title}</h2>
          </div>
          <div className="mt-[50px] grid grid-cols-1 gap-[30px] lg:grid-cols-3">
            {c.details.items.map((d) => (
              <div key={d.title} className="min-w-0">
                <h3 className={`${display} text-[21px] font-semibold text-[#1A2230]`}>{d.title}</h3>
                <div className="mt-[14px] mb-4 h-px w-9 bg-[#B8965A]" />
                <p className="text-[15px] leading-[1.65] text-[#4A4A4A]">
                  {d.before}
                  <b className="font-semibold text-[#0F1419]">{d.strong}</b>
                  {d.after}
                </p>
              </div>
            ))}
          </div>
        </Reveal>
      </section>

      {/* ===================== CLOSING CTA ===================== */}
      <section className="relative overflow-hidden bg-[#1A2230] px-[clamp(22px,5vw,56px)] py-[clamp(64px,9vw,112px)] text-center text-[#FAF7F2]">
        <Image
          src="/redsea/redsea-1.webp"
          alt=""
          aria-hidden="true"
          fill
          sizes="100vw"
          // Same static WebP as the hero — serve it directly too (decorative
          // faded backdrop) so it doesn't trigger a second slow AVIF encode.
          unoptimized
          className="object-cover opacity-[0.16] saturate-[0.7]"
        />
        <div className="absolute inset-0 bg-gradient-to-b from-[#1A2230]/[0.86] to-[#141A26]/[0.94]" />
        <Reveal className="relative mx-auto max-w-[680px]">
          <Eyebrow isAr={isAr} text={c.closing.eyebrow} accent="جاهز للرحلة" />
          <h2 className={`${display} mt-[22px] text-[clamp(30px,5vw,46px)] font-semibold ${isAr ? 'leading-[1.4]' : 'leading-[1.1]'}`}>
            {c.closing.title}
            <span
              className={`${display} my-[0.1em] block text-[clamp(48px,11vw,90px)] font-semibold text-[#D4AF6E] ${
                isAr ? 'leading-[1.3]' : 'italic tracking-[0.01em]'
              }`}
            >
              {c.closing.words}
            </span>
          </h2>
          <p className="mx-auto mb-[38px] max-w-[480px] text-[clamp(15px,2.2vw,18px)] leading-[1.7] text-[#FAF7F2]/80">
            {c.closing.body}
          </p>
          <GoldButton isAr={isAr} label={c.cta} />
          {/* On phones each link is a 44px row (they were 20px lines); the
              smaller gap and top margin keep the group about where it was.
              dir="ltr" keeps "@" and "+" in front of the handle and the number
              on the Arabic page. */}
          <div
            className={`mt-[40px] flex flex-col flex-wrap justify-center gap-3 text-[13px] text-[#FAF7F2]/70 max-sm:mt-7 max-sm:gap-0 sm:flex-row sm:gap-x-[26px] ${spaced('tracking-[0.08em]')}`}
          >
            <a
              href="https://instagram.com/jadwal.qtr"
              target="_blank"
              rel="noopener noreferrer"
              dir="ltr"
              className={`text-[#FAF7F2]/90 hover:text-[#D4AF6E] max-sm:flex max-sm:min-h-11 max-sm:items-center max-sm:justify-center ${latin}`}
            >
              @jadwal.qtr
            </a>
            <a
              href={WA}
              target="_blank"
              rel="noopener noreferrer"
              className="text-[#FAF7F2]/90 hover:text-[#D4AF6E] max-sm:flex max-sm:min-h-11 max-sm:items-center max-sm:justify-center"
            >
              <span>
                {c.closing.whatsapp}{' '}
                <span dir="ltr" className={latin}>
                  +974 7749 9399
                </span>
              </span>
            </a>
            <a
              href={isAr ? 'https://jadwal.qa/ar' : 'https://jadwal.qa'}
              target="_blank"
              rel="noopener noreferrer"
              dir="ltr"
              className={`text-[#FAF7F2]/90 hover:text-[#D4AF6E] max-sm:flex max-sm:min-h-11 max-sm:items-center max-sm:justify-center ${latin}`}
            >
              jadwal.qa
            </a>
          </div>
        </Reveal>
      </section>

      {/* ===================== FOOTER ===================== */}
      <footer className={`bg-[#141A26] px-[clamp(22px,5vw,56px)] py-10 text-center text-[#FAF7F2]/50 ${BAR_CLEARANCE}`}>
        <div className="flex flex-col items-center gap-2">
          <div className={`${display} text-[20px] text-[#D4AF6E] ${caps('tracking-[0.18em]')}`}>{c.footer.brand}</div>
          <small className={`text-[12px] leading-[1.6] ${spaced('tracking-[0.06em]')}`}>
            {c.footer.licensed} &nbsp;·&nbsp; jadwal.qa
          </small>
          <small className={`text-[12px] leading-[1.6] ${spaced('tracking-[0.06em]')}`}>{c.footer.partner}</small>
        </div>
      </footer>

      {/* sticky mobile cta — slides up once the hero scrolls out of view */}
      {showSticky ? (
        <StickyCta>
          <GoldButton isAr={isAr} label={c.cta} className="w-full justify-center !py-4" />
        </StickyCta>
      ) : null}
    </div>
  );
}
