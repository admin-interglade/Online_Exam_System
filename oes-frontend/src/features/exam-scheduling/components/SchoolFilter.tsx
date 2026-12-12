import { Select } from '@/components/inputs/Select';
import { useSchools } from '@/hooks/use-school-queries';

/** Schools to filter by. Mounted only for central admins: a school admin has just one school. */
export function SchoolFilter({
  value,
  onChange,
}: {
  value: string | null;
  onChange: (value: string | null) => void;
}) {
  const schools = useSchools({
    q: '',
    status: 'ACTIVE',
    board: null,
    state: null,
    city: '',
    page: 1,
    pageSize: 100,
    sort: { field: 'name', direction: 'asc' },
  });
  return (
    <Select
      label="School"
      options={(schools.data?.items ?? []).map((school) => ({
        value: school.id,
        label: school.name,
      }))}
      value={value}
      placeholder={schools.isError ? 'Schools unavailable' : 'All schools'}
      clearable
      disabled={schools.isError}
      onChange={onChange}
    />
  );
}
