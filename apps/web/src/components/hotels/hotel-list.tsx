'use client';

/** The vendor's hotels: one card per hotel, with a link to its editor. */
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { BedSingle, Pencil } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useAuth } from '@/context/auth-context';
import { cn } from '@/lib/utils';
import { catalogCountries, vendorHotelApi } from './hotel-api';
import { Btn, StatusBadge, Stars, byLang, cardCls, money, mutedCls, type TT } from './hotel-ui';

export default function HotelList() {
  const { t, i18n } = useTranslation();
  const { user } = useAuth();
  const { slug } = useParams() as { slug: string };
  const lang = i18n.language === 'ar' ? 'ar' : 'en';
  const tt: TT = (key, options) => String(t(`vendor.hotels.${key}`, options ?? {}));

  const {
    data: hotels = [],
    isLoading,
    isError,
    refetch,
  } = useQuery({
    // The same key as the menu entry in the sidebar, so one request serves both.
    queryKey: ['vendor-hotels', user?.id],
    queryFn: vendorHotelApi.list,
    enabled: !!user,
    // Status and prices change in the editor and on Jadwal's side.
    refetchOnMount: 'always',
  });
  // A hotel is priced in the currency of the vendor's country.
  const { data: countries } = useQuery({ queryKey: ['public-countries'], queryFn: catalogCountries, staleTime: 60 * 60 * 1000 });
  const currency = countries?.find((c) => c.id === user?.vendor?.countryId)?.currencyCode ?? 'QAR';

  return (
    <>
      <div className="mb-6">
        <h1 className="text-3xl font-bold tracking-tight">{tt('list.title')}</h1>
        <p className="text-gray-500 dark:text-slate-400 mt-1">{tt('list.subtitle')}</p>
      </div>

      {isLoading || !user ? (
        <div className="space-y-4 max-w-4xl" aria-busy="true">
          {[1, 2].map((i) => (
            <div key={i} className="h-32 bg-gray-100 dark:bg-slate-800 rounded-2xl animate-pulse" />
          ))}
        </div>
      ) : isError ? (
        <div className={cn(cardCls, 'max-w-4xl')}>
          <p className="text-sm">{tt('loadFailed')}</p>
          <Btn className="mt-4" onClick={() => refetch()}>
            {tt('retry')}
          </Btn>
        </div>
      ) : hotels.length === 0 ? (
        <div className={cn(cardCls, 'max-w-4xl py-12 text-center')}>
          <BedSingle className="mx-auto h-10 w-10 text-gray-300 dark:text-slate-600" />
          <p className="mt-3 font-semibold">{tt('list.empty')}</p>
          <p className={cn(mutedCls, 'mt-1')}>{tt('list.emptyHint')}</p>
        </div>
      ) : (
        <ul className="space-y-4 max-w-4xl">
          {hotels.map((h) => (
            <li key={h.id} className={cn(cardCls, 'flex flex-col gap-4 sm:flex-row sm:items-center')}>
              <div className="flex min-w-0 flex-1 items-start gap-4">
                {h.coverImage ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={h.coverImage} alt="" loading="lazy" className="h-20 w-20 shrink-0 rounded-xl object-cover" />
                ) : (
                  <div className="flex h-20 w-20 shrink-0 items-center justify-center rounded-xl bg-stone-100 dark:bg-slate-800 text-gray-400">
                    <BedSingle className="h-7 w-7" />
                  </div>
                )}
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="min-w-0 break-words text-lg font-semibold">{byLang(lang, h.titleEn, h.titleAr)}</h2>
                    <StatusBadge status={h.status} tt={tt} />
                  </div>
                  <p className={cn(mutedCls, 'mt-0.5 break-words')}>
                    {byLang(lang, h.city.nameEn, h.city.nameAr)}
                    {h.area && ` · ${byLang(lang, h.area.nameEn, h.area.nameAr)}`}
                  </p>
                  <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
                    <Stars value={h.starRating} label={tt('details.stars')} />
                    <span className="text-gray-600 dark:text-slate-300">{tt('list.roomTypes', { count: h.roomTypeCount })}</span>
                    <span className="font-medium">
                      {Number(h.fromPrice) > 0 ? tt('fromPrice', { price: money(h.fromPrice), currency }) : tt('rooms.noPrice')}
                    </span>
                  </div>
                  {h.pendingRoomTypes > 0 && (
                    <p className="mt-1 text-xs text-amber-600 dark:text-amber-400">{tt('list.waiting', { count: h.pendingRoomTypes })}</p>
                  )}
                </div>
              </div>
              <Link
                href={`/vendor/${slug}/hotels/${h.id}`}
                className="inline-flex min-h-11 shrink-0 items-center justify-center gap-2 rounded-xl bg-[#1d4f35] px-5 text-sm font-semibold text-white hover:bg-[#164030] transition-colors"
              >
                <Pencil className="h-4 w-4" />
                {tt('edit')}
              </Link>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
