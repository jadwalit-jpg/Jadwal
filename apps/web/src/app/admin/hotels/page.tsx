'use client';

import { useCallback, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { ChevronLeft, ChevronRight, Plus, Search, Star } from 'lucide-react';
import api from '@/lib/api';
import CustomSelect from '@/components/custom-select';
import type { HotelListResponse, HotelStatus, HotelSummary } from '@/lib/hotel-types';
import AdminLayout from '../_components/admin-layout';
import { HOTEL_STATUS_LABEL, commissionLabel, currencyByCity, fromPriceLabel } from './_components/hotel-admin';

const STATUS_CLS: Record<HotelStatus, string> = {
  ACTIVE: 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400',
  PENDING: 'bg-amber-500/10 text-amber-600 dark:text-amber-400',
  INACTIVE: 'bg-gray-500/10 text-gray-600 dark:text-gray-400',
  BLOCKED: 'bg-red-500/10 text-red-600 dark:text-red-400',
};

const STATUS_OPTIONS = (Object.keys(HOTEL_STATUS_LABEL) as HotelStatus[]).map((value) => ({
  value,
  label: HOTEL_STATUS_LABEL[value],
}));

const muted = 'text-gray-400 dark:text-slate-500';
const th = 'text-start px-4 py-4 text-xs font-semibold text-gray-500 dark:text-slate-400 uppercase tracking-wider';
const td = 'px-4 py-4 text-gray-600 dark:text-slate-300';
const openBtn =
  'inline-flex min-h-11 xl:min-h-0 items-center justify-center px-4 py-2 rounded-xl text-sm font-medium bg-blue-50 dark:bg-blue-900/20 text-blue-700 dark:text-blue-400 hover:bg-blue-100 dark:hover:bg-blue-900/30 transition-colors';
const pageBtn = 'p-2 rounded-lg hover:bg-gray-100 dark:hover:bg-slate-800 disabled:opacity-30 transition-all';

function StatusBadge({ status }: { status: HotelStatus }) {
  // An unknown status from a newer API must not break the list.
  return (
    <span className={`inline-flex shrink-0 items-center px-2.5 py-1 rounded-lg text-xs font-medium ${STATUS_CLS[status] ?? STATUS_CLS.PENDING}`}>
      {HOTEL_STATUS_LABEL[status] ?? status}
    </span>
  );
}

function Name({ hotel }: { hotel: HotelSummary }) {
  return (
    <div className="flex min-w-0 items-center gap-3">
      <div className="h-11 w-14 shrink-0 overflow-hidden rounded-lg bg-gray-100 dark:bg-slate-800">
        {hotel.coverImage ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={hotel.coverImage} alt="" width={56} height={44} loading="lazy" decoding="async" className="h-full w-full object-cover" />
        ) : (
          <div className={`grid h-full w-full place-items-center text-[10px] ${muted}`}>No photo</div>
        )}
      </div>
      <div className="min-w-0">
        <p className="font-medium text-gray-900 dark:text-white wrap-break-word">{hotel.titleEn}</p>
        {/* text-end keeps the Arabic name under the English one on this left-to-right screen. */}
        <p dir="rtl" className={`text-xs text-end wrap-break-word ${muted}`}>{hotel.titleAr}</p>
      </div>
    </div>
  );
}

const place = (hotel: HotelSummary) => (hotel.area ? `${hotel.city.nameEn} / ${hotel.area.nameEn}` : hotel.city.nameEn);

function Stars({ value }: { value: number | null }) {
  if (!value) return <span className={muted}>Not set</span>;
  return (
    <span className="inline-flex items-center gap-0.5" role="img" aria-label={`${value} of 5 stars`}>
      {Array.from({ length: value }, (_, i) => (
        <Star key={i} className="h-3.5 w-3.5 fill-amber-400 text-amber-400" />
      ))}
    </span>
  );
}

function Rooms({ hotel }: { hotel: HotelSummary }) {
  return (
    <span className="inline-flex flex-wrap items-center gap-x-2 gap-y-1">
      {hotel.roomTypeCount}
      {hotel.pendingRoomTypes > 0 && (
        <span className="px-2 py-0.5 rounded-lg text-xs font-medium bg-amber-500/10 text-amber-600 dark:text-amber-400">
          {hotel.pendingRoomTypes} waiting
        </span>
      )}
    </span>
  );
}

/** One labelled value on a phone card. */
function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className={`text-xs ${muted}`}>{label}</dt>
      <dd className="text-sm text-gray-700 dark:text-slate-300 wrap-break-word">{children}</dd>
    </div>
  );
}

/** The screen without the admin frame around it. */
export function HotelsList() {
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const debounceRef = useRef<ReturnType<typeof setTimeout>>(undefined);

  const handleSearch = useCallback((val: string) => {
    setSearch(val);
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => { setDebouncedSearch(val.trim()); setPage(1); }, 300);
  }, []);

  const { data, isLoading, isError, refetch } = useQuery<HotelListResponse>({
    queryKey: ['admin', 'hotels', page, debouncedSearch, statusFilter],
    queryFn: async () => {
      const params = new URLSearchParams();
      params.set('page', String(page));
      params.set('limit', '20');
      if (debouncedSearch) params.set('search', debouncedSearch);
      if (statusFilter) params.set('status', statusFilter);
      const { data } = await api.get(`/admin/hotels?${params}`);
      return data;
    },
    // Vendors add room types at any time. Opening the list must show what
    // waits now, the same number the sidebar badge shows.
    refetchOnMount: 'always',
  });

  const { data: settings } = useQuery<{ staysEnabled?: boolean }>({
    queryKey: ['admin', 'settings', 'platform'],
    queryFn: async () => { const { data } = await api.get('/admin/settings/platform'); return data; },
  });

  // The list has no currency of its own: see currencyByCity().
  const { data: cities } = useQuery<{ id: string; countryId: string }[]>({
    queryKey: ['admin', 'cities'],
    queryFn: () => api.get('/admin/settings/cities').then((r) => r.data),
  });
  const { data: countries } = useQuery<{ id: string; currencyCode: string }[]>({
    queryKey: ['admin', 'settings', 'countries'],
    queryFn: () => api.get('/admin/settings/countries').then((r) => r.data),
  });
  const currency = useMemo(() => currencyByCity(cities ?? [], countries ?? []), [cities, countries]);
  const price = (hotel: HotelSummary) =>
    fromPriceLabel(hotel.fromPrice, currency.get(hotel.city.id)) ?? <span className={muted}>No price yet</span>;

  // The page asked for no longer exists (hotels were removed): show the last one.
  if (data && data.totalPages > 0 && page > data.totalPages) setPage(data.totalPages);

  const hotels = data?.data ?? [];
  const filtered = !!debouncedSearch || !!statusFilter;

  return (
    <>
      {settings && (
        <p className="mb-5 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-gray-600 dark:text-slate-300">
          <span className={`h-2 w-2 shrink-0 rounded-full ${settings.staysEnabled ? 'bg-emerald-500' : 'bg-gray-400'}`} aria-hidden="true" />
          {settings.staysEnabled
            ? 'Stays is ON. Customers can see hotels that are live.'
            : 'Stays is OFF. Customers cannot see hotels yet.'}
          <Link href="/admin/settings" className="font-medium text-blue-600 dark:text-blue-400 hover:underline">
            Change in Settings
          </Link>
        </p>
      )}

      {/* Toolbar */}
      <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3 mb-6">
        <div className="flex flex-1 flex-col sm:flex-row sm:items-center gap-3">
          <div className="relative flex-1 sm:max-w-sm">
            <Search className={`absolute inset-s-3 top-1/2 -translate-y-1/2 h-4 w-4 ${muted}`} />
            <input
              type="text"
              aria-label="Search hotels"
              placeholder="Search by hotel or vendor name..."
              value={search}
              onChange={(e) => handleSearch(e.target.value)}
              className="w-full ps-10 pe-4 py-2.5 bg-white dark:bg-slate-900/50 border border-gray-200 dark:border-slate-800 rounded-xl text-sm text-gray-900 dark:text-white placeholder:text-gray-400 dark:placeholder:text-slate-500 outline-none focus:border-blue-500 focus:ring-1 focus:ring-blue-500 transition-all"
            />
          </div>
          <CustomSelect
            options={STATUS_OPTIONS}
            value={statusFilter}
            onChange={(val) => { setStatusFilter(val); setPage(1); }}
            placeholder="All statuses"
            className="sm:w-52"
          />
        </div>
        <Link
          href="/admin/hotels/new"
          className="inline-flex items-center justify-center gap-2 px-4 py-2.5 bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold rounded-xl transition-all shadow-sm"
        >
          <Plus className="h-4 w-4" /> New hotel
        </Link>
      </div>

      {isLoading ? (
        <div className="space-y-3" aria-busy="true">
          {Array.from({ length: 6 }).map((_, i) => (
            <div key={i} className="h-16 bg-gray-100 dark:bg-slate-800/60 rounded-xl animate-pulse" />
          ))}
        </div>
      ) : isError ? (
        <div className="rounded-2xl border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/30 px-4 py-6 text-center text-sm text-red-700 dark:text-red-300">
          Could not load the hotels.{' '}
          <button type="button" onClick={() => refetch()} className="underline font-medium cursor-pointer">Try again</button>
        </div>
      ) : hotels.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-gray-300 dark:border-slate-700 px-4 py-12 text-center text-sm text-gray-500 dark:text-slate-400">
          {filtered ? 'No hotels match your search.' : 'No hotels yet. Use "New hotel" to add the first one.'}
        </div>
      ) : (
        <div className="rounded-2xl border border-gray-200/80 dark:border-slate-800/80 bg-white dark:bg-slate-900/50 overflow-hidden">
          {/* Below the widest screens: one card per hotel, so nothing scrolls sideways. */}
          <ul className="xl:hidden divide-y divide-gray-100 dark:divide-slate-800/60">
            {hotels.map((hotel) => (
              <li key={hotel.id} className="p-4 space-y-3">
                {/* On a narrow phone the badge drops under the name instead of squeezing it. */}
                <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-2">
                  <div className="min-w-0 flex-1 basis-48"><Name hotel={hotel} /></div>
                  <StatusBadge status={hotel.status} />
                </div>
                <dl className="grid grid-cols-2 sm:grid-cols-3 gap-x-4 gap-y-2">
                  <Fact label="Vendor">{hotel.vendor?.businessNameEn ?? '—'}</Fact>
                  <Fact label="City / area">{place(hotel)}</Fact>
                  <Fact label="Stars"><Stars value={hotel.starRating} /></Fact>
                  <Fact label="Room types"><Rooms hotel={hotel} /></Fact>
                  <Fact label="From price">{price(hotel)}</Fact>
                  <Fact label="Commission">{commissionLabel(hotel.commissionPct)}</Fact>
                </dl>
                <Link href={`/admin/hotels/${hotel.id}`} aria-label={`Open ${hotel.titleEn}`} className={`${openBtn} w-full sm:w-auto`}>
                  Open
                </Link>
              </li>
            ))}
          </ul>

          <div className="hidden xl:block overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-gray-200 dark:border-slate-800">
                  <th className={th}>Hotel</th>
                  <th className={th}>Vendor</th>
                  <th className={th}>City / area</th>
                  <th className={th}>Stars</th>
                  <th className={th}>Room types</th>
                  <th className={th}>From price</th>
                  <th className={th}>Commission</th>
                  <th className={th}>Status</th>
                  <th className={th}><span className="sr-only">Open</span></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100 dark:divide-slate-800/60">
                {hotels.map((hotel) => (
                  <tr key={hotel.id} className="hover:bg-gray-50/50 dark:hover:bg-slate-800/30 transition-colors">
                    <td className="px-4 py-4 max-w-[280px]"><Name hotel={hotel} /></td>
                    <td className={td}>{hotel.vendor?.businessNameEn ?? '—'}</td>
                    <td className={td}>{place(hotel)}</td>
                    <td className={td}><Stars value={hotel.starRating} /></td>
                    <td className={td}><Rooms hotel={hotel} /></td>
                    <td className={`${td} whitespace-nowrap`}>{price(hotel)}</td>
                    <td className={`${td} whitespace-nowrap`}>{commissionLabel(hotel.commissionPct)}</td>
                    <td className="px-4 py-4"><StatusBadge status={hotel.status} /></td>
                    <td className="px-4 py-4 text-end">
                      <Link href={`/admin/hotels/${hotel.id}`} aria-label={`Open ${hotel.titleEn}`} className={openBtn}>Open</Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {data && data.totalPages > 1 && (
            <div className="flex items-center justify-between px-4 xl:px-6 py-4 border-t border-gray-200 dark:border-slate-800">
              <p className="text-xs text-gray-500 dark:text-slate-400">
                Showing {((data.page - 1) * data.limit) + 1}–{Math.min(data.page * data.limit, data.total)} of {data.total}
              </p>
              <div className="flex items-center gap-2">
                <button type="button" aria-label="Previous page" onClick={() => setPage((p) => Math.max(1, p - 1))} disabled={page <= 1} className={pageBtn}>
                  <ChevronLeft className="h-4 w-4 text-gray-600 dark:text-slate-400" />
                </button>
                <span className="text-xs text-gray-600 dark:text-slate-400 font-medium">{data.page} / {data.totalPages}</span>
                <button type="button" aria-label="Next page" onClick={() => setPage((p) => Math.min(data.totalPages, p + 1))} disabled={page >= data.totalPages} className={pageBtn}>
                  <ChevronRight className="h-4 w-4 text-gray-600 dark:text-slate-400" />
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </>
  );
}

export default function AdminHotelsPage() {
  return (
    <AdminLayout title="Hotels" subtitle="Hotels and their room types">
      <HotelsList />
    </AdminLayout>
  );
}
