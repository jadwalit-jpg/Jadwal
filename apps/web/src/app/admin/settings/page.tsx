'use client';

import { useEffect, useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import api from '@/lib/api';
import { getApiError } from '@/lib/api-error';
import { sanitize } from '@/lib/validation';
import { useToast } from '@/components/toast';
import AdminLayout from '../_components/admin-layout';
import { BedDouble, Building2, Percent } from 'lucide-react';

interface PlatformSettings {
  id: string;
  defaultCommissionPct: string;
  platformName: string;
  supportEmail: string | null;
  supportPhone: string | null;
  aboutText: string | null;
  /** Hotels ("Stays") on the customer side. Off until an admin switches it on. */
  staysEnabled?: boolean;
  updatedAt: string;
}

const inputCls = 'w-full px-4 py-2.5 bg-white dark:bg-slate-900/50 border border-gray-200 dark:border-slate-800 rounded-xl text-sm text-gray-900 dark:text-white placeholder:text-gray-400 dark:placeholder:text-slate-500 outline-none focus:border-blue-500 focus:ring-1 focus:ring-blue-500 transition-all';
const labelCls = 'block text-sm font-medium text-gray-700 dark:text-slate-300 mb-1.5';

const PLATFORM_KEY = ['admin', 'settings', 'platform'];

/**
 * The one switch that shows hotels ("Stays") to customers. It saves as soon as
 * it is tapped, so the screen never shows a state that is not saved. Turning it
 * on changes what every customer sees, so that way asks first.
 */
export function StaysSwitch() {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const [asking, setAsking] = useState(false);

  const { data } = useQuery<PlatformSettings>({
    queryKey: PLATFORM_KEY,
    queryFn: async () => { const { data } = await api.get('/admin/settings/platform'); return data; },
  });
  const on = data?.staysEnabled ?? false;

  const save = useMutation({
    mutationFn: async (staysEnabled: boolean) => {
      const { data } = await api.patch('/admin/settings/platform', { staysEnabled });
      return data as PlatformSettings;
    },
    onSuccess: (saved, staysEnabled) => {
      // The answer is the saved settings row: show it without waiting for a reload.
      queryClient.setQueryData(PLATFORM_KEY, saved);
      toast(staysEnabled ? 'Stays is now ON for customers' : 'Stays is now OFF for customers');
    },
    onError: (err) => { toast(getApiError(err, 'Failed to save the Stays setting'), 'error'); },
    onSettled: () => setAsking(false),
  });

  // Escape answers the question like Cancel, wherever the focus is.
  useEffect(() => {
    if (!asking) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setAsking(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [asking]);

  return (
    <section>
      <div className="flex items-center gap-2 mb-4">
        <BedDouble className="h-5 w-5 text-blue-500" />
        <h3 className="text-lg font-semibold text-gray-900 dark:text-white">Stays</h3>
      </div>
      <div className="rounded-2xl border border-gray-200/80 dark:border-slate-800/80 bg-white dark:bg-slate-900/50 p-4 sm:p-6">
        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0">
            <p id="stays-label" className="text-sm font-medium text-gray-900 dark:text-white">Stays (hotels) visible to customers</p>
            <p id="stays-hint" className="mt-1 text-sm text-gray-500 dark:text-slate-400">
              While this is off, customers see no Stays tab, no hotel pages and cannot book rooms. Vendors and admins can still set hotels up.
            </p>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={on}
            aria-labelledby="stays-label"
            aria-describedby="stays-hint"
            disabled={!data || save.isPending}
            onClick={() => (on ? save.mutate(false) : setAsking(true))}
            className="flex min-h-11 shrink-0 items-center gap-2 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
          >
            <span className="text-sm font-semibold text-gray-700 dark:text-slate-300">{on ? 'ON' : 'OFF'}</span>
            <span className={`flex h-6 w-11 items-center rounded-full p-1 transition-colors ${on ? 'justify-end bg-blue-600' : 'justify-start bg-gray-300 dark:bg-slate-600'}`}>
              <span className="h-4 w-4 rounded-full bg-white shadow-sm" />
            </span>
          </button>
        </div>
      </div>

      {asking && (
        <div role="dialog" aria-modal="true" aria-labelledby="stays-confirm" className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm">
          <div className="bg-white dark:bg-slate-900 rounded-2xl shadow-2xl p-6 w-full max-w-sm mx-4 border border-gray-200 dark:border-slate-700">
            <h3 id="stays-confirm" className="text-lg font-semibold text-gray-900 dark:text-white mb-2">Show Stays to customers?</h3>
            <p className="text-sm text-gray-600 dark:text-slate-400 mb-6">
              Customers will see the Stays tab and every hotel that is live, and they can book rooms. You can switch it off again at any time.
            </p>
            <div className="flex justify-end gap-3">
              <button type="button" onClick={() => setAsking(false)} className="max-sm:min-h-11 px-4 py-2 text-sm font-medium rounded-xl bg-gray-100 dark:bg-slate-800 text-gray-700 dark:text-slate-300 hover:bg-gray-200 dark:hover:bg-slate-700 transition-all cursor-pointer">Cancel</button>
              <button type="button" onClick={() => save.mutate(true)} disabled={save.isPending} className="max-sm:min-h-11 px-4 py-2 text-sm font-semibold rounded-xl bg-blue-600 hover:bg-blue-700 text-white transition-all disabled:opacity-50 cursor-pointer">
                {save.isPending ? 'Saving...' : 'Turn on'}
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}

export default function AdminSettingsPage() {
  const queryClient = useQueryClient();
  const { toast } = useToast();

  const { data: platformSettings } = useQuery<PlatformSettings>({
    queryKey: ['admin', 'settings', 'platform'],
    queryFn: async () => { const { data } = await api.get('/admin/settings/platform'); return data; },
  });

  const platformInfoMutation = useMutation({
    mutationFn: async (dto: any) => { await api.patch('/admin/settings/platform', dto); },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['admin', 'settings', 'platform'] });
      toast('Platform settings saved successfully');
    },
    onError: () => { toast('Failed to save platform settings', 'error'); },
  });

  const commissionMutation = useMutation({
    mutationFn: async (pct: number) => { await api.patch('/admin/settings/platform', { defaultCommissionPct: pct }); },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['admin', 'settings', 'platform'] });
      toast('Commission settings saved successfully');
    },
    onError: () => { toast('Failed to save commission settings', 'error'); },
  });

  return (
    <AdminLayout title="Settings" subtitle="Manage platform information and commission settings">
      <div className="space-y-10">

        {/* Platform Info */}
        <section>
          <div className="flex items-center gap-2 mb-4">
            <Building2 className="h-5 w-5 text-indigo-500" />
            <h3 className="text-lg font-semibold text-gray-900 dark:text-white">Platform Info</h3>
          </div>
          <div className="rounded-2xl border border-gray-200/80 dark:border-slate-800/80 bg-white dark:bg-slate-900/50 p-6">
            <form key={`platform-${platformSettings?.updatedAt}`} onSubmit={(e) => {
              e.preventDefault();
              const fd = new FormData(e.currentTarget);
              platformInfoMutation.mutate({
                platformName: sanitize(fd.get('platformName') as string),
                supportEmail: fd.get('supportEmail') ? sanitize(fd.get('supportEmail') as string) : null,
                supportPhone: fd.get('supportPhone') ? sanitize(fd.get('supportPhone') as string) : null,
              });
            }} className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className={labelCls}>Platform Name</label>
                <input name="platformName" defaultValue={platformSettings?.platformName ?? 'AL Jadwal'} required className={inputCls} />
              </div>
              <div>
                <label className={labelCls}>Support Email</label>
                <input name="supportEmail" type="email" defaultValue={platformSettings?.supportEmail ?? ''} placeholder="jadwalit@gmail.com" className={inputCls} />
              </div>
              <div>
                <label className={labelCls}>Support Phone</label>
                <input name="supportPhone" defaultValue={platformSettings?.supportPhone ?? ''} placeholder="+974 xxxx xxxx" className={inputCls} />
              </div>
              <div className="sm:col-span-2 flex justify-end">
                <button type="submit" disabled={platformInfoMutation.isPending} className="px-5 py-2.5 bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold rounded-xl transition-all disabled:opacity-50 cursor-pointer">
                  {platformInfoMutation.isPending ? 'Saving...' : 'Save Platform Info'}
                </button>
              </div>
            </form>
          </div>
        </section>

        {/* Commission */}
        <section>
          <div className="flex items-center gap-2 mb-4">
            <Percent className="h-5 w-5 text-emerald-500" />
            <h3 className="text-lg font-semibold text-gray-900 dark:text-white">Commission</h3>
          </div>
          <div className="rounded-2xl border border-gray-200/80 dark:border-slate-800/80 bg-white dark:bg-slate-900/50 p-6">
            <form key={`commission-${platformSettings?.defaultCommissionPct}`} onSubmit={(e) => {
              e.preventDefault();
              const fd = new FormData(e.currentTarget);
              commissionMutation.mutate(Number(fd.get('pct')));
            }} className="flex items-end gap-4">
              <div className="flex-1 max-w-xs">
                <label className={labelCls}>Default Commission %</label>
                <input name="pct" type="number" step="0.01" min="0" max="100" defaultValue={platformSettings?.defaultCommissionPct ?? '10'} className={inputCls} />
              </div>
              <button type="submit" disabled={commissionMutation.isPending} className="px-5 py-2.5 bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold rounded-xl transition-all disabled:opacity-50 cursor-pointer">
                {commissionMutation.isPending ? 'Saving...' : 'Save'}
              </button>
            </form>
          </div>
        </section>

        <StaysSwitch />

      </div>
    </AdminLayout>
  );
}
