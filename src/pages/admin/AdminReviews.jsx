import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Check, Loader2, Star, Trash2, X, Undo2 } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { deleteAdminReview, fetchAdminReviews, updateAdminReviewStatus } from '@/lib/storeApi';

const TABS = [
  { value: 'pending', label: 'На перевірці' },
  { value: 'published', label: 'Опубліковані' },
  { value: 'rejected', label: 'Відхилені' },
  { value: 'all', label: 'Усі' },
];

const STATUS_BADGE = {
  pending: 'bg-amber-50 text-amber-700 border-amber-200',
  published: 'bg-green-50 text-green-700 border-green-200',
  rejected: 'bg-zinc-100 text-zinc-600 border-zinc-200',
};
const STATUS_LABEL = { pending: 'На перевірці', published: 'Опубліковано', rejected: 'Відхилено' };

export default function AdminReviews() {
  const [status, setStatus] = useState('pending');
  const [data, setData] = useState({ reviews: [], counts: {} });
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState('');
  const [busyId, setBusyId] = useState(null);

  const load = useCallback(async () => {
    setIsLoading(true);
    setError('');
    try {
      setData(await fetchAdminReviews(status));
    } catch (nextError) {
      setError(nextError?.message || 'Не вдалося завантажити відгуки');
    } finally {
      setIsLoading(false);
    }
  }, [status]);

  useEffect(() => {
    load();
  }, [load]);

  const changeStatus = async (review, nextStatus) => {
    setBusyId(review.id);
    try {
      await updateAdminReviewStatus(review.id, nextStatus);
      toast.success(nextStatus === 'published' ? 'Відгук опубліковано' : nextStatus === 'rejected' ? 'Відгук відхилено' : 'Відгук повернуто на перевірку');
      await load();
    } catch (nextError) {
      toast.error(nextError?.message || 'Не вдалося змінити статус');
    } finally {
      setBusyId(null);
    }
  };

  const remove = async (review) => {
    if (!window.confirm(`Видалити відгук від «${review.name}» назавжди? Це не можна скасувати.`)) return;
    setBusyId(review.id);
    try {
      await deleteAdminReview(review.id);
      toast.success('Відгук видалено');
      await load();
    } catch (nextError) {
      toast.error(nextError?.message || 'Не вдалося видалити відгук');
    } finally {
      setBusyId(null);
    }
  };

  const countFor = (value) => (value === 'all'
    ? Object.values(data.counts).reduce((sum, n) => sum + n, 0)
    : data.counts[value] || 0);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-zinc-900">Відгуки</h1>
        <p className="text-zinc-500">Нові відгуки зʼявляються на сайті лише після схвалення.</p>
      </div>

      <div className="flex flex-wrap gap-2">
        {TABS.map((tab) => (
          <button
            key={tab.value}
            type="button"
            onClick={() => setStatus(tab.value)}
            className={`rounded-lg border px-3 py-1.5 text-sm font-medium transition-colors ${
              status === tab.value ? 'border-orange-500 bg-orange-500 text-white' : 'border-zinc-200 bg-white text-zinc-700 hover:border-zinc-400'
            }`}
          >
            {tab.label} <span className="opacity-70">{countFor(tab.value)}</span>
          </button>
        ))}
      </div>

      <div className="bg-white rounded-xl border border-zinc-200 shadow-sm">
        {isLoading ? (
          <div className="py-16 flex items-center justify-center">
            <Loader2 className="w-7 h-7 animate-spin text-orange-500" />
          </div>
        ) : error ? (
          <p className="py-12 text-center text-red-600 font-medium">{error}</p>
        ) : data.reviews.length === 0 ? (
          <p className="py-12 text-center text-zinc-500">Відгуків немає</p>
        ) : (
          <ul className="divide-y divide-zinc-100">
            {data.reviews.map((review) => (
              <li key={review.id} className="p-4 sm:p-5 flex flex-col gap-3 md:flex-row md:items-start md:justify-between">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                    <span className="font-semibold text-zinc-900">{review.name}</span>
                    <span className="flex gap-0.5">
                      {[1, 2, 3, 4, 5].map((n) => (
                        <Star key={n} className={`w-4 h-4 ${n <= review.rating ? 'fill-yellow-400 text-yellow-400' : 'text-zinc-300'}`} />
                      ))}
                    </span>
                    <span className={`rounded-md border px-2 py-0.5 text-xs ${STATUS_BADGE[review.status] || STATUS_BADGE.rejected}`}>
                      {STATUS_LABEL[review.status] || review.status}
                    </span>
                    <span className="text-xs text-zinc-400">{new Date(review.createdAt).toLocaleString('uk-UA')}</span>
                  </div>
                  {review.product ? (
                    <Link to={`/product/${review.product.slug}`} target="_blank" className="mt-1 block text-sm text-orange-600 hover:underline">
                      {review.product.name}
                    </Link>
                  ) : null}
                  <p className="mt-2 whitespace-pre-line text-sm text-zinc-700">{review.text}</p>
                </div>

                <div className="flex shrink-0 gap-2">
                  {review.status !== 'published' ? (
                    <Button size="sm" disabled={busyId === review.id} onClick={() => changeStatus(review, 'published')} className="bg-green-600 hover:bg-green-700 text-white">
                      <Check className="w-4 h-4 mr-1" /> Схвалити
                    </Button>
                  ) : (
                    <Button size="sm" variant="outline" disabled={busyId === review.id} onClick={() => changeStatus(review, 'pending')}>
                      <Undo2 className="w-4 h-4 mr-1" /> Зняти з сайту
                    </Button>
                  )}
                  {review.status !== 'rejected' ? (
                    <Button size="sm" variant="outline" disabled={busyId === review.id} onClick={() => changeStatus(review, 'rejected')}>
                      <X className="w-4 h-4 mr-1" /> Відхилити
                    </Button>
                  ) : null}
                  <Button size="sm" variant="outline" disabled={busyId === review.id} onClick={() => remove(review)} className="text-red-600 hover:text-red-700" aria-label="Видалити">
                    <Trash2 className="w-4 h-4" />
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
