'use client';

import { useState } from 'react';
import { useQuery, useMutation, useQueryClient, keepPreviousData } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import api from '@/lib/api';
import { getApiError } from '@/lib/api-error';
import { useToast } from '@/components/toast';
import { useDebouncedValue } from '@/lib/use-debounced-value';
import AdminLayout from '../_components/admin-layout';
import { Search, ChevronLeft, ChevronRight, Star, Trash2, AlertTriangle } from 'lucide-react';

type CommentStatus = 'PENDING' | 'APPROVED' | 'HIDDEN';
type CommentFlag = 'link' | 'email' | 'phone';
type CommentFilter = 'all' | 'pending';
type CommentAction = 'approve' | 'hide';

interface Review {
  id: string;
  rating: number;
  /** The customer's comment, as plain text. */
  text: string | null;
  /** Null when the review has no comment. */
  commentStatus: CommentStatus | null;
  /** What the server found in the comment that an admin should check first. */
  commentFlags: CommentFlag[];
  vendorReply: string | null;
  createdAt: string;
  customer: { fullName: string; email: string };
  activity: { titleEn: string };
}

interface ReviewsResponse {
  data: Review[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
  /** Every comment waiting for a decision, whatever the search or filter. */
  pendingComments: number;
}

const STATUS_LABEL: Record<CommentStatus, string> = {
  PENDING: 'adminReviews.statusPending',
  APPROVED: 'adminReviews.statusApproved',
  HIDDEN: 'adminReviews.statusHidden',
};

const STATUS_STYLE: Record<CommentStatus, string> = {
  PENDING: 'bg-amber-500/10 text-amber-700 dark:text-amber-400',
  APPROVED: 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-400',
  HIDDEN: 'bg-gray-500/10 text-gray-600 dark:text-slate-400',
};

const FLAG_LABEL: Record<CommentFlag, string> = {
  link: 'adminReviews.flagLink',
  email: 'adminReviews.flagEmail',
  phone: 'adminReviews.flagPhone',
};
const FLAG_ORDER: CommentFlag[] = ['link', 'email', 'phone'];

// Easy to tap on a phone: the filter is 44 px tall wherever the rows are cards,
// Approve and Hide always are.
const filterBtnCls =
  'flex-1 sm:flex-none inline-flex items-center justify-center gap-2 min-h-11 xl:min-h-9 px-2 sm:px-3 rounded-lg text-xs font-semibold transition-colors cursor-pointer';
const actionBtnCls =
  'max-sm:flex-1 sm:min-w-24 inline-flex items-center justify-center min-h-11 px-4 rounded-xl text-sm font-medium border transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed';

function TableSkeleton() {
  return (
    <div className="space-y-3">
      {Array.from({ length: 6 }).map((_, i) => (
        <div key={i} className="h-14 bg-gray-100 dark:bg-slate-800/60 rounded-xl animate-pulse" />
      ))}
    </div>
  );
}

export default function AdminReviewsPage() {
  const { t } = useTranslation();
  const [page, setPage] = useState(1);
  const [searchInput, setSearchInput] = useState('');
  const search = useDebouncedValue(searchInput);
  const [filter, setFilter] = useState<CommentFilter>('all');
  const [deleteConfirm, setDeleteConfirm] = useState<{ id: string } | null>(null);
  const queryClient = useQueryClient();
  const { toast } = useToast();

  const { data, isLoading, isPlaceholderData } = useQuery<ReviewsResponse>({
    queryKey: ['admin', 'reviews', page, search, filter],
    queryFn: async () => {
      const params = new URLSearchParams();
      params.set('page', String(page));
      params.set('limit', '20');
      if (search) params.set('search', search);
      if (filter === 'pending') params.set('comment', 'pending');
      const { data } = await api.get(`/admin/reviews?${params}`);
      return data;
    },
    staleTime: 30_000,
    // Keeps the rows and the waiting count on screen while another page or filter loads.
    placeholderData: keepPreviousData,
  });

  // Reloads the list and the waiting count. A decision or a delete can empty
  // the page being shown (always so for the last comment of a "pending"
  // page); then step back to the last page that still has rows.
  const refreshList = async () => {
    await queryClient.invalidateQueries({ queryKey: ['admin', 'reviews'] });
    const fresh = queryClient.getQueryData<ReviewsResponse>(['admin', 'reviews', page, search, filter]);
    if (fresh && fresh.data.length === 0 && page > 1) {
      const lastPage = Math.max(1, fresh.totalPages);
      // Not when the admin moved to another page while the list was loading.
      setPage((current) => (current === page ? Math.min(page, lastPage) : current));
    }
  };

  const deleteMutation = useMutation({
    mutationFn: async (reviewId: string) => {
      await api.delete(`/admin/reviews/${reviewId}`);
    },
    onSuccess: async () => {
      toast('Review deleted successfully');
      await refreshList();
    },
    onError: () => { toast('Failed to delete review', 'error'); },
  });

  // Approve shows the comment on the listing, Hide keeps it off. The stars count either way.
  const commentMutation = useMutation({
    mutationFn: async ({ id, action }: { id: string; action: CommentAction }) => {
      await api.patch(`/admin/reviews/${id}/comment`, { action });
    },
    // Awaited, so the buttons stay disabled until the rows show the new state.
    onSuccess: async (_data, { action }) => {
      toast(t(action === 'approve' ? 'adminReviews.approved' : 'adminReviews.hidden'));
      await refreshList();
    },
    onError: (err) => { toast(getApiError(err, t('adminReviews.actionFailed')), 'error'); },
  });

  const chooseFilter = (next: CommentFilter) => { setFilter(next); setPage(1); };

  return (
    <AdminLayout title="Reviews" subtitle="Moderate customer reviews">
      <div className="flex flex-col sm:flex-row items-start sm:items-center gap-4 mb-6">
        <div className="relative flex-1 w-full sm:max-w-sm">
          <Search className="absolute start-3 top-1/2 -translate-y-1/2 h-4 w-4 text-gray-400 dark:text-slate-500" />
          <input
            type="text"
            placeholder="Search by text or customer name..."
            value={searchInput}
            onChange={(e) => { setSearchInput(e.target.value); setPage(1); }}
            className="w-full ps-10 pe-4 py-2.5 bg-white dark:bg-slate-900/50 border border-gray-200 dark:border-slate-800 rounded-xl text-sm text-gray-900 dark:text-white placeholder:text-gray-400 dark:placeholder:text-slate-500 outline-none focus:border-blue-500 focus:ring-1 focus:ring-blue-500 transition-all"
          />
        </div>
        {/* All reviews / Pending comments, with how many comments wait for a decision */}
        <div role="group" className="flex w-full sm:w-auto items-stretch rounded-xl border border-gray-200 dark:border-slate-800 bg-white dark:bg-slate-900/50 p-1 shadow-sm">
          <button
            type="button"
            data-testid="reviews-filter-all"
            aria-pressed={filter === 'all'}
            onClick={() => chooseFilter('all')}
            className={`${filterBtnCls} ${filter === 'all' ? 'bg-blue-600 text-white shadow-sm' : 'text-gray-600 dark:text-slate-400 hover:bg-gray-100 dark:hover:bg-slate-800'}`}
          >
            {t('adminReviews.filterAll')}
          </button>
          <button
            type="button"
            data-testid="reviews-filter-pending"
            aria-pressed={filter === 'pending'}
            onClick={() => chooseFilter('pending')}
            className={`${filterBtnCls} ${filter === 'pending' ? 'bg-blue-600 text-white shadow-sm' : 'text-gray-600 dark:text-slate-400 hover:bg-gray-100 dark:hover:bg-slate-800'}`}
          >
            {t('adminReviews.filterPending')}
            {data && (
              <span
                data-testid="reviews-pending-count"
                className={`inline-flex items-center justify-center min-w-5 h-5 px-1.5 rounded-full text-[11px] font-bold tabular-nums ${
                  filter === 'pending' ? 'bg-white/20 text-white' : 'bg-amber-500/15 text-amber-700 dark:text-amber-400'
                }`}
              >
                {data.pendingComments ?? 0}
              </span>
            )}
          </button>
        </div>
      </div>

      {isLoading ? (
        <TableSkeleton />
      ) : (
        <div className="rounded-2xl border border-gray-200/80 dark:border-slate-800/80 bg-white dark:bg-slate-900/50 overflow-hidden">
          {/* One set of rows: a table from 1280 px up, stacked cards on anything narrower
              (six columns do not fit beside the sidebar below that). */}
          <div className={`overflow-x-auto transition-opacity ${isPlaceholderData ? 'opacity-60' : ''}`}>
            <table className="w-full text-sm max-xl:block">
              <thead className="max-xl:hidden">
                <tr className="border-b border-gray-200 dark:border-slate-800">
                  <th className="text-start px-6 py-4 text-xs font-semibold text-gray-500 dark:text-slate-400 uppercase tracking-wider">Customer</th>
                  <th className="text-start px-6 py-4 text-xs font-semibold text-gray-500 dark:text-slate-400 uppercase tracking-wider">Activity</th>
                  <th className="text-start px-6 py-4 text-xs font-semibold text-gray-500 dark:text-slate-400 uppercase tracking-wider">Rating</th>
                  <th className="text-start px-6 py-4 text-xs font-semibold text-gray-500 dark:text-slate-400 uppercase tracking-wider">Review</th>
                  <th className="text-start px-6 py-4 text-xs font-semibold text-gray-500 dark:text-slate-400 uppercase tracking-wider">Date</th>
                  <th className="text-end px-6 py-4 text-xs font-semibold text-gray-500 dark:text-slate-400 uppercase tracking-wider">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100 dark:divide-slate-800/60 max-xl:block">
                {data?.data.length === 0 && (
                  <tr className="max-xl:block">
                    <td colSpan={6} className="px-6 py-12 text-center text-gray-400 dark:text-slate-500 max-xl:block">
                      {filter === 'pending' && !search ? t('adminReviews.noPending') : 'No reviews found.'}
                    </td>
                  </tr>
                )}
                {data?.data.map((review) => {
                  // Any stored text is a comment, as on the server: a blank one saved
                  // long ago still waits in the queue, and Hide is how it is cleared.
                  const hasComment = !!review.text;
                  const status: CommentStatus = review.commentStatus ?? 'PENDING';
                  const flags = FLAG_ORDER.filter((f) => review.commentFlags?.includes(f));
                  return (
                    <tr
                      key={review.id}
                      className="hover:bg-gray-50/50 dark:hover:bg-slate-800/30 transition-colors max-xl:grid max-xl:grid-cols-[minmax(0,1fr)_auto] max-xl:items-center max-xl:gap-x-3 max-xl:gap-y-2 max-xl:p-4"
                    >
                      <td className="px-6 py-4 xl:min-w-40 xl:max-w-60 max-xl:p-0 max-xl:col-start-1 max-xl:row-start-1 max-xl:min-w-0">
                        <p className="font-medium text-gray-900 dark:text-white wrap-break-word max-xl:wrap-anywhere">{review.customer.fullName}</p>
                        <p className="text-xs text-gray-400 dark:text-slate-500 wrap-anywhere">{review.customer.email}</p>
                      </td>
                      <td className="px-6 py-4 text-gray-600 dark:text-slate-300 wrap-break-word max-w-[260px] xl:min-w-36 max-xl:p-0 max-xl:max-w-none max-xl:col-span-2 max-xl:row-start-2">{review.activity.titleEn}</td>
                      <td className="px-6 py-4 max-xl:p-0 max-xl:col-start-1 max-xl:row-start-3">
                        <div className="flex items-center gap-0.5">
                          {Array.from({ length: 5 }).map((_, i) => (
                            <Star key={i} className={`h-3.5 w-3.5 ${i < review.rating ? 'text-amber-400 fill-amber-400' : 'text-gray-300 dark:text-slate-600'}`} />
                          ))}
                        </div>
                      </td>
                      {hasComment ? (
                        <td className="px-6 py-4 xl:min-w-64 xl:max-w-sm max-xl:col-span-2 max-xl:row-start-4 max-xl:min-w-0 max-xl:rounded-xl max-xl:bg-gray-50 max-xl:dark:bg-slate-800/40 max-xl:p-3">
                          {/* Plain text only: never a link, never HTML. dir="auto" lets an Arabic comment read right to left. */}
                          <p
                            data-testid="review-comment-text"
                            dir="auto"
                            className="text-gray-700 dark:text-slate-200 leading-relaxed whitespace-pre-wrap wrap-anywhere max-h-120 overflow-y-auto"
                          >
                            {review.text}
                          </p>
                          <div className="mt-2 flex flex-wrap items-center gap-2">
                            <span
                              data-testid="review-comment-status"
                              data-status={status}
                              className={`inline-flex items-center px-2.5 py-1 rounded-full text-xs font-semibold ${STATUS_STYLE[status]}`}
                            >
                              {t(STATUS_LABEL[status])}
                            </span>
                            {flags.length > 0 && (
                              <span
                                data-testid="review-comment-flags"
                                className="inline-flex flex-wrap items-center gap-1.5 text-xs font-semibold text-red-700 dark:text-red-400"
                              >
                                <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                                <span>{t('adminReviews.flagged')}</span>
                                {flags.map((flag) => (
                                  <span key={flag} data-flag={flag} className="px-2 py-0.5 rounded-full bg-red-500/10">
                                    {t(FLAG_LABEL[flag])}
                                  </span>
                                ))}
                              </span>
                            )}
                          </div>
                          <div className="mt-3 flex flex-wrap gap-2">
                            {status !== 'APPROVED' && (
                              <button
                                type="button"
                                data-testid="review-comment-approve"
                                onClick={() => commentMutation.mutate({ id: review.id, action: 'approve' })}
                                disabled={commentMutation.isPending}
                                className={`${actionBtnCls} bg-emerald-50 dark:bg-emerald-900/20 text-emerald-700 dark:text-emerald-400 border-emerald-200 dark:border-emerald-800/50 hover:bg-emerald-100 dark:hover:bg-emerald-900/30`}
                              >
                                {t('adminReviews.approve')}
                              </button>
                            )}
                            {status !== 'HIDDEN' && (
                              <button
                                type="button"
                                data-testid="review-comment-hide"
                                onClick={() => commentMutation.mutate({ id: review.id, action: 'hide' })}
                                disabled={commentMutation.isPending}
                                className={`${actionBtnCls} bg-white dark:bg-slate-900/50 text-gray-700 dark:text-slate-300 border-gray-200 dark:border-slate-700 hover:bg-gray-100 dark:hover:bg-slate-800`}
                              >
                                {t('adminReviews.hide')}
                              </button>
                            )}
                          </div>
                        </td>
                      ) : (
                        <td className="px-6 py-4 text-gray-600 dark:text-slate-300 max-w-xs truncate max-xl:hidden">—</td>
                      )}
                      <td className="px-6 py-4 text-xs text-gray-500 dark:text-slate-400 whitespace-nowrap max-xl:p-0 max-xl:col-start-2 max-xl:row-start-3">
                        {new Date(review.createdAt).toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' })}
                      </td>
                      <td className="px-6 py-4 text-end max-xl:p-0 max-xl:col-start-2 max-xl:row-start-1">
                        <button
                          type="button"
                          onClick={() => setDeleteConfirm({ id: review.id })}
                          disabled={deleteMutation.isPending}
                          className="p-1.5 rounded-lg text-red-500 hover:bg-red-500/10 transition-all max-xl:inline-flex max-xl:items-center max-xl:justify-center max-xl:min-h-11 max-xl:min-w-11"
                          title="Delete review"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {data && data.totalPages > 1 && (
            <div className="flex items-center justify-between px-6 py-4 border-t border-gray-200 dark:border-slate-800">
              <p className="text-xs text-gray-500 dark:text-slate-400">
                Showing {((data.page - 1) * data.limit) + 1}–{Math.min(data.page * data.limit, data.total)} of {data.total}
              </p>
              <div className="flex items-center gap-2">
                <button onClick={() => setPage((p) => Math.max(1, p - 1))} disabled={page <= 1} aria-label="Previous page" className="p-2 rounded-lg hover:bg-gray-100 dark:hover:bg-slate-800 disabled:opacity-30 transition-all">
                  <ChevronLeft className="h-4 w-4 text-gray-600 dark:text-slate-400 rtl:-scale-x-100" />
                </button>
                <span className="text-xs text-gray-600 dark:text-slate-400 font-medium">{data.page} / {data.totalPages}</span>
                <button onClick={() => setPage((p) => Math.min(data.totalPages, p + 1))} disabled={page >= data.totalPages} aria-label="Next page" className="p-2 rounded-lg hover:bg-gray-100 dark:hover:bg-slate-800 disabled:opacity-30 transition-all">
                  <ChevronRight className="h-4 w-4 text-gray-600 dark:text-slate-400 rtl:-scale-x-100" />
                </button>
              </div>
            </div>
          )}
        </div>
      )}
      {deleteConfirm && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm">
          <div className="bg-white dark:bg-slate-900 rounded-2xl shadow-2xl p-6 w-full max-w-sm mx-4 border border-gray-200 dark:border-slate-700">
            <div className="flex items-center gap-3 mb-4">
              <div className="p-2 rounded-full bg-red-100 dark:bg-red-500/20">
                <AlertTriangle className="h-5 w-5 text-red-600 dark:text-red-400" />
              </div>
              <h3 className="text-lg font-semibold text-gray-900 dark:text-white">Delete Review</h3>
            </div>
            <p className="text-sm text-gray-600 dark:text-slate-400 mb-6">Are you sure you want to delete this review? This cannot be undone.</p>
            <div className="flex justify-end gap-3">
              <button type="button" onClick={() => setDeleteConfirm(null)} className="px-4 py-2 text-sm font-medium rounded-xl bg-gray-100 dark:bg-slate-800 text-gray-700 dark:text-slate-300 hover:bg-gray-200 dark:hover:bg-slate-700 transition-all cursor-pointer">Cancel</button>
              <button type="button" onClick={() => { deleteMutation.mutate(deleteConfirm.id); setDeleteConfirm(null); }} className="px-4 py-2 text-sm font-medium rounded-xl bg-red-600 hover:bg-red-700 text-white transition-all cursor-pointer">Delete</button>
            </div>
          </div>
        </div>
      )}
    </AdminLayout>
  );
}
