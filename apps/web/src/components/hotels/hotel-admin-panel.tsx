'use client';

/**
 * Admin-only part of the hotel editor: the go-live checklist with the status
 * buttons, and the hotel's own commission. Loaded on the admin side only.
 */
import { useEffect, useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import type { HotelDetail } from '@/lib/hotel-types';
import { adminHotelApi, type StatusBody } from './hotel-api';
import { parseCommission } from './hotel-form';
import { Btn, Card, Confirm, GoLive, NumInput, StatusBadge, mutedCls, useHotel } from './hotel-ui';

type NewStatus = 'ACTIVE' | 'INACTIVE' | 'BLOCKED';

export default function HotelAdminPanel({ hotel, dirty }: { hotel: HotelDetail; dirty: boolean }) {
  const { tt, hotelId, fail, done, setHotel, setDirty } = useHotel();
  const [ask, setAsk] = useState<NewStatus | null>(null);

  const status = useMutation({
    mutationFn: (body: StatusBody) => adminHotelApi.setStatus(hotelId, body),
    onSuccess: (data) => {
      setHotel(data);
      done('admin.statusSaved');
    },
    onError: fail,
    onSettled: () => setAsk(null),
  });

  const savedPct = hotel.hotel.commissionPct == null ? null : Number(hotel.hotel.commissionPct);
  const [seenPct, setSeenPct] = useState(savedPct);
  const [pct, setPct] = useState(savedPct == null ? '' : String(savedPct));
  if (seenPct !== savedPct) {
    // The hotel was loaded again with another commission: show that one.
    setSeenPct(savedPct);
    setPct(savedPct == null ? '' : String(savedPct));
  }
  const newPct = parseCommission(pct);
  // A typed commission that is not saved yet counts as unsaved work, also when it cannot be read.
  const pctDirty = newPct !== savedPct;
  useEffect(() => {
    setDirty('admin', pctDirty);
    return () => setDirty('admin', false);
  }, [pctDirty, setDirty]);
  const commission = useMutation({
    mutationFn: () => adminHotelApi.setCommission(hotelId, newPct ?? null),
    onSuccess: (data) => {
      setHotel(data);
      done('admin.commissionSaved');
    },
    onError: fail,
  });

  const { canGoLive, missing } = hotel.goLive;
  return (
    <>
      <Card title={tt('admin.title')} action={<StatusBadge status={hotel.status} tt={tt} />}>
        {hotel.vendor && <p className={mutedCls}>{tt('admin.vendor', { name: hotel.vendor.businessNameEn })}</p>}
        <p className="mt-3 mb-2 text-sm font-medium text-gray-800 dark:text-slate-200">{tt(canGoLive ? 'admin.ready' : 'admin.notReady')}</p>
        <GoLive missing={missing} all />
        {/* The checklist reads the saved hotel, so unsaved edits must be saved before a decision. */}
        {dirty && <p className="mt-3 text-sm text-amber-600 dark:text-amber-400">{tt('admin.saveFirst')}</p>}
        <div className="mt-4 flex flex-wrap gap-2">
          {hotel.status !== 'ACTIVE' && (
            <Btn kind="primary" disabled={dirty || !canGoLive} onClick={() => setAsk('ACTIVE')}>
              {tt('admin.approve')}
            </Btn>
          )}
          {hotel.status === 'ACTIVE' && (
            <Btn disabled={dirty} onClick={() => setAsk('INACTIVE')}>
              {tt('admin.offline')}
            </Btn>
          )}
          {hotel.status !== 'BLOCKED' && (
            <Btn kind="dangerOutline" disabled={dirty} onClick={() => setAsk('BLOCKED')}>
              {tt('admin.refuse')}
            </Btn>
          )}
        </div>
      </Card>

      <Card title={tt('admin.commission')} hint={tt('admin.commissionHint')}>
        <div className="flex items-start gap-3">
          <div className="min-w-0 flex-1 sm:max-w-xs">
            <NumInput money value={pct} onChange={setPct} bad={newPct === undefined} suffix="%" aria-label={tt('admin.commission')} />
          </div>
          <Btn kind="primary" busy={commission.isPending} disabled={newPct === undefined || !pctDirty} onClick={() => commission.mutate()}>
            {tt('admin.commissionSave')}
          </Btn>
        </div>
        {newPct === undefined && <p className="mt-1 text-xs text-red-500">{tt('form.percent')}</p>}
      </Card>

      {ask && (
        <Confirm
          title={tt(`admin.confirm.${ask}`)}
          body={tt(`admin.confirmBody.${ask}`)}
          yes={tt(ask === 'ACTIVE' ? 'admin.approve' : ask === 'INACTIVE' ? 'admin.offline' : 'admin.refuse')}
          danger={ask === 'BLOCKED'}
          reason={ask === 'BLOCKED'}
          // The vendor's notification carries the whole reason, and it has room for 300 characters.
          reasonMax={300}
          busy={status.isPending}
          onYes={(reason) => status.mutate(ask === 'BLOCKED' ? { status: ask, reason } : { status: ask })}
          onClose={() => setAsk(null)}
        />
      )}
    </>
  );
}
