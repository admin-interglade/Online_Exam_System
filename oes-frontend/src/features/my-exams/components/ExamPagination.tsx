import { Pagination } from '@/components/common/Pagination';
import { type MyExamsPagination } from '@/types/my-exams';

/** Server-side pages of one tab. Hidden when everything fits on one page. */
export function ExamPagination({
  pagination,
  onPageChange,
  disabled,
}: {
  pagination: MyExamsPagination;
  onPageChange: (page: number) => void;
  disabled?: boolean;
}) {
  if (pagination.totalPages <= 1) return null;
  return (
    <Pagination
      page={pagination.page}
      pageSize={pagination.limit}
      totalItems={pagination.total}
      onPageChange={onPageChange}
      disabled={disabled}
    />
  );
}
