import { useMemo, useState } from 'react';
import { ListChecks, Megaphone, Search, Users } from 'lucide-react';

import { Alert } from '@/components/alerts/Alert';
import { Button } from '@/components/buttons/Button';
import { Badge } from '@/components/common/Badge';
import { Card } from '@/components/common/Card';
import { StatCard } from '@/components/common/StatCard';
import { EmptyState } from '@/components/feedback/EmptyState';
import { Select } from '@/components/inputs/Select';
import { TextInput } from '@/components/inputs/TextInput';
import { DataTable, type DataTableColumn } from '@/components/tables';
import { useAccess } from '@/hooks/use-access';
import { useDebouncedValue } from '@/hooks/use-debounced-value';
import { useExamEvent, useExamEvents, useSchedulingOptions } from '@/hooks/use-exam-scheduling';
import {
  useGenerateShortlist,
  usePublishShortlist,
  useSaveConfig,
  useShortlist,
  useShortlistConfig,
} from '@/hooks/use-level-3';
import {
  QUALIFICATION_STATUSES,
  type QualificationStatus,
  type ShortlistItem,
  type ShortlistQuery,
  type ShortlistStatus,
} from '@/types/level-3';

import { LEVEL_3_MANAGE } from '../access';
import {
  criteriaToValues,
  describeLevel3Failure,
  formatInstant,
  formatScore,
  isoToLocal,
  type Level3Failure,
  localToIso,
  PAGE_SIZE_OPTIONS,
  QUALIFICATION_OPTIONS,
  SHORTLIST_OPTIONS,
  SHORTLIST_TEXT,
  toCriteria,
  validateCriteria,
} from '../level-3-model';
import { Feedback } from './Feedback';

import styles from '../Level3.module.css';

/** The Level 2 exams an admin can shortlist from: events of Level 2 in the same category. */
function useLevel2Choices(examId: string) {
  const event = useExamEvent(examId);
  const options = useSchedulingOptions();
  const level2 = options.data?.levels.find((level) => level.sequence === 2) ?? null;
  const events = useExamEvents(
    {
      q: '',
      categoryId: event.data?.category.id ?? null,
      examLevelId: level2?.id ?? null,
      phase: null,
      from: null,
      to: null,
      page: 1,
      pageSize: 50,
      sort: { field: 'startsAt', direction: 'desc' },
    },
    level2 && event.data ? (options.data?.timeZone ?? null) : null,
  );
  return (events.data?.items ?? []).map((item) => ({ value: item.id, label: item.name }));
}

/**
 * The shortlist: the configured cut-off, a server-computed summary and the candidates. Whether a
 * student qualified is decided on the server from the published Level 2 results; this screen
 * only sends the cut-off and shows the outcome.
 */
export function ShortlistTab({ examId }: { examId: string }) {
  const can = useAccess();
  const manage = can(LEVEL_3_MANAGE);
  const config = useShortlistConfig(examId);
  const level2Choices = useLevel2Choices(examId);
  const save = useSaveConfig(examId);
  const generate = useGenerateShortlist(examId);
  const publish = usePublishShortlist(examId);

  const [filters, setFilters] = useState<{
    status: ShortlistStatus | null;
    qualification: QualificationStatus | null;
    page: number;
    pageSize: number;
  }>({ status: null, qualification: null, page: 1, pageSize: PAGE_SIZE_OPTIONS[0] });
  const [searchText, setSearchText] = useState('');
  const [cityText, setCityText] = useState('');
  const search = useDebouncedValue(searchText).trim();
  const city = useDebouncedValue(cityText).trim();
  const query = useMemo<ShortlistQuery>(
    () => ({ examId, search, city, ...filters }),
    [examId, search, city, filters],
  );
  const list = useShortlist(query);

  const [values, setValues] = useState({ minimumScore: '', maximumRank: '' });
  const [level2ExamId, setLevel2ExamId] = useState<string | null>(null);
  const [opensAt, setOpensAt] = useState('');
  const [closesAt, setClosesAt] = useState('');
  const [errors, setErrors] = useState<ReturnType<typeof validateCriteria>>({});
  const [failure, setFailure] = useState<Level3Failure | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const loaded = config.data;
  // Adopt the saved settings whenever the server sends a new copy (adjusting state while rendering).
  const [adopted, setAdopted] = useState<typeof loaded>(undefined);
  if (loaded && loaded !== adopted) {
    setAdopted(loaded);
    setValues(criteriaToValues(loaded.criteria));
    setLevel2ExamId(loaded.level2ExamId);
    setOpensAt(isoToLocal(loaded.attendanceOpensAt));
    setClosesAt(isoToLocal(loaded.attendanceClosesAt));
  }

  const options = useMemo(() => {
    const known = level2Choices.some((choice) => choice.value === loaded?.level2ExamId);
    return loaded?.level2ExamId && !known
      ? [
          ...level2Choices,
          { value: loaded.level2ExamId, label: loaded.level2ExamName ?? 'Level 2 exam' },
        ]
      : level2Choices;
  }, [level2Choices, loaded]);

  const begin = (): { criteria: ReturnType<typeof toCriteria>; level2: string } | null => {
    setFailure(null);
    setNotice(null);
    const found = validateCriteria(values);
    setErrors(found);
    if (Object.keys(found).length > 0) return null;
    if (!level2ExamId) {
      setFailure({
        title: 'Choose the Level 2 exam',
        message: 'Pick the Level 2 exam the shortlist is built from.',
        issues: [],
      });
      return null;
    }
    return { criteria: toCriteria(values, loaded?.criteria), level2: level2ExamId };
  };

  const runSave = () => {
    const ready = begin();
    if (!ready) return;
    save.mutate(
      {
        examId,
        level2ExamId: ready.level2,
        criteria: ready.criteria,
        attendanceOpensAt: localToIso(opensAt),
        attendanceClosesAt: localToIso(closesAt),
      },
      {
        onSuccess: () => {
          setNotice('The settings were saved.');
        },
        onError: (error) => {
          setFailure(describeLevel3Failure(error, 'save'));
        },
      },
    );
  };

  const runGenerate = () => {
    const ready = begin();
    if (!ready) return;
    generate.mutate(
      { level3ExamId: examId, level2ExamId: ready.level2, criteria: ready.criteria },
      {
        onSuccess: (result) => {
          setNotice(
            result.unchanged
              ? 'Nothing changed: the shortlist already matches these criteria.'
              : `${String(result.shortlisted)} of ${String(result.totalCandidates)} candidates were shortlisted.${
                  result.blockedByAllocation > 0
                    ? ` ${String(result.blockedByAllocation)} stay shortlisted because they already have a venue.`
                    : ''
                }`,
          );
        },
        onError: (error) => {
          setFailure(describeLevel3Failure(error, 'generate'));
        },
      },
    );
  };

  const runPublish = () => {
    setFailure(null);
    setNotice(null);
    publish.mutate(undefined, {
      onSuccess: (result) => {
        setNotice(`The shortlist is published. ${String(result.notified)} students were notified.`);
      },
      onError: (error) => {
        setFailure(describeLevel3Failure(error, 'publish'));
      },
    });
  };

  const summary = list.data?.summary;
  const change = (patch: Partial<typeof filters>) => {
    setFilters((current) => ({ ...current, page: 1, ...patch }));
  };

  const columns: DataTableColumn<ShortlistItem>[] = [
    {
      id: 'student',
      header: 'Student',
      hideable: false,
      cell: (item) => (
        <span className={styles.stack}>
          <span className={styles.name}>{item.studentName}</span>
          <span className={styles.muted}>{item.applicationNumber ?? item.studentId}</span>
        </span>
      ),
    },
    { id: 'school', header: 'School', cell: (item) => item.schoolName ?? '—' },
    { id: 'city', header: 'City', cell: (item) => item.city ?? '—' },
    { id: 'score', header: 'Level 2 score', cell: (item) => formatScore(item.level2Score) },
    { id: 'rank', header: 'Rank', cell: (item) => item.level2Rank ?? '—' },
    {
      id: 'qualification',
      header: 'Qualification',
      cell: (item) => (
        <Badge tone={item.qualificationStatus === 'QUALIFIED' ? 'success' : 'neutral'} dot>
          {item.qualificationStatus === 'QUALIFIED' ? 'Qualified' : 'Not qualified'}
        </Badge>
      ),
    },
    {
      id: 'shortlist',
      header: 'Shortlist',
      cell: (item) =>
        item.shortlistStatus ? (
          <Badge tone={SHORTLIST_TEXT[item.shortlistStatus].tone} dot>
            {SHORTLIST_TEXT[item.shortlistStatus].label}
          </Badge>
        ) : (
          '—'
        ),
    },
    { id: 'roll', header: 'Roll number', cell: (item) => item.rollNumber ?? '—' },
  ];

  return (
    <div className={styles.section}>
      <Feedback failure={failure} notice={notice} />
      {config.isError && (
        <Alert status="error" title="We couldn't load the settings">
          {describeLevel3Failure(config.error, 'load').message}
        </Alert>
      )}
      {loaded && !loaded.level2ResultsPublished && (
        <Alert status="warning" title="Level 2 results are not published">
          The shortlist can only be generated once the Level 2 results are published.
        </Alert>
      )}
      <Card title="Shortlist criteria" as="section" aria-label="Shortlist criteria">
        <div className={styles.column}>
          <Select
            label="Level 2 exam"
            options={options}
            value={level2ExamId}
            placeholder="Choose the Level 2 exam"
            disabled={!manage}
            onChange={(value) => {
              setLevel2ExamId(value);
            }}
          />
          <div className={styles.row}>
            <TextInput
              label="Minimum Level 2 score"
              type="number"
              min={0}
              value={values.minimumScore}
              error={errors.minimumScore}
              disabled={!manage}
              onChange={(event) => {
                setValues((current) => ({ ...current, minimumScore: event.target.value }));
              }}
            />
            <TextInput
              label="Maximum rank"
              type="number"
              min={1}
              value={values.maximumRank}
              error={errors.maximumRank}
              helperText="The rank comes from the published Level 2 ranking."
              disabled={!manage}
              onChange={(event) => {
                setValues((current) => ({ ...current, maximumRank: event.target.value }));
              }}
            />
          </div>
          <div className={styles.row}>
            <TextInput
              label="Attendance confirmation opens"
              type="datetime-local"
              value={opensAt}
              disabled={!manage}
              onChange={(event) => {
                setOpensAt(event.target.value);
              }}
            />
            <TextInput
              label="Attendance confirmation closes"
              type="datetime-local"
              value={closesAt}
              disabled={!manage}
              onChange={(event) => {
                setClosesAt(event.target.value);
              }}
            />
          </div>
          {loaded && (
            <p className={styles.muted}>
              Criteria version {loaded.criteriaVersion}
              {loaded.shortlistPublishedAt
                ? ` · shortlist published ${formatInstant(loaded.shortlistPublishedAt)}`
                : ' · shortlist not published yet'}
            </p>
          )}
          {manage ? (
            <div className={styles.actions}>
              <Button variant="secondary" loading={save.isPending} onClick={runSave}>
                Save settings
              </Button>
              <Button
                leadingIcon={<ListChecks aria-hidden="true" />}
                loading={generate.isPending}
                onClick={runGenerate}
              >
                Generate shortlist
              </Button>
              <Button
                variant="secondary"
                leadingIcon={<Megaphone aria-hidden="true" />}
                loading={publish.isPending}
                disabled={!summary || summary.shortlisted === 0}
                onClick={runPublish}
              >
                Publish shortlist
              </Button>
            </div>
          ) : (
            <Alert status="info" title="View only">
              Generating and publishing the shortlist needs the permission to manage exams.
            </Alert>
          )}
        </div>
      </Card>
      {summary && (
        <div className={styles.stats}>
          <StatCard label="Level 2 candidates" value={summary.level2Candidates} />
          <StatCard label="Qualified" value={summary.qualified} />
          <StatCard label="Shortlisted" value={summary.shortlisted} tone="success" />
          <StatCard label="Not shortlisted" value={summary.notShortlisted} />
          <StatCard label="Pending" value={summary.pending} />
        </div>
      )}
      <DataTable
        caption="Level 3 shortlist"
        hideCaption
        columns={columns}
        rows={[...(list.data?.items ?? [])]}
        getRowId={(item) => item.id}
        getRowLabel={(item) => item.studentName}
        loading={list.isPending || (list.isPlaceholderData && list.isFetching)}
        error={list.isError ? describeLevel3Failure(list.error, 'load').message : false}
        onRetry={() => void list.refetch()}
        showColumnToggle={false}
        toolbar={
          <div className={styles.toolbar}>
            <TextInput
              label="Search"
              type="search"
              placeholder="Name or application number"
              prefix={<Search aria-hidden="true" />}
              maxLength={100}
              value={searchText}
              onChange={(event) => {
                setSearchText(event.target.value);
                setFilters((current) => ({ ...current, page: 1 }));
              }}
            />
            <TextInput
              label="City"
              maxLength={100}
              value={cityText}
              onChange={(event) => {
                setCityText(event.target.value);
                setFilters((current) => ({ ...current, page: 1 }));
              }}
            />
            <Select
              label="Qualification"
              options={QUALIFICATION_OPTIONS}
              value={filters.qualification}
              placeholder="All"
              clearable
              onChange={(value) => {
                change({
                  qualification: QUALIFICATION_STATUSES.find((known) => known === value) ?? null,
                });
              }}
            />
            <Select
              label="Shortlist"
              options={SHORTLIST_OPTIONS}
              value={filters.status}
              placeholder="All"
              clearable
              onChange={(value) => {
                change({ status: value as ShortlistStatus | null });
              }}
            />
          </div>
        }
        pagination={
          list.data
            ? {
                page: filters.page,
                pageSize: filters.pageSize,
                totalItems: list.data.page.totalItems,
                pageSizeOptions: PAGE_SIZE_OPTIONS,
                onPageChange: (next) => {
                  setFilters((current) => ({ ...current, page: next }));
                },
                onPageSizeChange: (next) => {
                  change({ pageSize: next });
                },
              }
            : undefined
        }
        emptyState={
          <EmptyState
            icon={Users}
            title="No candidates"
            description="Candidates appear once the Level 2 results are published."
          />
        }
      />
    </div>
  );
}
