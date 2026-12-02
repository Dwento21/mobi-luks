import { Loader2, X } from 'lucide-react';
import { Button } from '@/components/ui/button';

export default function CancelOrderDialog({
  isOpen,
  orderNumber,
  reason,
  isSubmitting = false,
  onReasonChange,
  onCancel,
  onConfirm,
}) {
  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-zinc-950/50 px-4 py-6 backdrop-blur-sm">
      <div className="relative w-full max-w-md overflow-hidden rounded-3xl border border-orange-100 bg-white p-6 text-center shadow-2xl">
        <button
          type="button"
          className="absolute right-4 top-4 rounded-full p-2 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700"
          onClick={onCancel}
          disabled={isSubmitting}
          aria-label="Закрити"
        >
          <X className="h-4 w-4" />
        </button>

        <div className="pointer-events-none absolute -left-6 top-8 text-5xl opacity-20">✿</div>
        <div className="pointer-events-none absolute -right-4 bottom-10 text-6xl opacity-20">❀</div>

        <div className="mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-full bg-orange-50 text-4xl">
          😢
        </div>

        <h2 className="text-xl font-bold text-zinc-900">Скасувати замовлення?</h2>
        <p className="mt-2 text-sm text-zinc-500">
          Замовлення {orderNumber ? <span className="font-semibold text-zinc-900">{orderNumber}</span> : null} буде переведено в статус “Скасовано”.
        </p>

        <label className="mt-5 block text-left text-sm font-medium text-zinc-900" htmlFor="cancelReason">
          Причина скасування
        </label>
        <textarea
          id="cancelReason"
          className="mt-2 min-h-24 w-full resize-none rounded-2xl border border-zinc-200 bg-zinc-50 px-4 py-3 text-sm outline-none transition focus:border-orange-400 focus:bg-white focus:ring-2 focus:ring-orange-100"
          placeholder="Наприклад: клієнт передумав, товар більше не потрібен..."
          value={reason}
          onChange={(event) => onReasonChange(event.target.value)}
          disabled={isSubmitting}
        />
        <p className="mt-2 text-left text-xs text-zinc-500">Можна залишити порожнім, якщо причини немає.</p>

        <div className="mt-6 grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Button type="button" variant="outline" className="rounded-xl" onClick={onCancel} disabled={isSubmitting}>
            Не скасовувати
          </Button>
          <Button
            type="button"
            className="rounded-xl bg-red-500 text-white hover:bg-red-600"
            onClick={onConfirm}
            disabled={isSubmitting}
          >
            {isSubmitting ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
            Так, скасувати
          </Button>
        </div>
      </div>
    </div>
  );
}
