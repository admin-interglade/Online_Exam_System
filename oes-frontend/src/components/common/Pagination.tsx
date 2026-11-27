import { useId } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';

import { PAGE_SIZE_OPTIONS } from '@/constants/ui';
import { cn } from '@/utils/class-names';

import styles from './Pagination.module.css';

export interface PaginationProps {
  /** Current page, 1-based. */
  page: number;
  pageSize: number;
  totalItems: number;
  onPageChange: (page: number) => void;
  /** Omit to hide the page-size selector. */
  onPageSizeChange?: (pageSize: number) => void;
  pageSizeOptions?: readonly number[];
  disabled?: boolean;
  className?: string;
}

type PageToken = number | 'ellipsis-start' | 'ellipsis-end';

/** Pages always shown either side of the current page. */
const SIBLINGS = 1;
/** Below this many pages every page number is shown with no ellipsis. */
const MAX_UNCOLLAPSED = 7;

function getPageTokens(page: number, totalPages: number): PageToken[] {
  if (totalPages <= MAX_UNCOLLAPSED) {
    return Array.from({ length: totalPages }, (_, index) => index + 1);
  }
  const start = Math.max(2, page - SIBLINGS);
  const end = Math.min(totalPages - 1, page + SIBLINGS);
  const middle = Array.from({ length: end - start + 1 }, (_, index) => start + index);
  return [
    1,
    ...(start > 2 ? (['ellipsis-start'] as const) : []),
    ...middle,
    ...(end < totalPages - 1 ? (['ellipsis-end'] as const) : []),
    totalPages,
  ];
}

/** Server-side friendly pagination: the parent owns page/pageSize and fetches data. */
export function Pagination({
  page,
  pageSize,
  totalItems,
  onPageChange,
  onPageSizeChange,
  pageSizeOptions = PAGE_SIZE_OPTIONS,
  disabled = false,
  className,
}: PaginationProps) {
  const pageSizeId = useId();
  const totalPages = Math.max(1, Math.ceil(totalItems / pageSize));
  const firstItem = totalItems === 0 ? 0 : (page - 1) * pageSize + 1;
  const lastItem = Math.min(page * pageSize, totalItems);

  return (
    <div className={cn(styles.pagination, className)}>
      <p className={styles.summary} aria-live="polite">
        Showing {firstItem}–{lastItem} of {totalItems}
      </p>

      {onPageSizeChange && (
        <div className={styles.pageSize}>
          <label htmlFor={pageSizeId}>Rows per page</label>
          <select
            id={pageSizeId}
            className={styles.select}
            value={pageSize}
            disabled={disabled}
            onChange={(event) => {
              onPageSizeChange(Number(event.target.value));
            }}
          >
            {pageSizeOptions.map((option) => (
              <option key={option} value={option}>
                {option}
              </option>
            ))}
          </select>
        </div>
      )}

      <nav aria-label="Pagination">
        <ul className={styles.pages}>
          <li>
            <button
              type="button"
              className={styles.pageButton}
              aria-label="Previous page"
              disabled={disabled || page <= 1}
              onClick={() => {
                onPageChange(page - 1);
              }}
            >
              <ChevronLeft aria-hidden="true" />
            </button>
          </li>
          {getPageTokens(page, totalPages).map((token) =>
            typeof token === 'number' ? (
              <li key={token}>
                <button
                  type="button"
                  className={cn(styles.pageButton, token === page && styles.current)}
                  aria-label={`Page ${token}`}
                  aria-current={token === page ? 'page' : undefined}
                  disabled={disabled}
                  onClick={() => {
                    if (token !== page) onPageChange(token);
                  }}
                >
                  {token}
                </button>
              </li>
            ) : (
              <li key={token} className={styles.ellipsis} aria-hidden="true">
                …
              </li>
            ),
          )}
          <li>
            <button
              type="button"
              className={styles.pageButton}
              aria-label="Next page"
              disabled={disabled || page >= totalPages}
              onClick={() => {
                onPageChange(page + 1);
              }}
            >
              <ChevronRight aria-hidden="true" />
            </button>
          </li>
        </ul>
      </nav>
    </div>
  );
}
