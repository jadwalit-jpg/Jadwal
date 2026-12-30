'use client';

import { LocaleLink as Link } from '@/components/locale-link';
import { useRouter } from 'next/navigation';
import {
  AlertCircle,
  Calendar,
  CheckCircle,
  ChevronLeft,
  ChevronRight,
  Clock,
  Heart,
  MapPin,
  Shield,
  Share2,
  Sparkles,
  Star,
  X,
} from 'lucide-react';
import { useState, useCallback } from 'react';
import dynamic from 'next/dynamic';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import api from '@/lib/api';
import { useAuth } from '@/context/auth-context';
import { useToast } from '@/components/toast';
// Lazy-load the Leaflet map (+ its ~14 KB CSS) — it only renders far below
// the fold and only when the activity has coordinates, so it shouldn't be in
// this page's first-load JS. ssr:false because Leaflet needs `window`.
const ActivityLocationMap = dynamic(() => import('@/components/activity-location-map'), {
  ssr: false,
  loading: () => <div className="h-64 w-full rounded-2xl bg-gray-100 dark:bg-slate-800 animate-pulse" />,
});
import { getApiError } from '@/lib/api-error';
import { cn } from '@/lib/utils';
import { localized } from '@/lib/localize';
import { addressParts } from '@/lib/location';
import { localePath } from '@/lib/locale-path';
import { currencyLabel, formatAmount } from '@/lib/money';
import { formatActiveDays } from '@/lib/weekdays';
import { useBottomBarSpace } from '@/lib/bottom-bar';
import Navbar from '@/components/navbar';
import Footer from '@/components/footer';
import TermsAcceptModal from '@/components/terms-accept-modal';
import { chargedGuests } from '@/lib/booking-pricing';
import { activeGuestTypes, guestTypesPriceLine } from '@/lib/guest-types';
import { normalizeSelection, saveBookingPrefill } from '@/lib/booking-extras';
import { AddonsPicker } from '@/components/addons-picker';
import { ActivityDetailPageSkeleton } from '@/components/ui/skeletons';
import {
  Badge,
  Button,
  CancelBadge,
  Rating,
  Stepper,
} from '@/components/ui';
import ReviewList, { type PublicReview } from './review-list';
import { foreignTextDir } from './text-direction';

/* ─── Types ───────────────────────────────────────────────── */

// A review as the listing endpoint sends it; the cards live in review-list.tsx.
type Review = PublicReview;

export interface ActivityDetail {
  id: string;
  slug: string;
  titleEn: string;
  titleAr: string;
  descriptionEn: string | null;
  descriptionAr: string | null;
  pricePerPerson: number;
  capacity: number | null;
  coverImage: string | null;
  locationAddress: string | null;
  locationLat: number | null;
  locationLng: number | null;
  gallery: string[];
  durationValue: number | null;
  bookingType: string;
  pricingModel: string;
  /** Minimum guests charged on a PER_PERSON listing (1 = no minimum). */
  minGuests?: number;
  checkInTime: string | null;
  checkOutTime: string | null;
  activeDays: string[];
  extraServices: { name: string; nameAr?: string; price: number; perPerson?: boolean; wholeGroup?: boolean }[] | null;
  /** Kids prices: guest types priced apart from adults (PER_PERSON only). */
  guestTypes?: unknown;
  cancellationPolicy: string | null;
  createdAt: string;
  category: { nameEn: string; nameAr: string; slug?: string } | null;
  subCategoryId?: string | null;
  city: { nameEn: string; nameAr: string } | null;
  country: { nameEn: string; nameAr: string; currencyCode: string } | null;
  vendor: { businessNameEn: string; businessNameAr: string; slug: string } | null;
  reviews: Review[];
  /** Average over ALL reviews, one decimal (null when there are none). */
  avgRating?: number | null;
  /** How many reviews gave each number of stars, over ALL reviews. */
  ratingCounts?: Partial<Record<'1' | '2' | '3' | '4' | '5', number>>;
  hasUnits: boolean;
  unitCapacity: number;
  unitCount: number;
  _count: { reviews: number; bookings: number; likes: number };
}

/* ─── Helpers ─────────────────────────────────────────────── */

/**
 * The rating bars. From the per-star counts over every review when the API
 * sends them; the cards on the page are only the few reviews shown (those
 * with an approved comment first), so they must not decide the numbers.
 */
function ratingDistribution(reviews: Review[], counts?: ActivityDetail['ratingCounts']) {
  const buckets = [0, 0, 0, 0, 0];
  if (counts) {
    for (let n = 1; n <= 5; n += 1) buckets[n - 1] = Number(counts[String(n) as '1' | '2' | '3' | '4' | '5'] ?? 0);
  } else {
    reviews.forEach((r) => {
      const idx = Math.min(5, Math.max(1, Math.floor(r.rating))) - 1;
      buckets[idx] += 1;
    });
  }
  const total = buckets.reduce((sum, n) => sum + n, 0) || 1;
  return [5, 4, 3, 2, 1].map((n) => ({
    stars: n,
    pct: Math.round((buckets[n - 1] / total) * 100),
  }));
}

// For a link the host typed into the address box. It is their link, not one
// the site vouches for: search engines are told not to follow it, so a listing
// cannot be used to hand out links from our pages.
const HOST_LINK_REL = 'noopener noreferrer nofollow ugc';

function cancelLevel(
  policy: string | null,
): 'free' | 'partial' | 'none' | null {
  if (!policy) return null;
  if (policy === 'FREE_CANCELLATION') return 'free';
  if (policy === 'PARTIAL_REFUND') return 'partial';
  if (policy === 'NON_REFUNDABLE') return 'none';
  return null;
}

/* ─── Section wrapper ─────────────────────────────────────── */

function Section({
  title,
  children,
  className,
}: {
  title: string;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <section className={cn('rounded-2xl border border-jadwal-border-subtle bg-jadwal-surface p-5 md:p-6 shadow-jadwal', className)}>
      <h2 className="font-display text-[18px] md:text-[20px] font-semibold tracking-[-0.4px] text-jadwal-text m-0 mb-4">
        {title}
      </h2>
      {children}
    </section>
  );
}

/* ─── Book bar (phones and tablets) ───────────────────────── */

/**
 * The shell of the pinned Book bar. Its own component so the height is
 * measured when the bar itself mounts (the page can start as a skeleton): the
 * WhatsApp button and toasts then sit above the bar instead of on its button.
 */
function BookBar({ children }: { children: React.ReactNode }) {
  const barRef = useBottomBarSpace<HTMLDivElement>();
  return (
    <div
      ref={barRef}
      className="lg:hidden sticky bottom-0 inset-x-0 z-30 border-t border-jadwal-border-subtle bg-jadwal-surface/95 backdrop-blur-md"
    >
      {children}
    </div>
  );
}

/* ─── Component ───────────────────────────────────────────── */

export default function ActivityDetailClient({
  slug,
  initialActivity,
  landing = null,
  moreLikeThis = null,
}: {
  slug: string;
  /** The listing's SEO landing page (server-resolved): the category crumb links to it. */
  landing?: { slug: string; h1: { en: string; ar: string } } | null;
  /** Server-rendered "More like this" block, shown above the footer. */
  moreLikeThis?: React.ReactNode;
  // Server-fetched activity (from page.tsx) seeded into react-query so the body
  // renders in the SSR HTML for crawlers. null on an API blip → the client
  // fetches on mount (the pre-SSR behaviour). Either way interactivity is
  // identical — this is the SAME client component, just pre-warmed with data.
  initialActivity: ActivityDetail | null;
}) {
  const router = useRouter();
  const { user } = useAuth();
  const { toast } = useToast();
  const { t, i18n } = useTranslation();
  const isRtl = i18n.language === 'ar';
  const queryClient = useQueryClient();
  const [selectedImage, setSelectedImage] = useState(0);
  const [lightbox, setLightbox] = useState<{ images: string[]; index: number } | null>(null);
  const [guests, setGuests] = useState(1);
  // Add-ons chosen here travel to the booking page with the guest count (see handleBookNow).
  const [selectedExtras, setSelectedExtras] = useState<Map<string, number>>(new Map());
  // Action-time Terms gate: a no-consent user who clicks "Book now" gets a
  // popup BEFORE reaching the booking page. Accept → proceed to the captured
  // URL; cancel → stay put. The server guard is still the hard boundary.
  const [termsModalOpen, setTermsModalOpen] = useState(false);
  const [pendingBookUrl, setPendingBookUrl] = useState<string | null>(null);
  const handleBookNow = useCallback(() => {
    // Hand the guest count and the chosen add-ons to the booking page through
    // the sessionStorage key it already restores on mount (tab-scoped, survives
    // the login round-trip, keeps add-on names out of the URL).
    saveBookingPrefill(slug, { guests, selectedExtras });
    // Same page as before; on the Arabic site it keeps its /ar address, so the
    // booking page does not come up in English.
    const url = localePath(
      `/activity/${slug}/book${guests > 1 ? `?guests=${guests}` : ''}`,
      isRtl ? 'ar' : 'en',
    );
    if (user?.needsTermsAcceptance) {
      setPendingBookUrl(url);
      setTermsModalOpen(true);
      return;
    }
    router.push(url);
  }, [slug, guests, user?.needsTermsAcceptance, router, selectedExtras, isRtl]);
  const [reviewRating, setReviewRating] = useState(0);
  const [reviewHover, setReviewHover] = useState(0);

  const { data: activity, isLoading, isError } = useQuery<ActivityDetail>({
    queryKey: ['public-activity', slug],
    queryFn: () => api.get(`/catalog/activities/${slug}`).then((r) => r.data),
    staleTime: 5 * 60 * 1000,
    enabled: !!slug,
    // Seeded from the server fetch → first (server) render has data, so the
    // body is in the SSR HTML (not a skeleton). undefined when the server fetch
    // failed, so react-query fetches on mount exactly as before.
    initialData: initialActivity ?? undefined,
  });

  const { data: related } = useQuery<ActivityDetail[]>({
    queryKey: ['related-activities', activity?.slug],
    queryFn: () =>
      api.get(`/catalog/activities/${activity!.slug}/related?limit=4`).then((r) => r.data),
    enabled: !!activity?.slug,
    staleTime: 5 * 60 * 1000,
  });

  const { data: likeData } = useQuery<{ count: number; liked: boolean }>({
    queryKey: ['like-status', activity?.id],
    queryFn: () => api.get(`/customer/likes/${activity!.id}`).then((r) => r.data),
    enabled: !!activity?.id && !!user && user.role === 'CUSTOMER',
    staleTime: 30 * 1000,
  });

  const likeCount = likeData?.count ?? activity?._count.likes ?? 0;
  const isLiked = likeData?.liked ?? false;

  // Optimistic like toggle — flip the heart + count instantly, roll back if the
  // server rejects, then reconcile with server truth on settle. The server stays
  // authoritative (auth + the real persisted state come back via onSettled
  // invalidation); this only changes PERCEIVED latency, no security surface.
  const likeMutation = useMutation({
    mutationFn: () => api.post('/customer/likes/toggle', { activityId: activity!.id }),
    onMutate: async () => {
      const key = ['like-status', activity?.id] as const;
      // Stop any in-flight refetch so it can't clobber our optimistic value.
      await queryClient.cancelQueries({ queryKey: key });
      const prev = queryClient.getQueryData<{ count: number; liked: boolean }>(key);
      // Fall back to the derived values when the query hasn't populated yet.
      const base = prev ?? { count: likeCount, liked: isLiked };
      queryClient.setQueryData(key, {
        liked: !base.liked,
        count: Math.max(0, base.count + (base.liked ? -1 : 1)),
      });
      return { prev, key };
    },
    onError: (err, _vars, ctx) => {
      // Roll back to the snapshot; if there was none, drop the key so it refetches.
      if (ctx?.prev !== undefined) queryClient.setQueryData(ctx.key, ctx.prev);
      else if (ctx?.key) queryClient.removeQueries({ queryKey: ctx.key });
      toast(getApiError(err, t('activity.toast.likeFailed')), 'error');
    },
    onSettled: () => {
      // Reconcile with the server's real state (success or after a rollback).
      queryClient.invalidateQueries({ queryKey: ['like-status', activity?.id] });
      queryClient.invalidateQueries({ queryKey: ['public-activity', slug] });
    },
  });

  const redirectToLogin = useCallback(() => {
    // The login page has no /ar address; the page to come back to does.
    const returnPath = localePath(`/activity/${slug}`, isRtl ? 'ar' : 'en');
    router.push(`/login?callbackUrl=${encodeURIComponent(returnPath)}`);
  }, [router, slug, isRtl]);

  const handleLike = useCallback(() => {
    if (!user) {
      redirectToLogin();
      return;
    }
    if (user.role !== 'CUSTOMER') {
      toast(t('activity.toast.onlyCustomersCanLike'), 'error');
      return;
    }
    likeMutation.mutate();
  }, [user, redirectToLogin, likeMutation, toast, t]);

  const handleShare = useCallback(async () => {
    const url = window.location.href;
    const title = localized(activity, 'title') || t('activity.shareFallbackTitle');
    if (navigator.share) {
      try {
        await navigator.share({ title, url });
      } catch {
        /* user cancelled */
      }
    } else {
      await navigator.clipboard.writeText(url);
      toast(t('activity.toast.linkCopied'));
    }
  }, [activity, toast, t]);

  const reviewMutation = useMutation({
    mutationFn: (payload: { activityId: string; rating: number; text?: string }) =>
      api.post('/customer/reviews', payload).then((r) => r.data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['public-activity', slug] });
      setReviewRating(0);
      toast(t('activity.toast.reviewSubmitted'));
    },
    onError: (err) => toast(getApiError(err, t('reviewAsk.submitFailed')), 'error'),
  });

  const handleSubmitReview = useCallback(() => {
    if (!user) {
      redirectToLogin();
      return;
    }
    if (reviewRating === 0) {
      toast(t('activity.toast.selectRating'), 'error');
      return;
    }
    reviewMutation.mutate({ activityId: activity!.id, rating: reviewRating });
  }, [user, redirectToLogin, reviewRating, reviewMutation, activity, toast, t]);

  // The average over every review, as the API works it out (the same number
  // the listing cards show). Every rating counts at once, whether or not its
  // comment is shown. The cards on this page are only a fallback.
  const avgRating =
    typeof activity?.avgRating === 'number'
      ? activity.avgRating
      : activity?.reviews.length
        ? activity.reviews.reduce((sum, r) => sum + r.rating, 0) / activity.reviews.length
        : 0;

  const currency = activity?.country?.currencyCode ?? 'QAR';
  const price = Number(activity?.pricePerPerson ?? 0);
  const isDaily = activity?.bookingType === 'DAILY';
  const isHourly = activity?.bookingType === 'HOURLY';
  const isPerUnit = activity?.pricingModel === 'PER_UNIT';

  const maxGuests =
    activity?.hasUnits && activity.unitCapacity > 0
      ? activity.unitCapacity
      : (activity?.capacity ?? 99);

  // Minimum guests (PER_PERSON only): shown near the price when above 1, and
  // the hourly preview charges max(guests, minGuests), like the server.
  const minGuests = activity?.minGuests ?? 1;
  const showMinGuests = !isPerUnit && minGuests > 1;
  const pricedGuests = chargedGuests(activity?.pricingModel ?? 'PER_PERSON', guests, minGuests);
  const dailyUnitLabel = isPerUnit
    ? t('activity.perUnitNight', { defaultValue: '/ unit · night' })
    : t('activity.perPersonNight', { defaultValue: '/ person · night' });

  const totalPrice = isDaily || isPerUnit ? price : price * pricedGuests;

  // How this page prints money: the amount, then the currency's short name in
  // the page's language ("2,500 QAR", "2,500 ر.ق"). Display only. The amount
  // is rounded to a whole number exactly as the page always rounded it.
  const lang = i18n.language;
  const currencyName = currencyLabel(currency, lang);
  const wholeAmount = (amount: number) => formatAmount(amount.toFixed(0));
  const money = (amount: number) => `${wholeAmount(amount)} ${currencyName}`;

  // Kids prices: "Kids (3-10) QAR 150 · Under 3 free" next to the price, only
  // when the listing has guest types.
  const guestTypesLine = guestTypesPriceLine(
    activeGuestTypes(activity),
    currency,
    lang,
    t('booking.guestTypeFree', { defaultValue: 'free' }),
  );

  if (isLoading) {
    // Shape skeleton composed with Navbar — exactly the same skeleton
    // the route-level loading.tsx renders, so the cold-navigation flash
    // flows continuously into this state with no visible jump.
    return (
      <div className="min-h-screen bg-jadwal-bg font-outfit">
        <Navbar variant="solid" />
        <ActivityDetailPageSkeleton />
      </div>
    );
  }

  if (isError || !activity) {
    return (
      <div className="min-h-screen bg-jadwal-bg font-outfit">
        <Navbar variant="solid" />
        <div className="pt-24 max-w-7xl mx-auto px-4 sm:px-6">
          <div className="text-center py-20">
            <AlertCircle className="h-12 w-12 text-jadwal-text-faint mx-auto mb-4" />
            <h2 className="text-xl font-semibold text-jadwal-text">
              {t('activity.notFound')}
            </h2>
            <p className="mt-2 text-sm text-jadwal-text-muted">
              {t('activity.notFoundDesc')}
            </p>
            <Button
              onClick={() => router.push(localePath('/explore', isRtl ? 'ar' : 'en'))}
              className="mt-6"
              iconEnd={<ChevronRight className="h-4 w-4 rtl:-scale-x-100" aria-hidden="true" />}
            >
              {t('activity.backToExplore')}
            </Button>
          </div>
        </div>
        <Footer />
      </div>
    );
  }

  const title = localized(activity, 'title');
  const desc = localized(activity, 'description');
  const city = activity.city ? localized(activity.city, 'name') : '';
  const categoryName = activity.category ? localized(activity.category, 'name') : '';
  const vendorName = activity.vendor
    ? localized(activity.vendor, 'businessName')
    : '';
  const policyLevel = cancelLevel(activity.cancellationPolicy);

  // Short label for chips/badges; long `…Desc` text is used inside the policy card body.
  const cancelPolicyLabel =
    policyLevel === 'free'
      ? t('activity.freeCancellationShort', { defaultValue: 'Free cancellation' })
      : policyLevel === 'partial'
        ? t('activity.partialRefundShort', { defaultValue: 'Partial refund' })
        : policyLevel === 'none'
          ? t('activity.nonRefundableShort', { defaultValue: 'Non-refundable' })
          : null;

  const cancelPolicyDesc =
    policyLevel === 'free'
      ? t('activity.freeCancellation', {
          defaultValue:
            'Cancel for free up to 24h before the experience and get a full refund. After that, non-refundable.',
        })
      : policyLevel === 'partial'
        ? t('activity.partialRefund', {
            defaultValue: 'Partial refund if cancelled before the deadline.',
          })
        : policyLevel === 'none'
          ? t('activity.nonRefundable', {
              defaultValue: 'This activity is non-refundable once booked.',
            })
          : null;

  const mainImage = activity.gallery?.[selectedImage] ?? activity.coverImage ?? null;
  const thumbs = activity.gallery ?? [];

  // Schedule days by name and in week order ("Sun, Tue, Fri" / "الأحد، الثلاثاء،
  // الجمعة"), not the stored codes. Older listings hold full names ("Sunday"):
  // the first three letters are the code. Anything else is shown as it is.
  const activeDays = activity.activeDays ?? [];
  const activeDaysLine =
    formatActiveDays(activeDays.map((d) => String(d).trim().slice(0, 3)), t, lang) || activeDays.join(', ');

  // Meeting point. A link the vendor pasted into the address box is shown as a
  // short "Open in Google Maps" link and never as text: one listing's address
  // was a 300-character link, a single word with nowhere to break, which made
  // the whole page wider than the phone.
  const address = addressParts(activity.locationAddress);
  const placeText = address.text || localized(activity.city, 'name');
  const hasCoordinates = Boolean(activity.locationLat && activity.locationLng);
  // One "Open in Google Maps" link in the card, never two with the same name
  // and different targets. With a map on the page, the host's Google Maps link
  // is the link under the map (which otherwise opens the pin). With no map,
  // or when the host's link goes to another site, it sits with the address.
  const mapLinkFromHost = hasCoordinates && address.isGoogleMaps ? address.url : null;
  const addressLink = mapLinkFromHost ? null : address.url;

  return (
    <div className="min-h-screen bg-jadwal-bg font-outfit">
      <Navbar variant="solid" />

      {/* Breadcrumbs (desktop) */}
      <div className="hidden md:block pt-24 max-w-7xl mx-auto px-6">
        <nav className="text-sm font-medium text-jadwal-text-muted" aria-label={t('common.breadcrumb')}>
          <ol className="flex items-center gap-2 flex-wrap">
            <li>
              <Link
                href="/"
                className="font-semibold hover:text-jadwal-primary transition-colors"
              >
                {t('nav.home', { defaultValue: 'Home' })}
              </Link>
            </li>
            <li aria-hidden="true" className="text-jadwal-text-faint">/</li>
            <li>
              <Link
                href="/explore"
                className="font-semibold hover:text-jadwal-primary transition-colors"
              >
                {t('nav.explore')}
              </Link>
            </li>
            {landing ? (
              <>
                <li aria-hidden="true" className="text-jadwal-text-faint">/</li>
                <li>
                  <Link
                    href={`/${landing.slug}`}
                    className="font-semibold hover:text-jadwal-primary transition-colors"
                  >
                    {isRtl ? landing.h1.ar : landing.h1.en}
                  </Link>
                </li>
              </>
            ) : categoryName ? (
              <>
                <li aria-hidden="true" className="text-jadwal-text-faint">/</li>
                <li className="font-semibold">{categoryName}</li>
              </>
            ) : null}
            <li aria-hidden="true" className="text-jadwal-text-faint">/</li>
            <li className="font-bold text-jadwal-text truncate max-w-[40ch]">{title}</li>
          </ol>
        </nav>
      </div>

      {/* Title block */}
      <header className="max-w-7xl mx-auto px-4 sm:px-6 pt-20 md:pt-6 pb-4 md:pb-5">
        <div className="flex items-center gap-2 flex-wrap mb-3">
          {categoryName ? (
            <Badge variant="neutral" size="sm">
              {categoryName}
            </Badge>
          ) : null}
          {activity._count.reviews > 0 && avgRating >= 4.7 ? (
            <Badge variant="gold" size="sm">
              {t('activity.badge.toprated', { defaultValue: 'Top rated' })}
            </Badge>
          ) : null}
          {policyLevel && cancelPolicyLabel ? (
            <CancelBadge level={policyLevel} label={cancelPolicyLabel} compact />
          ) : null}
        </div>

        <h1 className="user-text font-display text-[26px] md:text-[36px] font-semibold tracking-[-0.8px] md:tracking-[-1px] text-jadwal-text m-0 leading-[1.15] text-balance wrap-break-word">
          <span dir={foreignTextDir(title, lang)}>{title}</span>
        </h1>

        <div className="mt-3 flex items-center gap-3.5 flex-wrap text-[13px]">
          {activity._count.reviews > 0 ? (
            <Rating value={avgRating} count={activity._count.reviews} size="lg" />
          ) : null}
          {city ? (
            <span className="inline-flex items-center gap-1.5 text-jadwal-text-muted">
              <MapPin className="h-[13px] w-[13px]" aria-hidden="true" />
              {city}
              {/* The Arabic comma on the Arabic page: "الدوحة، قطر". */}
              {activity.country ? `${isRtl ? '، ' : ', '}${localized(activity.country, 'name')}` : ''}
            </span>
          ) : null}
          {activity.durationValue ? (
            <span className="inline-flex items-center gap-1.5 text-jadwal-text-muted">
              <Clock className="h-[13px] w-[13px]" aria-hidden="true" />
              {/* Plural keys: Arabic counts are not "number + one word"
                  ("ساعتان", "3 ساعات", "11 ساعة"). English reads as before. */}
              {isHourly
                ? t('booking.hoursCount', { count: activity.durationValue })
                : t('activity.durationNights', { count: activity.durationValue })}
            </span>
          ) : null}
          {vendorName ? (
            <span className="user-text text-jadwal-primary font-medium">
              {isRtl ? `بواسطة ${vendorName}` : `by ${vendorName}`}
            </span>
          ) : null}
        </div>
      </header>

      {/* Gallery */}
      <div className="max-w-7xl mx-auto px-4 sm:px-6">
        {thumbs.length >= 1 ? (() => {
          // Adaptive gallery layout — only renders as many tiles as there are
          // images, so a 2-image activity doesn't show 3 empty placeholders.
          // Layouts by count (n = thumbs.length):
          //   n=1  → single hero, full width
          //   n=2  → main (2fr) + 1 tile (1fr), single row
          //   n=3  → main (2fr, row-span-2) + 2 stacked tiles (1fr)
          //   n=4  → main (2fr, row-span-2) + 2 top tiles + 1 wide bottom (col-span-2)
          //   n≥5  → main + 4 tiles (2×2)
          //
          // "View all photos" is a floating badge at the bottom-right of the
          // whole grid — independent of tile count, always clickable when
          // there's more than 1 photo to scroll through. Opens the lightbox
          // at the first image.
          const n = thumbs.length;
          const smallCount = Math.min(n - 1, 4);
          const showViewAllBadge = n >= 2;

          const gridCls = cn(
            'hidden md:grid gap-2 h-[460px] rounded-[20px] overflow-hidden',
            smallCount === 0 && 'grid-cols-1 grid-rows-1',
            smallCount === 1 && 'grid-cols-2 grid-rows-1',
            smallCount === 2 && 'grid-cols-[2fr_1fr] grid-rows-2',
            (smallCount === 3 || smallCount === 4) && 'grid-cols-[2fr_1fr_1fr] grid-rows-2',
          );

          const mainRowSpan = smallCount >= 2 ? 'row-span-2' : '';

          return (
            <div className="relative">
              <div className={gridCls}>
                <div className={cn('relative overflow-hidden group', mainRowSpan)}>
                  <button
                    type="button"
                    onClick={() => setLightbox({ images: thumbs, index: 0 })}
                    className="block w-full h-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-jadwal-primary/40 focus-visible:ring-inset"
                    aria-label={t('activity.viewGallery')}
                  >
                    {thumbs[0] ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={thumbs[0]}
                        alt={title}
                        width={760}
                        height={460}
                        fetchPriority="high"
                        decoding="async"
                        className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-105"
                      />
                    ) : (
                      <div className="h-full w-full bg-jadwal-surface-muted grid place-items-center">
                        <MapPin
                          className="h-16 w-16 text-jadwal-text-faint"
                          aria-hidden="true"
                        />
                      </div>
                    )}
                  </button>
                  <div className="absolute top-3 inset-e-3 z-10 flex items-center gap-2">
                    <button
                      type="button"
                      onClick={handleLike}
                      disabled={likeMutation.isPending}
                      aria-label={isLiked ? t('activity.unlike') : t('activity.like')}
                      className={cn(
                        'inline-flex items-center gap-1.5 px-3 h-9 rounded-xl backdrop-blur-md text-xs font-semibold transition-colors',
                        isLiked
                          ? 'bg-red-500/90 text-white'
                          : 'bg-white/90 text-slate-900 hover:bg-white',
                      )}
                    >
                      <Heart
                        className={cn('h-4 w-4', isLiked && 'fill-white')}
                        aria-hidden="true"
                      />
                      {likeCount > 0 ? likeCount : null}
                    </button>
                    <button
                      type="button"
                      onClick={handleShare}
                      aria-label={t('activity.share')}
                      className="inline-grid place-items-center h-9 w-9 rounded-xl bg-white/90 text-slate-900 hover:bg-white backdrop-blur-md transition-colors"
                    >
                      <Share2 className="h-4 w-4" aria-hidden="true" />
                    </button>
                  </div>
                </div>
                {Array.from({ length: smallCount }, (_, idx) => {
                  const i = idx + 1; // thumbs index (1..4)
                  // For n=4 (smallCount=3): the last small tile occupies the
                  // bottom row across both 1fr columns so the 2×3 grid has no
                  // empty slot.
                  const widenLastTile = smallCount === 3 && idx === 2;
                  return (
                    <button
                      key={i}
                      type="button"
                      onClick={() => setLightbox({ images: thumbs, index: i })}
                      className={cn(
                        'relative overflow-hidden focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-jadwal-primary/40',
                        widenLastTile && 'col-span-2',
                      )}
                    >
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={thumbs[i]}
                        alt={t('activity.galleryPhotoAlt', { title, n: i + 1, defaultValue: '{{title}} – photo {{n}}' })}
                        width={380}
                        height={230}
                        loading="lazy"
                        decoding="async"
                        className="h-full w-full object-cover transition-transform duration-500 hover:scale-105"
                      />
                    </button>
                  );
                })}
              </div>
              {/* Floating "View all photos" button — absolute-positioned over
                  the gallery's bottom-right corner. Hidden on mobile (the
                  mobile gallery has its own controls). Hidden for 1-image
                  activities where there's nothing else to browse. */}
              {showViewAllBadge ? (
                <button
                  type="button"
                  onClick={() => setLightbox({ images: thumbs, index: 0 })}
                  aria-label={t('activity.viewAllPhotos', { defaultValue: 'View all photos' })}
                  className="hidden md:inline-flex absolute bottom-3 inset-e-3 items-center gap-1.5 px-3 py-2 rounded-full bg-white/95 text-slate-900 text-xs font-semibold shadow-lg hover:bg-white transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-jadwal-primary/40"
                >
                  <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                  {t('activity.viewAllPhotos', { defaultValue: 'View all photos' })}
                </button>
              ) : null}
            </div>
          );
        })() : null}

        {/* Mobile gallery */}
        <div className="md:hidden">
          <div className="relative h-[280px] rounded-2xl overflow-hidden bg-jadwal-surface-muted">
            {mainImage ? (
              <button
                type="button"
                onClick={() => setLightbox({ images: thumbs, index: selectedImage })}
                className="h-full w-full cursor-pointer"
                aria-label={t('activity.openFullImage')}
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={mainImage}
                  alt={title}
                  width={600}
                  height={280}
                  fetchPriority="high"
                  decoding="async"
                  className="h-full w-full object-cover"
                />
              </button>
            ) : (
              <div className="h-full w-full grid place-items-center">
                <MapPin
                  className="h-12 w-12 text-jadwal-text-faint"
                  aria-hidden="true"
                />
              </div>
            )}
            <div className="absolute top-3 inset-e-3 flex items-center gap-2">
              <button
                type="button"
                onClick={handleLike}
                disabled={likeMutation.isPending}
                aria-label={isLiked ? t('activity.unlike') : t('activity.like')}
                className={cn(
                  // 44px to tap on a phone; the old 36px from 640px up.
                  'inline-grid place-items-center h-11 w-11 sm:h-9 sm:w-9 rounded-xl backdrop-blur-md transition-colors',
                  isLiked
                    ? 'bg-red-500/90 text-white'
                    : 'bg-white/90 text-slate-900',
                )}
              >
                <Heart
                  className={cn('h-4 w-4', isLiked && 'fill-white')}
                  aria-hidden="true"
                />
              </button>
              <button
                type="button"
                onClick={handleShare}
                aria-label={t('activity.share')}
                className="inline-grid place-items-center h-11 w-11 sm:h-9 sm:w-9 rounded-xl bg-white/90 text-slate-900 backdrop-blur-md"
              >
                <Share2 className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
            {thumbs.length > 1 ? (
              <span className="absolute bottom-3 inset-e-3 px-2.5 py-1 rounded-full bg-black/70 text-white text-xs font-medium">
                {/* dir="ltr": "1 / 5" must not read "5 / 1" on the Arabic page. */}
                <span dir="ltr">
                  {selectedImage + 1} / {thumbs.length}
                </span>
              </span>
            ) : null}
          </div>
          {thumbs.length > 1 ? (
            <div className="mt-2 flex gap-2 overflow-x-auto [&::-webkit-scrollbar]:hidden [scrollbar-width:none]">
              {thumbs.map((img, i) => (
                <button
                  key={i}
                  type="button"
                  onClick={() => setSelectedImage(i)}
                  className={cn(
                    'h-14 w-20 shrink-0 rounded-lg overflow-hidden transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-jadwal-primary/40',
                    i === selectedImage
                      ? 'ring-2 ring-jadwal-primary'
                      : 'opacity-70',
                  )}
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={img}
                    alt=""
                    width={80}
                    height={56}
                    loading="lazy"
                    decoding="async"
                    className="h-full w-full object-cover"
                  />
                </button>
              ))}
            </div>
          ) : null}
        </div>
      </div>

      {/* Two-column body */}
      <div className="max-w-7xl mx-auto px-4 sm:px-6 grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_380px] gap-6 md:gap-10 pt-6 md:pt-10 pb-20">
        <div className="flex flex-col gap-6 md:gap-7 min-w-0">
          {/* About */}
          {desc ? (
            <Section
              title={t('activity.aboutExperience', {
                defaultValue: 'About this experience',
              })}
            >
              <p
                dir={foreignTextDir(desc, lang)}
                className="user-text text-[15px] leading-[1.7] text-jadwal-text whitespace-pre-line text-pretty wrap-break-word"
              >
                {desc}
              </p>
            </Section>
          ) : null}

          {/* What's Included / Add-ons */}
          {activity.extraServices && activity.extraServices.length > 0
            ? (() => {
                const freeExtras = activity.extraServices!.filter((s) => s.price === 0);
                const paidExtras = activity.extraServices!.filter((s) => s.price > 0);
                return (
                  <>
                    {freeExtras.length > 0 ? (
                      <Section title={t('activity.whatsIncluded')}>
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                          {freeExtras.map((svc, i) => (
                            <div key={i} className="flex items-start gap-2.5">
                              <CheckCircle
                                className="h-[18px] w-[18px] text-jadwal-success shrink-0"
                                aria-hidden="true"
                              />
                              <span className="user-text text-sm text-jadwal-text leading-relaxed">
                                <span dir={foreignTextDir(localized(svc, 'name'), lang)}>
                                  {localized(svc, 'name')}
                                </span>
                              </span>
                            </div>
                          ))}
                        </div>
                      </Section>
                    ) : null}
                    {paidExtras.length > 0 ? (
                      <Section title={t('activity.optionalAddons')}>
                        {/* The same controls as the booking page; the choice goes with
                            the customer when they tap Book. The whole-group switch
                            prices from this page's guest count. */}
                        <AddonsPicker
                          heading={false}
                          idPrefix="listing-addon"
                          extras={paidExtras}
                          selected={normalizeSelection(paidExtras, selectedExtras, guests)}
                          guests={guests}
                          currency={currency}
                          onChange={setSelectedExtras}
                        />
                      </Section>
                    ) : null}
                  </>
                );
              })()
            : null}

          {/* Schedule */}
          <Section title={t('activity.schedule', { defaultValue: 'Schedule' })}>
            <div className="flex flex-col gap-2 text-sm text-jadwal-text">
              <div className="flex items-center gap-2.5">
                <Clock
                  className="h-4 w-4 text-jadwal-primary shrink-0"
                  aria-hidden="true"
                />
                {activity.checkInTime ? (
                  <span>
                    {isHourly
                      ? t('activity.startTime', { defaultValue: 'Start time' })
                      : t('activity.checkIn', { defaultValue: 'Check-in' })}
                    :{' '}
                    <span className="font-semibold">{activity.checkInTime}</span>
                    {activity.checkOutTime ? (
                      <>
                        {' '}·{' '}
                        {isHourly
                          ? t('activity.endTime', { defaultValue: 'End time' })
                          : t('activity.checkOut', { defaultValue: 'Check-out' })}
                        :{' '}
                        <span className="font-semibold">
                          {activity.checkOutTime}
                        </span>
                      </>
                    ) : null}
                  </span>
                ) : (
                  <span>
                    {t('activity.flexibleTiming', {
                      defaultValue: 'Flexible timing',
                    })}
                  </span>
                )}
              </div>
              <div className="flex items-center gap-2.5">
                <Calendar
                  className="h-4 w-4 text-jadwal-primary shrink-0"
                  aria-hidden="true"
                />
                {activeDays.length > 0 ? (
                  <span>{activeDaysLine}</span>
                ) : (
                  <span>
                    {t('activity.allDays', { defaultValue: 'All days' })}
                  </span>
                )}
              </div>
            </div>
          </Section>

          {/* Cancellation policy */}
          {policyLevel && cancelPolicyLabel ? (
            <Section title={t('activity.cancellationPolicy')}>
              <div className="flex items-start gap-3 p-4 rounded-xl border border-jadwal-border-subtle bg-jadwal-surface-muted">
                <div
                  className={cn(
                    'grid h-10 w-10 place-items-center rounded-xl shrink-0',
                    policyLevel === 'free'
                      ? 'bg-emerald-500/10 text-jadwal-success'
                      : policyLevel === 'partial'
                        ? 'bg-amber-500/10 text-jadwal-warning'
                        : 'bg-red-500/10 text-jadwal-danger',
                  )}
                >
                  {policyLevel === 'none' ? (
                    <AlertCircle className="h-5 w-5" aria-hidden="true" />
                  ) : (
                    <Shield className="h-5 w-5" aria-hidden="true" />
                  )}
                </div>
                <div>
                  <div className="text-sm font-semibold text-jadwal-text">
                    {cancelPolicyLabel}
                  </div>
                  {cancelPolicyDesc ? (
                    <div className="mt-0.5 text-[13px] text-jadwal-text-muted">
                      {cancelPolicyDesc}
                    </div>
                  ) : null}
                </div>
              </div>
            </Section>
          ) : null}

          {/* Meeting point / Map */}
          {/* Prefer a REAL address here (the detail page wants the precise meeting
              point), but drop it when it is just coordinates and use the city
              instead. The section must still render for a coordinates-only
              activity, because the map below it is the useful part. */}
          {placeText || addressLink || hasCoordinates ? (
            <Section
              title={t('activity.meetingPoint', {
                defaultValue: 'Meeting point',
              })}
            >
              {placeText || addressLink ? (
                <div
                  className={cn(
                    'flex gap-2 text-sm text-jadwal-text',
                    // The pin sits beside the first line of the address, or
                    // beside the link when the link is all there is.
                    placeText ? 'items-start' : 'items-center',
                  )}
                >
                  <MapPin
                    className={cn('h-4 w-4 shrink-0 text-jadwal-primary', placeText && 'mt-0.5')}
                    aria-hidden="true"
                  />
                  <div className="user-text">
                    {placeText ? <span dir={foreignTextDir(placeText, lang)}>{placeText}</span> : null}
                    {addressLink ? (
                      // A block of its own under the address, 44px tall to tap.
                      <a
                        href={addressLink}
                        target="_blank"
                        rel={HOST_LINK_REL}
                        className="flex w-fit min-h-11 items-center font-semibold text-jadwal-primary underline underline-offset-4 decoration-jadwal-primary/40 hover:decoration-jadwal-primary"
                      >
                        {address.isGoogleMaps
                          ? t('activity.openInMaps', { defaultValue: 'Open in Google Maps' })
                          : t('activity.openMapLink', { defaultValue: 'Open the map link' })}
                      </a>
                    ) : null}
                  </div>
                </div>
              ) : null}
              {activity.locationLat && activity.locationLng ? (
                <div className="mt-4 rounded-2xl overflow-hidden border border-jadwal-border-subtle">
                  {/*
                    Leaflet + OpenStreetMap tiles. Replaces the previous
                    Google Maps iframe that broke when Google deprecated
                    the `output=embed` URL pattern (server now sends
                    X-Frame-Options: SAMEORIGIN). Same dependency stack
                    as map-picker-modal.tsx — no new packages or CSP
                    allowlist entries required.
                  */}
                  <ActivityLocationMap
                    lat={activity.locationLat}
                    lng={activity.locationLng}
                    ariaLabel={t('activity.mapLabel', { title })}
                  />
                  <a
                    href={
                      mapLinkFromHost ??
                      `https://www.google.com/maps/search/?api=1&query=${activity.locationLat},${activity.locationLng}`
                    }
                    target="_blank"
                    rel={mapLinkFromHost ? HOST_LINK_REL : 'noopener noreferrer'}
                    className="flex items-center justify-center gap-1.5 py-2.5 max-sm:min-h-11 text-xs font-semibold text-jadwal-primary hover:bg-jadwal-surface-muted transition-colors border-t border-jadwal-border-subtle"
                  >
                    <MapPin className="h-3.5 w-3.5" aria-hidden="true" />
                    {t('activity.openInMaps', {
                      defaultValue: 'Open in Google Maps',
                    })}
                  </a>
                </div>
              ) : null}
            </Section>
          ) : null}

          {/* Reviews */}
          <Section
            title={`${t('activity.reviews')}${
              activity._count.reviews > 0 ? ` (${activity._count.reviews})` : ''
            }`}
          >
            {activity._count.reviews > 0 ? (
              <div className="flex items-start gap-6 mb-5 flex-wrap">
                <div>
                  <div
                    data-testid="reviews-average"
                    className="font-display text-[44px] font-bold tracking-[-1.5px] leading-none text-jadwal-text tabular-nums"
                  >
                    {avgRating.toFixed(1)}
                  </div>
                  <div className="flex items-center gap-0.5 mt-1.5">
                    {[1, 2, 3, 4, 5].map((i) => (
                      <Star
                        key={i}
                        className={cn(
                          'h-3.5 w-3.5',
                          i <= Math.round(avgRating)
                            ? 'fill-jadwal-accent text-jadwal-accent'
                            : 'text-jadwal-text-faint',
                        )}
                        aria-hidden="true"
                      />
                    ))}
                  </div>
                  <div className="mt-1 text-xs text-jadwal-text-muted">
                    {/* `count` picks the form ("تقييمان", "5 تقييمات"); `n` is the
                        number as printed, in a fixed locale: the phone's own
                        would differ from the server's text. */}
                    {t('activity.reviewsCount', {
                      count: activity._count.reviews,
                      n: activity._count.reviews.toLocaleString('en-US'),
                      defaultValue_one: '{{n}} Review',
                      defaultValue_other: '{{n}} Reviews',
                    })}
                  </div>
                </div>
                <div className="flex-1 min-w-[200px]">
                  {ratingDistribution(activity.reviews, activity.ratingCounts).map(({ stars, pct }) => (
                    <div
                      key={stars}
                      className="flex items-center gap-2 mb-1 text-xs text-jadwal-text-muted"
                    >
                      <span className="min-w-[10px] tabular-nums">{stars}</span>
                      <div className="flex-1 h-1.5 rounded-full bg-jadwal-surface-muted overflow-hidden">
                        <div
                          data-testid={`rating-bar-${stars}`}
                          className="h-full bg-jadwal-accent rounded-full transition-[width]"
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            ) : null}

            {!user || user.role === 'CUSTOMER' ? (
              <div className="mb-5 p-4 max-sm:px-3 rounded-xl border border-jadwal-border-subtle bg-jadwal-surface-muted">
                <p className="text-sm font-medium text-jadwal-text mb-3">
                  {t('activity.rateActivity', {
                    defaultValue: 'Rate this activity',
                  })}
                </p>
                {/* On a phone each star is a 44px target. Five of them need
                    220px: with 12px at the sides of the box (max-sm:px-3) the
                    row is exactly that wide on a 320px phone. They share the
                    row, so they can never push the box wider. */}
                <div className="flex items-center gap-1 max-sm:gap-0 mb-3">
                  {Array.from({ length: 5 }).map((_, i) => (
                    <button
                      key={i}
                      type="button"
                      onClick={() => {
                        if (!user) {
                          redirectToLogin();
                          return;
                        }
                        setReviewRating(i + 1);
                      }}
                      onMouseEnter={() => setReviewHover(i + 1)}
                      onMouseLeave={() => setReviewHover(0)}
                      aria-label={t('reviewAsk.stars', { count: i + 1, defaultValue: '{{count}} stars' })}
                      className="p-0.5 max-sm:p-0 max-sm:inline-grid max-sm:h-11 max-sm:max-w-11 max-sm:flex-1 max-sm:place-items-center cursor-pointer transition-transform hover:scale-110 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-jadwal-primary/40 rounded"
                    >
                      <Star
                        className={cn(
                          'h-7 w-7 transition-colors',
                          (reviewHover || reviewRating) >= i + 1
                            ? 'fill-jadwal-accent text-jadwal-accent'
                            : 'text-jadwal-text-faint',
                        )}
                      />
                    </button>
                  ))}
                </div>
                {reviewRating > 0 ? (
                  <div className="flex items-center gap-2">
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => setReviewRating(0)}
                    >
                      {t('common.cancel', { defaultValue: 'Cancel' })}
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      onClick={handleSubmitReview}
                      loading={reviewMutation.isPending}
                    >
                      {reviewMutation.isPending
                        ? t('common.submitting', { defaultValue: 'Submitting…' })
                        : t('common.submit', { defaultValue: 'Submit' })}
                    </Button>
                  </div>
                ) : null}
              </div>
            ) : null}

            {activity.reviews.length > 0
              ? (
                  // The newest reviews, in the order the API sends them. A card
                  // shows the name and stars and, once an admin approved it,
                  // the customer's comment as plain text.
                  <ReviewList reviews={activity.reviews} />
                )
              : (
                <p className="text-sm text-jadwal-text-muted text-center py-6">
                  {t('activity.noReviews', { defaultValue: 'No reviews yet' })}
                </p>
              )}
          </Section>

          {/* Related */}
          {related && related.length > 0 ? (
            <section>
              <h2 className="font-display text-[18px] md:text-[20px] font-semibold tracking-[-0.4px] text-jadwal-text m-0 mb-4">
                {t('activity.youMightAlsoLike')}
              </h2>
              <div className="flex gap-4 overflow-x-auto pb-2 [&::-webkit-scrollbar]:hidden [scrollbar-width:none]">
                {related.map((item) => (
                  <div key={item.id} className="shrink-0 w-64">
                    <Link
                      href={`/activity/${item.slug}`}
                      className="group block rounded-2xl overflow-hidden border border-jadwal-border-subtle bg-jadwal-surface shadow-jadwal hover:shadow-jadwal-lg transition-shadow"
                    >
                      <div className="relative h-36 bg-jadwal-surface-muted overflow-hidden">
                        {item.coverImage ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img
                            src={item.coverImage}
                            alt={localized(item, 'title')}
                            width={256}
                            height={144}
                            loading="lazy"
                            decoding="async"
                            className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-105"
                          />
                        ) : (
                          <div className="h-full w-full grid place-items-center">
                            <MapPin
                              className="h-8 w-8 text-jadwal-text-faint"
                              aria-hidden="true"
                            />
                          </div>
                        )}
                      </div>
                      <div className="p-3">
                        <h3 className="text-sm font-semibold text-jadwal-text truncate">
                          {localized(item, 'title')}
                        </h3>
                        <div className="flex items-center justify-between gap-2 mt-1">
                          <span className="min-w-0 text-xs text-jadwal-text-muted truncate">
                            {item.city ? localized(item.city, 'name') : ''}
                          </span>
                          <span className="shrink-0 text-xs font-bold text-jadwal-text whitespace-nowrap tabular-nums">
                            {wholeAmount(Number(item.pricePerPerson))}{' '}
                            {currencyLabel(item.country?.currencyCode, lang)}
                          </span>
                        </div>
                      </div>
                    </Link>
                  </div>
                ))}
              </div>
            </section>
          ) : null}
        </div>

        {/* Right rail — sticky booking card */}
        <aside className="hidden lg:block">
          <div className="sticky top-24">
            <div className="rounded-[20px] border border-jadwal-border-subtle bg-jadwal-surface shadow-jadwal-lg p-5">
              <div>
                <div className="text-[11px] text-jadwal-text-muted uppercase tracking-[0.4px] mb-0.5">
                  {t('activity.from', { defaultValue: 'from' })}
                </div>
                <div className="flex items-baseline gap-1.5">
                  <span className="font-display text-[26px] font-bold tracking-[-0.6px] text-jadwal-text tabular-nums">
                    {wholeAmount(price)}
                  </span>
                  <span className="text-sm text-jadwal-text-muted">
                    {currencyName}{' '}
                    {isDaily
                      ? dailyUnitLabel
                      : isHourly
                        ? isPerUnit
                          ? t('activity.perUnitHours', {
                              hours: activity.durationValue ?? '',
                              defaultValue: '/ unit · {{hours}}h',
                            })
                          : t('activity.perPersonHours', {
                              hours: activity.durationValue ?? '',
                              defaultValue: '/ person · {{hours}}h',
                            })
                        : isPerUnit
                          ? t('activity.perUnit', { defaultValue: '/ unit' })
                          : t('activity.perPerson', { defaultValue: '/ person' })}
                  </span>
                </div>
                {/* Hourly activities price per baseline block; show the per-
                    hour equivalent + note that longer bookings scale pro-rata,
                    so a customer isn't surprised when the checkout total is
                    higher than the headline number. */}
                {isHourly && activity.durationValue && activity.durationValue > 0 ? (
                  <div className="text-[11px] text-jadwal-text-muted mt-1">
                    ≈ {money(price / activity.durationValue)} /{' '}
                    {t('activity.hour', { defaultValue: 'hour' })}{' '}
                    ·{' '}
                    {t('activity.scalesWithHours', {
                      defaultValue: 'price scales with hours booked',
                    })}
                  </div>
                ) : null}
                {guestTypesLine ? (
                  <div data-testid="guest-types-price-line" className="text-xs text-jadwal-text-muted mt-1">
                    {guestTypesLine}
                  </div>
                ) : null}
                {showMinGuests ? (
                  <div className="text-xs font-medium text-jadwal-text mt-1">
                    {t('activity.minGuestsNote', { count: minGuests, defaultValue: 'Minimum {{count}} guests' })}
                  </div>
                ) : null}
              </div>

              {!isDaily && !isPerUnit ? (
                <div className="mt-4 rounded-xl border border-jadwal-border-subtle bg-jadwal-surface-muted p-3 flex items-center justify-between">
                  <div>
                    <div className="text-[10px] text-jadwal-text-muted uppercase tracking-[0.4px]">
                      {t('activity.guests', { defaultValue: 'Guests' })}
                    </div>
                    <div className="text-sm font-semibold text-jadwal-text mt-0.5">
                      {t('activity.peopleCount', {
                        count: guests,
                        defaultValue_one: '{{count}} person',
                        defaultValue_other: '{{count}} people',
                      })}
                    </div>
                  </div>
                  <Stepper
                    value={guests}
                    min={1}
                    max={maxGuests}
                    onChange={setGuests}
                    ariaLabel={t('activity.guests', { defaultValue: 'Guests' })}
                  />
                </div>
              ) : null}

              {!isDaily && !isPerUnit ? (
                <>
                  {guests >= maxGuests && maxGuests < 99 ? (
                    <p className="mt-2 text-xs text-jadwal-warning leading-relaxed">
                      {t('activity.maxGuestsHint', {
                        defaultValue:
                          'Max {{n}} guests. Need more spots? Make multiple bookings.',
                        n: maxGuests,
                      })}
                    </p>
                  ) : null}
                  <div className="mt-4 pt-4 border-t border-jadwal-border-subtle flex items-center justify-between text-sm">
                    <span className="text-jadwal-text-muted">
                      {money(price)} × {pricedGuests}
                      {pricedGuests > guests
                        ? ` (${t('activity.minimumShort', { defaultValue: 'minimum' })})`
                        : ''}
                    </span>
                    <span className="font-semibold text-jadwal-text tabular-nums">
                      {money(totalPrice)}
                    </span>
                  </div>
                </>
              ) : null}

              {isDaily ? (
                <p className="mt-4 text-xs text-jadwal-text-muted">
                  {t('activity.finalAfterDates', {
                    defaultValue: 'Final total calculated after selecting dates',
                  })}
                </p>
              ) : null}

              <div className="mt-3 pt-3 border-t border-jadwal-border-subtle flex items-baseline justify-between">
                <span className="font-semibold text-jadwal-text">
                  {t('booking.total')}
                </span>
                <span className="font-display text-2xl font-bold tracking-[-0.5px] text-jadwal-text tabular-nums">
                  {money(isDaily ? price : totalPrice)}
                </span>
              </div>

              {user?.role === 'ADMIN' || user?.role === 'VENDOR' ? (
                <div className="mt-4 py-3 px-4 rounded-xl bg-jadwal-surface-muted text-center text-sm text-jadwal-text-muted">
                  {user?.role === 'ADMIN'
                    ? t('activity.adminsCannotBook')
                    : t('activity.vendorsCannotBook')}
                </div>
              ) : (
                <Button
                  full
                  size="lg"
                  className="mt-4"
                  iconEnd={
                    isRtl ? (
                      <ChevronLeft className="h-4 w-4" aria-hidden="true" />
                    ) : (
                      <ChevronRight className="h-4 w-4" aria-hidden="true" />
                    )
                  }
                  onClick={handleBookNow}
                >
                  {t('activity.bookNow')}
                </Button>
              )}

              <div className="mt-4 flex flex-col gap-1.5 text-xs text-jadwal-text-muted">
                <div className="flex items-center gap-1.5">
                  <CheckCircle
                    className="h-3.5 w-3.5 text-jadwal-success"
                    aria-hidden="true"
                  />
                  <span>
                    {t('activity.instantConfirmation', {
                      defaultValue: 'Instant confirmation',
                    })}
                  </span>
                </div>
                {policyLevel && cancelPolicyLabel ? (
                  <CancelBadge
                    level={policyLevel}
                    label={cancelPolicyLabel}
                    compact
                  />
                ) : null}
              </div>
            </div>
          </div>
        </aside>
      </div>

      {moreLikeThis}

      {/* Mobile pinned booking CTA */}
      <BookBar>
        {/* Two columns: the price, and the Book button at its own width. The
            price column may shrink (minmax(0,1fr)) and wrap, so the two always
            fit side by side, down to 320px and in Arabic. On a phone the kids
            prices and the minimum-guests note get the full width under them
            instead of a narrow column that made the bar five lines tall; from
            640px up they stay under the price as before. `jadwal-bar-safe`
            keeps the button clear of the iPhone home indicator. */}
        <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 p-3 jadwal-bar-safe max-w-7xl mx-auto">
          <div className="col-start-1 row-start-1 min-w-0">
            <div className="text-[11px] text-jadwal-text-muted">
              {t('activity.from', { defaultValue: 'from' })}
            </div>
            <div className="font-display text-lg font-bold tracking-[-0.3px] text-jadwal-text tabular-nums">
              {wholeAmount(price)}{' '}
              <span className="text-xs font-normal text-jadwal-text-muted">
                {currencyName}{' '}
                {/* Kept whole: on a narrow phone "/ unit · night" moves to a
                    second line together instead of leaving one word behind. */}
                <span className="whitespace-nowrap">
                  {isDaily
                    ? dailyUnitLabel
                    : isPerUnit
                      ? t('activity.perUnit', { defaultValue: '/ unit' })
                      : t('activity.perPerson', { defaultValue: '/ person' })}
                </span>
              </span>
            </div>
          </div>
          {guestTypesLine || showMinGuests ? (
            <div className="col-start-1 row-start-2 max-sm:col-span-2 min-w-0">
              {guestTypesLine ? (
                <div className="user-text text-[11px] text-jadwal-text-muted">{guestTypesLine}</div>
              ) : null}
              {showMinGuests ? (
                <div className="text-[11px] text-jadwal-text-muted">
                  {t('activity.minGuestsNote', { count: minGuests, defaultValue: 'Minimum {{count}} guests' })}
                </div>
              ) : null}
            </div>
          ) : null}
          {user?.role === 'ADMIN' || user?.role === 'VENDOR' ? (
            <span className="col-start-2 row-start-1 sm:row-span-2 max-w-36 text-end text-xs text-jadwal-text-muted">
              {user?.role === 'ADMIN'
                ? t('activity.cantBookAdmin', { defaultValue: "Admins can't book" })
                : t('activity.cantBookVendor', { defaultValue: "Vendors can't book" })}
            </span>
          ) : (
            <Button
              size="md"
              className="col-start-2 row-start-1 sm:row-span-2"
              iconEnd={
                isRtl ? (
                  <ChevronLeft className="h-4 w-4" aria-hidden="true" />
                ) : (
                  <ChevronRight className="h-4 w-4" aria-hidden="true" />
                )
              }
              onClick={handleBookNow}
            >
              {t('activity.bookNow')}
            </Button>
          )}
        </div>
      </BookBar>

      <Footer />

      {/* Lightbox */}
      {lightbox ? (
        <div
          className="fixed inset-0 z-9999 flex items-center justify-center bg-black/90 backdrop-blur-sm"
          onClick={() => setLightbox(null)}
          role="dialog"
          aria-label={t('activity.imageGallery')}
        >
          {/* Close, previous and next: 40px, and 44px to tap on a phone. */}
          <button
            type="button"
            onClick={() => setLightbox(null)}
            aria-label={t('common.close')}
            className="absolute top-4 inset-e-4 z-10 p-2 max-sm:p-2.5 rounded-xl bg-white/10 hover:bg-white/20 text-white transition-colors"
          >
            <X className="h-6 w-6" aria-hidden="true" />
          </button>
          <div className="absolute top-4 inset-s-4 z-10 px-3 py-1 rounded-lg bg-white/10 text-white text-sm font-medium">
            <span dir="ltr">
              {lightbox.index + 1} / {lightbox.images.length}
            </span>
          </div>
          {lightbox.images.length > 1 ? (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setLightbox(
                  (lb) =>
                    lb && {
                      ...lb,
                      index: (lb.index - 1 + lb.images.length) % lb.images.length,
                    },
                );
              }}
              aria-label={t('common.previous', { defaultValue: 'Previous' })}
              className="absolute inset-s-4 p-2 max-sm:p-2.5 rounded-xl bg-white/10 hover:bg-white/20 text-white transition-colors"
            >
              {/* Mirrored in Arabic: the button is on the right there and
                  the arrow must point away from the photo, not into it. */}
              <ChevronLeft className="h-6 w-6 rtl:-scale-x-100" aria-hidden="true" />
            </button>
          ) : null}
          {/* On a phone the photo stops short of the close button and the
              thumbnails. `dvh` is the height actually visible: with Safari's
              toolbar showing, 85vh ran underneath both. */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={lightbox.images[lightbox.index]}
            alt={`${title} ${lightbox.index + 1}`}
            width={1600}
            height={1000}
            decoding="async"
            className="max-h-[85vh] max-sm:max-h-[calc(100dvh-12rem)] max-w-[90vw] rounded-xl object-contain shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          />
          {lightbox.images.length > 1 ? (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setLightbox(
                  (lb) =>
                    lb && { ...lb, index: (lb.index + 1) % lb.images.length },
                );
              }}
              aria-label={t('common.next')}
              className="absolute inset-e-4 p-2 max-sm:p-2.5 rounded-xl bg-white/10 hover:bg-white/20 text-white transition-colors"
            >
              <ChevronRight className="h-6 w-6 rtl:-scale-x-100" aria-hidden="true" />
            </button>
          ) : null}
          {lightbox.images.length > 1 ? (
            <div className="absolute bottom-[max(1rem,env(safe-area-inset-bottom,0px))] flex gap-2 overflow-x-auto max-w-[90vw] px-2">
              {lightbox.images.map((img, i) => (
                <button
                  key={i}
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setLightbox((lb) => lb && { ...lb, index: i });
                  }}
                  className={cn(
                    'shrink-0 h-14 w-20 rounded-lg overflow-hidden border-2 transition-all',
                    i === lightbox.index
                      ? 'border-white'
                      : 'border-white/20 opacity-60 hover:opacity-100',
                  )}
                  aria-label={t('activity.imageNumber', { n: i + 1, defaultValue: 'Image {{n}}' })}
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={img}
                    alt=""
                    width={80}
                    height={56}
                    loading="lazy"
                    decoding="async"
                    className="h-full w-full object-cover"
                  />
                </button>
              ))}
            </div>
          ) : null}
        </div>
      ) : null}

      <TermsAcceptModal
        open={termsModalOpen}
        onAccepted={() => { setTermsModalOpen(false); if (pendingBookUrl) router.push(pendingBookUrl); }}
        onCancel={() => setTermsModalOpen(false)}
      />
    </div>
  );
}
