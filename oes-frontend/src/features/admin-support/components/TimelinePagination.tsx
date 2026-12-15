import { ChevronLeft, ChevronRight } from 'lucide-react';

import { Button } from '@/components/buttons/Button';
import { Select } from '@/components/inputs/Select';
import { type TimelinePagination as PaginationData } from '@/types/admin-support';

import { PAGE_SIZE_OPTIONS } from '../support-model';

import styles from '../AdminSupport.module.css';

/** Previous/Next over the server's pages. Buttons are disabled while a page is loading. */
export function TimelinePagination({
  pagination,
  loading,
  onPage,
  onLimit,
}: {
  pagination: PaginationData;
  loading: boolean;
  onPage: (page: number) => void;
  onLimit: (limit: number) => void;
}) {
  const totalPages = Math.max(pagination.totalPages, 1);
  return (
    <nav className={styles.pagination} aria-label="Timeline pages">
      <span aria-live="polite">
        Page {pagination.page} of {totalPages} · {pagination.totalItems.toLocaleString()} events
      </span>
      <span className={styles.toolbar}>
        <Select
          label="Events per page"
          hideLabel
          options={PAGE_SIZE_OPTIONS.map((size) => ({
            value: String(size),
            label: `${size} per page`,
          }))}
          value={String(pagination.limit)}
          onChange={(value) => {
            if (value) onLimit(Number(value));
          }}
        />
        <Button
          variant="secondary"
          disabled={loading || pagination.page <= 1}
          leadingIcon={<ChevronLeft aria-hidden="true" />}
          onClick={() => {
            onPage(pagination.page - 1);
          }}
        >
          Previous
        </Button>
        <Button
          variant="secondary"
          disabled={loading || pagination.page >= totalPages}
          trailingIcon={<ChevronRight aria-hidden="true" />}
          onClick={() => {
            onPage(pagination.page + 1);
          }}
        >
          Next
        </Button>
      </span>
    </nav>
  );
}
