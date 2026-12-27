'use client';

/**
 * The areas of one city (West Bay, The Pearl ...), in a window over the
 * cities page. Hotels pick one of these areas. Activities do not use them.
 */
import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Pencil, Trash2, X } from 'lucide-react';
import api from '@/lib/api';
import { getApiError } from '@/lib/api-error';
import { sanitize } from '@/lib/validation';
import { useToast } from '@/components/toast';
import type { HotelArea } from '@/lib/hotel-types';
import {
  areaChanges,
  areaNameTaken,
  hotelCountLabel,
  hotelErrorWords,
  nameProblem,
  parseOrder,
  type AreaForm,
} from '../../hotels/_components/hotel-admin';

// 16 px text on phones: iOS zooms the page when a smaller input gets focus.
const inputCls =
  'w-full px-3.5 py-2.5 bg-white dark:bg-slate-900/50 border border-gray-200 dark:border-slate-800 rounded-xl text-base sm:text-sm text-gray-900 dark:text-white placeholder:text-gray-400 dark:placeholder:text-slate-500 outline-none focus:border-blue-500 focus:ring-1 focus:ring-blue-500 transition-all';
const labelCls = 'block text-xs font-medium text-gray-600 dark:text-slate-400 mb-1';
const errorCls = 'mt-1 text-xs text-red-600 dark:text-red-400';
const iconBtn =
  'inline-flex h-11 w-11 items-center justify-center rounded-xl text-gray-500 dark:text-slate-400 hover:bg-gray-100 dark:hover:bg-slate-800 transition-colors cursor-pointer disabled:opacity-30 disabled:cursor-not-allowed';
const plainBtn =
  'min-h-11 px-4 text-sm font-medium text-gray-700 dark:text-slate-300 bg-gray-100 dark:bg-slate-800 rounded-xl hover:bg-gray-200 dark:hover:bg-slate-700 transition-colors cursor-pointer';
const mainBtn =
  'min-h-11 px-5 text-sm font-semibold text-white bg-blue-600 rounded-xl hover:bg-blue-700 transition-all disabled:opacity-50 cursor-pointer';

/** The three boxes of an area. With `area` it renames one; without, it adds one. */
function AreaFields({
  area,
  areas,
  busy,
  onSave,
  onCancel,
}: {
  area?: HotelArea;
  areas: HotelArea[];
  busy: boolean;
  onSave: (values: AreaForm) => void;
  onCancel?: () => void;
}) {
  const [nameEn, setNameEn] = useState(area?.nameEn ?? '');
  const [nameAr, setNameAr] = useState(area?.nameAr ?? '');
  const [order, setOrder] = useState(area ? String(area.sortOrder) : '');
  const [tried, setTried] = useState(false);

  const en = sanitize(nameEn);
  const ar = sanitize(nameAr);
  const sortOrder = parseOrder(order);
  const problems = {
    en: nameProblem(en, 'area') ?? (areaNameTaken(areas, en, area?.id) ? 'This city already has an area with this name.' : null),
    ar: nameProblem(ar, 'area'),
    order: sortOrder === undefined ? 'Write a whole number from 0 to 10000.' : null,
  };
  const id = area?.id ?? 'new';

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setTried(true);
    if (sortOrder === undefined || problems.en || problems.ar) return;
    onSave({ nameEn: en, nameAr: ar, sortOrder });
  }

  return (
    <form onSubmit={handleSubmit} noValidate className="grid grid-cols-1 sm:grid-cols-2 gap-3">
      <div>
        <label htmlFor={`area-en-${id}`} className={labelCls}>Name (English)</label>
        <input id={`area-en-${id}`} value={nameEn} onChange={(e) => setNameEn(e.target.value)} maxLength={80} placeholder="e.g. West Bay" className={inputCls} />
        {tried && problems.en && <p role="alert" className={errorCls}>{problems.en}</p>}
      </div>
      <div>
        <label htmlFor={`area-ar-${id}`} className={labelCls}>Name (Arabic)</label>
        <input id={`area-ar-${id}`} value={nameAr} onChange={(e) => setNameAr(e.target.value)} maxLength={80} dir="rtl" placeholder="مثال: الخليج الغربي" className={inputCls} />
        {tried && problems.ar && <p role="alert" className={errorCls}>{problems.ar}</p>}
      </div>
      <div>
        <label htmlFor={`area-order-${id}`} className={labelCls}>Order</label>
        <input id={`area-order-${id}`} value={order} onChange={(e) => setOrder(e.target.value)} inputMode="numeric" autoComplete="off" placeholder="0" className={inputCls} />
        {tried && problems.order
          ? <p role="alert" className={errorCls}>{problems.order}</p>
          : <p className="mt-1 text-xs text-gray-500 dark:text-slate-400">Lower numbers come first. Same number: by name.</p>}
      </div>
      <div className="flex items-start justify-end gap-2 sm:pt-5">
        {onCancel && <button type="button" onClick={onCancel} className={plainBtn}>Cancel</button>}
        <button type="submit" disabled={busy} className={mainBtn}>{area ? 'Save' : 'Add area'}</button>
      </div>
    </form>
  );
}

export default function AreasManager({ city, onClose }: { city: { id: string; nameEn: string }; onClose: () => void }) {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const [editingId, setEditingId] = useState<string | null>(null);
  // A new key empties the "add" boxes after an area was added.
  const [addKey, setAddKey] = useState(0);

  const { data: areas, isLoading, isError, refetch } = useQuery<HotelArea[]>({
    queryKey: ['admin', 'areas', city.id],
    queryFn: () => api.get('/admin/areas', { params: { cityId: city.id } }).then((r) => r.data),
    // How many hotels use an area changes outside this window.
    refetchOnMount: 'always',
  });

  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: ['admin', 'areas', city.id] });
    // The hotel editor and "New hotel" offer the same areas.
    queryClient.invalidateQueries({ queryKey: ['hotel-areas'] });
  };
  const fail = (err: unknown, fallback: string) => toast(hotelErrorWords(err) ?? getApiError(err, fallback), 'error');

  const add = useMutation({
    mutationFn: (values: AreaForm) => api.post('/admin/areas', { cityId: city.id, ...values }),
    onSuccess: () => { refresh(); setAddKey((k) => k + 1); toast('Area added'); },
    onError: (err) => fail(err, 'Could not add the area.'),
  });

  const save = useMutation({
    mutationFn: ({ id, changes }: { id: string; changes: Partial<AreaForm> }) => api.patch(`/admin/areas/${id}`, changes),
    onSuccess: () => { refresh(); setEditingId(null); toast('Area saved'); },
    onError: (err) => fail(err, 'Could not save the area.'),
  });

  const remove = useMutation({
    mutationFn: (id: string) => api.delete(`/admin/areas/${id}`),
    onSuccess: () => { refresh(); toast('Area deleted'); },
    // A hotel may have taken the area a moment ago: load the counts again.
    onError: (err) => { refresh(); fail(err, 'Could not delete the area.'); },
  });

  function saveArea(area: HotelArea, values: AreaForm) {
    const changes = areaChanges(area, values);
    if (Object.keys(changes).length === 0) setEditingId(null);
    else save.mutate({ id: area.id, changes });
  }

  function removeArea(area: HotelArea) {
    if (window.confirm(`Delete the area "${area.nameEn}"?`)) remove.mutate(area.id);
  }

  // Escape leaves the rename boxes first, then the window, wherever the focus is.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (editingId) setEditingId(null);
      else onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [editingId, onClose]);

  const list = areas ?? [];

  return (
    <div role="dialog" aria-modal="true" aria-labelledby="areas-title" className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm">
      <div className="flex max-h-[90dvh] w-full max-w-lg mx-4 flex-col bg-white dark:bg-slate-900 rounded-2xl shadow-2xl border border-gray-200 dark:border-slate-800">
        <div className="flex items-start justify-between gap-3 px-4 sm:px-6 pt-4 sm:pt-6 pb-3">
          <div className="min-w-0">
            <h3 id="areas-title" className="text-lg font-semibold text-gray-900 dark:text-white wrap-break-word">Areas in {city.nameEn}</h3>
            <p className="text-sm text-gray-500 dark:text-slate-400">Parts of the city, like West Bay. A hotel picks one.</p>
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className={`${iconBtn} -me-2 -mt-2 shrink-0`}>
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="overflow-y-auto px-4 sm:px-6 pb-4 sm:pb-6">
          {isLoading ? (
            <div className="space-y-2" aria-busy="true">
              {Array.from({ length: 3 }).map((_, i) => (
                <div key={i} className="h-14 bg-gray-100 dark:bg-slate-800/60 rounded-xl animate-pulse" />
              ))}
            </div>
          ) : isError ? (
            <p className="rounded-xl border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/30 px-4 py-4 text-sm text-red-700 dark:text-red-300">
              Could not load the areas.{' '}
              <button type="button" onClick={() => refetch()} className="underline font-medium cursor-pointer">Try again</button>
            </p>
          ) : (
            <>
              {list.length === 0 ? (
                <p className="py-2 text-sm text-gray-500 dark:text-slate-400">This city has no areas yet. Add the first one below.</p>
              ) : (
                <ul className="divide-y divide-gray-100 dark:divide-slate-800/60">
                  {list.map((area) => {
                    const inUse = (area.hotelCount ?? 0) > 0;
                    return (
                      <li key={area.id} className="py-3">
                        {editingId === area.id ? (
                          <AreaFields
                            area={area}
                            areas={list}
                            busy={save.isPending}
                            onSave={(values) => saveArea(area, values)}
                            onCancel={() => setEditingId(null)}
                          />
                        ) : (
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <p className="font-medium text-gray-900 dark:text-white wrap-break-word">{area.nameEn}</p>
                              {/* text-end keeps the Arabic name under the English one on this left-to-right screen. */}
                              <p dir="rtl" className="text-sm text-end text-gray-600 dark:text-slate-300 wrap-break-word">{area.nameAr}</p>
                              <p className="mt-0.5 text-xs text-gray-500 dark:text-slate-400">
                                Order {area.sortOrder} · {hotelCountLabel(area.hotelCount)}
                              </p>
                              {inUse && (
                                <p id={`area-used-${area.id}`} className="text-xs text-gray-500 dark:text-slate-400">
                                  To delete it, first move {area.hotelCount === 1 ? 'the hotel' : 'the hotels'} to another area.
                                </p>
                              )}
                            </div>
                            <div className="flex shrink-0">
                              <button type="button" onClick={() => setEditingId(area.id)} aria-label={`Edit ${area.nameEn}`} className={iconBtn}>
                                <Pencil className="h-4 w-4" />
                              </button>
                              <button
                                type="button"
                                onClick={() => removeArea(area)}
                                disabled={inUse || remove.isPending}
                                aria-label={`Delete ${area.nameEn}`}
                                aria-describedby={inUse ? `area-used-${area.id}` : undefined}
                                className={`${iconBtn} hover:text-red-600 hover:bg-red-500/10`}
                              >
                                <Trash2 className="h-4 w-4" />
                              </button>
                            </div>
                          </div>
                        )}
                      </li>
                    );
                  })}
                </ul>
              )}

              <div className="mt-3 pt-4 border-t border-gray-200 dark:border-slate-800">
                <h4 className="text-sm font-semibold text-gray-900 dark:text-white mb-3">Add an area</h4>
                <AreaFields key={addKey} areas={list} busy={add.isPending} onSave={(values) => add.mutate(values)} />
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
