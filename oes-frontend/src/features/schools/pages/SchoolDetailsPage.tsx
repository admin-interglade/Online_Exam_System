import { useEffect, useMemo, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router';
import { Ban, CheckCircle2, Pencil, School as SchoolIcon } from 'lucide-react';

import { Button } from '@/components/buttons/Button';
import { Card } from '@/components/common/Card';
import { PageHeader } from '@/components/common/PageHeader';
import { ErrorState } from '@/components/feedback/ErrorState';
import { Skeleton } from '@/components/loaders/Skeleton';
import { useSchool, useSchoolLogo, useSchoolOptions } from '@/hooks/use-school-queries';
import { normalizeApiError } from '@/services/api/api-error';
import { type School } from '@/types/schools';

import { SchoolAdminsCard } from '../components/SchoolAdminsCard';
import { SchoolStatusBadge } from '../components/SchoolStatusBadge';
import { SchoolStatusDialog } from '../components/SchoolStatusDialog';
import { listPathFrom, SCHOOL_PATHS } from '../paths';

import styles from '../Schools.module.css';

const dash = (value: string | null | undefined) =>
  value && value.trim() !== '' ? value : 'Not set';

function SchoolLogo({ school }: { school: School }) {
  const logo = useSchoolLogo(school.id, school.logo?.id ?? null);
  const url = useMemo(() => (logo.data ? URL.createObjectURL(logo.data) : null), [logo.data]);
  useEffect(
    () => () => {
      if (url) URL.revokeObjectURL(url);
    },
    [url],
  );
  return url ? (
    <img src={url} alt={`${school.name} logo`} className={styles.logo} />
  ) : (
    <span className={styles.logoPlaceholder} aria-hidden="true">
      <SchoolIcon />
    </span>
  );
}

/** One school: details, status, actions, and its School Admins with their invitations. */
export function SchoolDetailsPage() {
  const { schoolId = '' } = useParams();
  const location = useLocation();
  const navigate = useNavigate();
  const school = useSchool(schoolId);
  const options = useSchoolOptions();
  const [statusOpen, setStatusOpen] = useState(false);
  // Carries the list's search and filters along (see paths.ts).
  const returnState: unknown = location.state;
  const backTo = listPathFrom(returnState);

  if (school.isPending) {
    return (
      <div className={styles.page} aria-busy="true">
        <Skeleton height="var(--size-control-lg)" />
        <Skeleton height="var(--size-modal-sm)" />
      </div>
    );
  }

  if (school.isError) {
    const kind = normalizeApiError(school.error).kind;
    return (
      <div className={styles.page}>
        <PageHeader title="School" />
        <ErrorState
          title={
            kind === 'notFound'
              ? 'School not found'
              : kind === 'forbidden'
                ? 'No access'
                : 'The school could not be loaded'
          }
          message={
            kind === 'notFound'
              ? 'It may have been removed, or the link is wrong.'
              : kind === 'forbidden'
                ? 'You do not have permission to view this school.'
                : 'Please try again.'
          }
          onRetry={
            kind === 'notFound' || kind === 'forbidden' ? undefined : () => void school.refetch()
          }
          retrying={school.isFetching}
        />
        <Link to={backTo}>Back to schools</Link>
      </div>
    );
  }

  const data = school.data;
  const board = data.board
    ? (options.data?.boards.find((item) => item.code === data.board)?.name ?? data.board)
    : null;

  return (
    <div className={styles.page}>
      <PageHeader
        title={
          <span className={styles.inline}>
            {data.name} <SchoolStatusBadge status={data.status} />
          </span>
        }
        description={`School code ${data.code}`}
        breadcrumbs={<Link to={backTo}>Back to schools</Link>}
        actions={
          <>
            <Button
              variant="secondary"
              leadingIcon={<Pencil aria-hidden="true" />}
              onClick={() => void navigate(SCHOOL_PATHS.edit(data.id), { state: returnState })}
            >
              Edit
            </Button>
            {data.status === 'ACTIVE' ? (
              <Button
                variant="danger"
                leadingIcon={<Ban aria-hidden="true" />}
                onClick={() => {
                  setStatusOpen(true);
                }}
              >
                Deactivate
              </Button>
            ) : (
              <Button
                leadingIcon={<CheckCircle2 aria-hidden="true" />}
                onClick={() => {
                  setStatusOpen(true);
                }}
              >
                Activate
              </Button>
            )}
          </>
        }
      />

      <Card as="section" aria-label="School details" title="Details">
        <div className={styles.form}>
          <div className={styles.logoRow}>
            <SchoolLogo school={data} />
            <span className={styles.muted}>{data.logo ? 'School logo' : 'No logo uploaded'}</span>
          </div>
          <dl className={styles.facts}>
            <div className={styles.fact}>
              <dt>Board / affiliation</dt>
              <dd>{dash(board)}</dd>
            </div>
            <div className={styles.fact}>
              <dt>Grades offered</dt>
              <dd>{data.grades.length > 0 ? data.grades.join(', ') : 'Not set'}</dd>
            </div>
            <div className={styles.fact}>
              <dt>Address</dt>
              <dd>{dash(data.address)}</dd>
            </div>
            <div className={styles.fact}>
              <dt>City and state</dt>
              <dd>
                {[data.city, data.state].filter((part) => part && part.trim() !== '').join(', ') ||
                  'Not set'}
              </dd>
            </div>
            <div className={styles.fact}>
              <dt>Contact person</dt>
              <dd>{dash(data.contactPerson)}</dd>
            </div>
            <div className={styles.fact}>
              <dt>Email</dt>
              <dd>{dash(data.email)}</dd>
            </div>
            <div className={styles.fact}>
              <dt>Phone</dt>
              <dd>{dash(data.phone)}</dd>
            </div>
            <div className={styles.fact}>
              <dt>Created</dt>
              <dd>{new Date(data.createdAt).toLocaleString('en-IN')}</dd>
            </div>
          </dl>
        </div>
      </Card>

      <SchoolAdminsCard school={data} />

      <SchoolStatusDialog
        school={statusOpen ? data : null}
        onClose={() => {
          setStatusOpen(false);
        }}
      />
    </div>
  );
}
