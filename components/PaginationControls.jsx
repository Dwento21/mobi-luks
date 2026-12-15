import { Button } from '@/components/ui/button';

function buildVisiblePages(currentPage, totalPages) {
  const pages = new Set([1, totalPages, currentPage - 1, currentPage, currentPage + 1]);

  return Array.from(pages)
    .filter((page) => page >= 1 && page <= totalPages)
    .sort((a, b) => a - b);
}

export default function PaginationControls({
  page,
  totalPages,
  onPageChange,
  className = '',
  isDisabled = false,
}) {
  if (!Number.isFinite(totalPages) || totalPages <= 1) return null;

  const pages = buildVisiblePages(page, totalPages);

  return (
    <div className={`flex flex-wrap items-center justify-center gap-2 ${className}`.trim()}>
      <Button variant="outline" disabled={isDisabled || page <= 1} onClick={() => onPageChange(page - 1)}>
        Назад
      </Button>

      {pages.map((visiblePage, index) => {
        const previousPage = pages[index - 1];
        const showGap = index > 0 && visiblePage - previousPage > 1;

        return (
          <div key={visiblePage} className="flex items-center gap-2">
            {showGap ? <span className="px-1 text-zinc-400">…</span> : null}
            <Button
              variant={visiblePage === page ? 'default' : 'outline'}
              className={visiblePage === page ? 'bg-orange-500 hover:bg-orange-600 text-white' : ''}
              disabled={isDisabled}
              onClick={() => onPageChange(visiblePage)}
            >
              {visiblePage}
            </Button>
          </div>
        );
      })}

      <Button variant="outline" disabled={isDisabled || page >= totalPages} onClick={() => onPageChange(page + 1)}>
        Далі
      </Button>
    </div>
  );
}
