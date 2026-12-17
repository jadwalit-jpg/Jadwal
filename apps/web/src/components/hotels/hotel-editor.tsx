'use client';

/**
 * The hotel editor: one screen for both sides. A vendor opens it from
 * /vendor/<slug>/hotels/<id>, an admin from /admin/hotels/<id>. `mode` picks
 * the API routes, the language and the admin-only parts.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useToast } from '@/components/toast';
import { getApiError } from '@/lib/api-error';
import i18n from '@/lib/i18n';
import { cn } from '@/lib/utils';
import { adminHotelApi, catalogCities, vendorHotelApi } from './hotel-api';
import HotelDetails from './hotel-details';
import { hotelErrorText, type EditorMode } from './hotel-form';
import HotelRooms from './hotel-rooms';
import { Btn, HotelProvider, StatusBadge, byLang, cardCls, useCookieBannerRoom, type DirtyPart, type HotelCtx, type TT } from './hotel-ui';

// The calendar is only needed once its tab is opened.
const HotelPrices = dynamic(() => import('./hotel-prices'), {
  ssr: false,
  loading: () => <div className="h-72 w-full jadwal-skeleton rounded-2xl" />,
});

const TABS = ['details', 'rooms', 'prices'] as const;
type Tab = (typeof TABS)[number];
const HOUR = 60 * 60 * 1000;
const linkCls = 'inline-flex min-h-11 items-center gap-2 text-sm font-medium text-gray-600 dark:text-slate-400 hover:text-gray-900 dark:hover:text-white';

/** A link may open a tab directly: /admin/hotels/<id>?tab=rooms */
function firstTab(): Tab {
  if (typeof window === 'undefined') return 'details';
  const asked = new URLSearchParams(window.location.search).get('tab');
  return TABS.find((t) => t === asked) ?? 'details';
}

/**
 * Admin screens are in English, but the vendor strings are only loaded for the
 * language of the cookie (see vendor-translations-gate). An admin whose cookie
 * says Arabic would get raw keys, so the English ones are added here.
 */
function useEnglishStrings(needed: boolean): boolean {
  const [ready, setReady] = useState(() => !needed || !!i18n.getResource('en', 'translation', 'vendor.hotels.save'));
  useEffect(() => {
    if (ready) return;
    let gone = false;
    import('@/locales/en.vendor.json')
      .then((mod) => i18n.addResourceBundle('en', 'translation', { vendor: mod.default }, true, true))
      // A failed download must not leave an empty page; the keys show instead.
      .catch(() => undefined)
      .finally(() => {
        if (!gone) setReady(true);
      });
    return () => {
      gone = true;
    };
  }, [ready]);
  return ready;
}

/** HTTP status of a failed call, if the server answered. */
const httpStatus = (err: unknown) => (err as { response?: { status?: number } } | null)?.response?.status;
/** 404 = no such hotel (or not this vendor's). 400 = the id in the address is not an id at all. */
const isGone = (err: unknown) => httpStatus(err) === 404 || httpStatus(err) === 400;

/** Marks the history entry that the leave guard adds. */
const GUARD_ENTRY = 'hotelLeaveGuard';
const onGuardEntry = () => !!(window.history.state as Record<string, unknown> | null)?.[GUARD_ENTRY];

/**
 * Asks before unsaved changes are lost. The app router has no "before leaving"
 * hook, so each way out is watched here:
 * - closing or reloading the page (the browser asks in its own words);
 * - a click on any link of the page;
 * - the language switch and Sign out, which send a `jadwal:before-leave` event
 *   on the window first and stop when it is cancelled;
 * - the browser's Back button (see below).
 *
 * Back cannot be stopped, only undone. So while there are unsaved changes the
 * page keeps one extra history entry with the same address. Back then lands on
 * the page's own entry and nothing is lost. There the user is asked: "stay"
 * steps forward onto the extra entry again, "leave" goes back once more. With
 * nothing unsaved, Back from the extra entry goes straight on, so one press
 * leaves the page.
 *
 * Known limit: a language switch redraws the page and the browser forgets
 * which entry is the extra one. The first Back press after that lands on the
 * page's own entry and seems to do nothing; the second one leaves. Nothing is
 * lost either way.
 */
export function useLeaveGuard(dirty: boolean, question: string) {
  const guard = useRef({ dirty, question, url: '', extra: false, pushed: false, returning: false, leaving: false });

  useEffect(() => {
    const g = guard.current;
    g.dirty = dirty;
    g.question = question;
    // Once per editor: this also cuts off any entry ahead, so Forward cannot leave the page either.
    if (dirty && !g.pushed) {
      window.history.pushState({ [GUARD_ENTRY]: true }, '', window.location.href);
      g.pushed = true;
      g.extra = true;
    }
  }, [dirty, question]);

  useEffect(() => {
    const g = guard.current;
    g.url = window.location.href;
    // True after Back from another page onto an extra entry left by an earlier visit.
    g.extra = g.pushed || onGuardEntry();

    const stay = () => g.dirty && !window.confirm(g.question);
    let leavingTimer = 0;

    const onUnload = (e: BeforeUnloadEvent) => {
      if (!g.dirty || g.leaving) return;
      e.preventDefault();
      // Older browsers only ask when this is set.
      e.returnValue = '';
    };
    // A click on a link is caught here first; when the user stays, Next never sees it.
    const onClick = (e: MouseEvent) => {
      if (!g.dirty || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const link = e.target instanceof Element ? e.target.closest('a[href]') : null;
      if (!link || link.getAttribute('target') === '_blank') return;
      if (stay()) {
        e.preventDefault();
        e.stopPropagation();
      }
    };
    const onBeforeLeave = (e: Event) => {
      if (stay()) e.preventDefault();
    };
    const onPop = () => {
      if (g.leaving) {
        // An extra entry of an earlier visit has the same address: keep going until the page changes.
        if (window.location.href === g.url) window.history.back();
        return;
      }
      if (g.returning) {
        // Our own step forward after "stay".
        g.returning = false;
        g.extra = true;
        return;
      }
      const fromExtra = g.extra;
      g.extra = onGuardEntry();
      // Only Back from the extra entry onto this same page is ours to answer.
      if (!fromExtra || window.location.href !== g.url) return;
      if (stay()) {
        g.returning = true;
        window.history.forward();
        return;
      }
      g.leaving = true;
      window.history.back();
      // With no page behind this one, nothing happens and the editor stays open: watch it again.
      leavingTimer = window.setTimeout(() => {
        g.leaving = false;
      }, 1000);
    };

    window.addEventListener('beforeunload', onUnload);
    document.addEventListener('click', onClick, true);
    window.addEventListener('jadwal:before-leave', onBeforeLeave);
    window.addEventListener('popstate', onPop);
    return () => {
      window.clearTimeout(leavingTimer);
      window.removeEventListener('beforeunload', onUnload);
      document.removeEventListener('click', onClick, true);
      window.removeEventListener('jadwal:before-leave', onBeforeLeave);
      window.removeEventListener('popstate', onPop);
    };
  }, []);
}

export default function HotelEditor({ hotelId, mode, backHref }: { hotelId: string; mode: EditorMode; backHref: string }) {
  const admin = mode === 'admin';
  const api = admin ? adminHotelApi : vendorHotelApi;
  const { t, i18n: inst } = useTranslation();
  const { toast } = useToast();
  const qc = useQueryClient();
  const ready = useEnglishStrings(admin);

  const lang = !admin && inst.language === 'ar' ? 'ar' : 'en';
  // The admin side prints English, so it reads left to right even when the
  // admin's own language is Arabic and the page around it is right to left.
  const dir = admin ? 'ltr' : undefined;
  const tt = useMemo<TT>(() => {
    const base = admin ? i18n.getFixedT('en') : t;
    return (key, options) => String(base(`vendor.hotels.${key}`, options ?? {}));
  }, [admin, t]);

  const queryKey = useMemo(() => ['hotel', mode, hotelId], [mode, hotelId]);
  const {
    data: hotel,
    error,
    isLoading,
    refetch,
  } = useQuery({
    queryKey,
    queryFn: () => api.detail(hotelId),
    // An editor must not open on an old copy: the other side may have changed the hotel.
    refetchOnMount: 'always',
    // Asking again does not make a hotel appear that is not there.
    retry: (failures, err) => failures < 1 && !isGone(err),
  });

  // The hotel names its country and its currency. The city can only be changed
  // inside that country, so the public city list is cut down to it.
  const { data: allCities } = useQuery({ queryKey: ['hotel-catalog-cities'], queryFn: catalogCities, staleTime: HOUR });
  const countryId = hotel?.countryId;
  const cities = useMemo(() => (allCities ?? []).filter((c) => !!countryId && c.countryId === countryId), [allCities, countryId]);
  const currency = hotel?.currency ?? '';

  const dirtyParts = useRef<Record<DirtyPart, boolean>>({ details: false, room: false, prices: false, admin: false });
  const [dirty, setAnyDirty] = useState(false);
  const setDirty = useCallback<HotelCtx['setDirty']>((part, value) => {
    dirtyParts.current[part] = value;
    setAnyDirty(Object.values(dirtyParts.current).some(Boolean));
  }, []);
  useLeaveGuard(dirty, tt('unsaved'));
  const bannerRoom = useCookieBannerRoom();

  const ctx = useMemo<HotelCtx>(() => {
    // Hotel lists on both sides (and the vendor menu entry) show status, counts and prices.
    const lists = () => {
      qc.invalidateQueries({ predicate: (q) => q.queryKey.some((k) => typeof k === 'string' && k.includes('hotels')) });
      if (admin) qc.invalidateQueries({ queryKey: ['admin', 'notifications'] });
    };
    return {
      mode,
      lang,
      tt,
      api,
      hotelId,
      currency,
      setDirty,
      fail: (err) => {
        toast(hotelErrorText(err, tt, getApiError), 'error');
        // 409: the hotel is not in the state this page shows (changed on the
        // other side, or not ready). Load it again so the checklist, the
        // statuses and the buttons are true.
        if (httpStatus(err) === 409) {
          qc.invalidateQueries({ queryKey });
          lists();
        }
      },
      done: (key) => toast(tt(key), 'success'),
      reload: () => {
        qc.invalidateQueries({ queryKey });
        lists();
      },
      setHotel: (next) => {
        qc.setQueryData(queryKey, next);
        lists();
      },
    };
  }, [mode, admin, lang, tt, api, hotelId, currency, setDirty, toast, qc, queryKey]);

  const [tab, setTab] = useState<Tab>(firstTab);
  // The prices tab is loaded the first time it is opened, then kept.
  const [pricesSeen, setPricesSeen] = useState(tab === 'prices');
  const open = (next: Tab) => {
    setTab(next);
    if (next === 'prices') setPricesSeen(true);
  };

  const back = (
    <Link href={backHref} className={linkCls}>
      <ArrowLeft className={cn('h-4 w-4', lang === 'ar' && '-scale-x-100')} />
      {tt('back')}
    </Link>
  );

  if (!ready || isLoading) {
    return (
      <div className="mx-auto w-full max-w-4xl space-y-4" aria-busy="true" dir={dir}>
        <div className="h-8 w-2/3 jadwal-skeleton rounded-xl" />
        <div className="h-12 w-full jadwal-skeleton rounded-2xl" />
        <div className="h-64 w-full jadwal-skeleton rounded-2xl" />
        <div className="h-64 w-full jadwal-skeleton rounded-2xl" />
      </div>
    );
  }

  if (!hotel) {
    const gone = isGone(error);
    return (
      <div className="mx-auto w-full max-w-4xl" dir={dir}>
        {back}
        <div className={cn(cardCls, 'mt-2')}>
          <p className="text-sm text-gray-800 dark:text-slate-200">{tt(gone ? 'notFound' : 'loadFailed')}</p>
          {!gone && (
            <Btn className="mt-4" onClick={() => refetch()}>
              {tt('retry')}
            </Btn>
          )}
        </div>
      </div>
    );
  }

  return (
    <HotelProvider value={ctx}>
      {/* The empty space at the bottom keeps the last field clear of the floating save buttons, also while they sit above the cookie banner. */}
      <div className="mx-auto w-full max-w-4xl pb-40" style={bannerRoom ? { paddingBottom: `calc(10rem + ${bannerRoom}px)` } : undefined} dir={dir}>
        {back}
        <div className="mt-1 mb-4 flex flex-wrap items-center gap-x-3 gap-y-1">
          <h1 className="min-w-0 break-words text-2xl font-bold text-gray-900 dark:text-white">{byLang(lang, hotel.titleEn, hotel.titleAr)}</h1>
          <StatusBadge status={hotel.status} tt={tt} />
        </div>

        <div role="tablist" className="mb-4 grid grid-cols-3 gap-1 rounded-2xl bg-stone-200/70 dark:bg-slate-800 p-1">
          {TABS.map((id) => (
            <button
              key={id}
              type="button"
              role="tab"
              id={`hotel-tab-${id}`}
              aria-selected={tab === id}
              aria-controls={id !== 'prices' || pricesSeen ? `hotel-panel-${id}` : undefined}
              onClick={() => open(id)}
              className={cn(
                'min-h-11 rounded-xl px-1 text-sm font-semibold transition-colors cursor-pointer',
                tab === id
                  ? 'bg-white dark:bg-slate-900 text-[#1d4f35] dark:text-emerald-400 shadow-sm'
                  : 'text-gray-600 dark:text-slate-400 hover:text-gray-900 dark:hover:text-white',
              )}
            >
              {tt(`tabs.${id}`)}
              {id === 'rooms' && hotel.roomTypes.length > 0 && ` (${hotel.roomTypes.length})`}
            </button>
          ))}
        </div>

        {/* Tabs stay in the page when hidden, so text typed on one is not lost by a look at another. */}
        <div role="tabpanel" id="hotel-panel-details" aria-labelledby="hotel-tab-details" className={cn(tab !== 'details' && 'hidden')}>
          <HotelDetails hotel={hotel} cities={cities} />
        </div>
        <div role="tabpanel" id="hotel-panel-rooms" aria-labelledby="hotel-tab-rooms" className={cn(tab !== 'rooms' && 'hidden')}>
          <HotelRooms hotel={hotel} />
        </div>
        {pricesSeen && (
          <div role="tabpanel" id="hotel-panel-prices" aria-labelledby="hotel-tab-prices" className={cn(tab !== 'prices' && 'hidden')}>
            <HotelPrices hotel={hotel} />
          </div>
        )}
      </div>
    </HotelProvider>
  );
}
