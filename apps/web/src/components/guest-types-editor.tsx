'use client';

import { useState } from 'react';
import { X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { MAX_GUEST_TYPES } from '@/lib/guest-types';

/** A guest type row in the listing forms. `id` is set by the server on save. */
export interface GuestTypeRow {
  id?: string;
  name: string;
  nameAr?: string;
  price: number;
  countsTowardCapacity: boolean;
  paysPerPersonExtras: boolean;
}

/** Rows as stored on the listing, for the form state. */
export function guestTypeRowsFrom(raw: unknown): GuestTypeRow[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((r): r is Record<string, unknown> => !!r && typeof r === 'object' && typeof (r as { name?: unknown }).name === 'string')
    .map((r) => ({
      ...(typeof r.id === 'string' ? { id: r.id } : {}),
      name: String(r.name),
      ...(typeof r.nameAr === 'string' && r.nameAr ? { nameAr: r.nameAr } : {}),
      price: Number(r.price) || 0,
      countsTowardCapacity: r.countsTowardCapacity !== false,
      paysPerPersonExtras: r.paysPerPersonExtras !== false,
    }));
}

interface Props {
  rows: GuestTypeRow[];
  onRowsChange: (rows: GuestTypeRow[]) => void;
  adultLabel: string;
  adultLabelAr: string;
  onAdultLabelChange: (en: string, ar: string) => void;
  currency: string;
  /** The page's input style, so the section looks like the rest of the form. */
  inputClassName: string;
}

/**
 * Kids prices: the "Guest types" section of the listing forms (admin + vendor),
 * laid out like the add-ons list. Adults are not a row — they pay the listing
 * price under the adult label. Shown for per-person listings only.
 */
export default function GuestTypesEditor({ rows, onRowsChange, adultLabel, adultLabelAr, onAdultLabelChange, currency, inputClassName }: Props) {
  const { t } = useTranslation();
  const [name, setName] = useState('');
  const [nameAr, setNameAr] = useState('');
  const [price, setPrice] = useState('');
  const k = (key: string, def: string) => t(`vendor.activities.wizard.ui.guestTypes.${key}`, def);

  const add = () => {
    const n = name.trim();
    if (!n || rows.length >= MAX_GUEST_TYPES) return;
    const nAr = nameAr.trim();
    const p = Math.max(0, Number(price) || 0);
    onRowsChange([...rows, { name: n, ...(nAr ? { nameAr: nAr } : {}), price: p, countsTowardCapacity: true, paysPerPersonExtras: true }]);
    setName(''); setNameAr(''); setPrice('');
  };
  const update = (i: number, patch: Partial<GuestTypeRow>) => onRowsChange(rows.map((r, idx) => (idx === i ? { ...r, ...patch } : r)));
  const remove = (i: number) => onRowsChange(rows.filter((_, idx) => idx !== i));
  const onEnter = (e: React.KeyboardEvent) => { if (e.key === 'Enter') { e.preventDefault(); add(); } };

  return (
    <div data-testid="guest-types-editor" className="mt-8 pt-6 border-t border-gray-200 dark:border-slate-800">
      <h3 className="text-base font-bold text-gray-900 dark:text-white mb-1">{k('title', 'Guest types')}</h3>
      <p className="text-sm text-gray-500 dark:text-slate-400 mb-4">
        {k('help', 'Guests who pay a different price from adults, e.g. Kids (3-10) or Under 3. Price 0 = free. Adults pay the price above. With guest types, the minimum guests counts adults only. Leave empty if every guest pays the same.')}
      </p>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 mb-4">
        <div>
          <label className="block text-xs font-medium text-gray-500 dark:text-slate-400 mb-1">{k('adultLabel', 'Adult label')}</label>
          <input type="text" value={adultLabel} onChange={e => onAdultLabelChange(e.target.value, adultLabelAr)} className={inputClassName} placeholder="Adults" maxLength={60} data-testid="guest-types-adult-label" />
        </div>
        <div>
          <label className="block text-xs font-medium text-gray-500 dark:text-slate-400 mb-1">{k('adultLabelAr', 'Adult label (Arabic)')}</label>
          <input type="text" value={adultLabelAr} onChange={e => onAdultLabelChange(adultLabel, e.target.value)} className={inputClassName} placeholder="بالغين" maxLength={60} dir="rtl" data-testid="guest-types-adult-label-ar" />
        </div>
      </div>

      <div className="flex flex-wrap items-end gap-2 mb-3">
        <div className="flex-1 min-w-[180px]">
          <label className="block text-xs font-medium text-gray-500 dark:text-slate-400 mb-1">{k('name', 'Name')}</label>
          <input type="text" value={name} onChange={e => setName(e.target.value)} onKeyDown={onEnter} className={inputClassName} placeholder="Kids (3-10)" maxLength={60} data-testid="guest-type-name" />
        </div>
        <div className="flex-1 min-w-[180px]">
          <label className="block text-xs font-medium text-gray-500 dark:text-slate-400 mb-1">{k('nameAr', 'Name (Arabic)')}</label>
          <input type="text" value={nameAr} onChange={e => setNameAr(e.target.value)} onKeyDown={onEnter} className={inputClassName} placeholder="أطفال (3-10 سنوات)" maxLength={60} dir="rtl" data-testid="guest-type-name-ar" />
        </div>
        <div className="w-36">
          <label className="block text-xs font-medium text-gray-500 dark:text-slate-400 mb-1">{k('price', 'Price per person')}</label>
          <input type="number" min="0" step="0.01" value={price} onChange={e => setPrice(e.target.value)} onKeyDown={onEnter} className={inputClassName} placeholder="0" data-testid="guest-type-price" />
        </div>
        <button type="button" onClick={add} disabled={rows.length >= MAX_GUEST_TYPES} className="px-4 py-2.5 bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-sm font-medium rounded-xl transition-colors cursor-pointer" data-testid="guest-type-add">
          {k('add', 'Add')}
        </button>
      </div>

      {rows.length === 0 ? (
        <p className="text-sm text-gray-400 italic">{k('empty', 'No guest types: every guest pays the adult price')}</p>
      ) : (
        <div className="space-y-2">
          {rows.map((row, i) => (
            <div key={row.id ?? `new-${i}`} data-testid="guest-type-row" className="px-4 py-2.5 rounded-xl border text-sm bg-blue-50 dark:bg-blue-900/10 border-blue-200 dark:border-blue-800/30 text-blue-700 dark:text-blue-400">
              <div className="flex max-sm:flex-wrap items-center justify-between gap-3 max-sm:gap-y-1.5">
                <div className="flex max-sm:flex-wrap items-center gap-2 max-sm:gap-y-0.5 min-w-0">
                  <span className="font-medium truncate">{row.name}</span>
                  {row.nameAr ? <span dir="rtl" className="text-xs opacity-70 truncate">· {row.nameAr}</span> : null}
                </div>
                <div className="flex items-center gap-3 shrink-0 max-sm:ms-auto">
                  <span className="font-semibold">{row.price > 0 ? `${row.price} ${currency} /person` : k('free', 'Free')}</span>
                  <button type="button" onClick={() => remove(i)} aria-label={k('remove', 'Remove')} className="text-gray-400 hover:text-red-500 transition-colors cursor-pointer"><X className="h-4 w-4" /></button>
                </div>
              </div>
              <div className="mt-2 flex flex-wrap items-center gap-x-5 gap-y-1">
                <label className="flex items-center gap-1.5 cursor-pointer">
                  <input type="checkbox" role="switch" checked={row.countsTowardCapacity} onChange={e => update(i, { countsTowardCapacity: e.target.checked })} className="w-3.5 h-3.5 rounded text-blue-600 border-gray-300 dark:border-slate-600" />
                  <span className="text-xs text-gray-600 dark:text-slate-400">{k('countsTowardCapacity', 'Counts toward capacity')}</span>
                </label>
                <label className="flex items-center gap-1.5 cursor-pointer">
                  <input type="checkbox" role="switch" checked={row.paysPerPersonExtras} onChange={e => update(i, { paysPerPersonExtras: e.target.checked })} className="w-3.5 h-3.5 rounded text-blue-600 border-gray-300 dark:border-slate-600" />
                  <span className="text-xs text-gray-600 dark:text-slate-400">{k('paysPerPersonExtras', 'Pays per-person add-ons')}</span>
                </label>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
