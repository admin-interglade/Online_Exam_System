import { Link } from 'react-router';

import { type DataTableColumn } from '@/components/tables';
import { DIFFICULTY_LABEL, TYPE_LABEL, VISIBILITY_LABEL } from '@/constants/study-materials';
import { type StudyMaterialSummary } from '@/types/study-materials';

import { formatDate, formatDateTime } from '../material-labels';
import { type ListReturnState, STUDY_MATERIAL_PATHS } from '../paths';
import { MaterialStatusBadge } from './MaterialStatusBadge';

import styles from '../StudyMaterials.module.css';

const dash = (value: string | null | undefined) => value ?? '—';

/** Columns of the library table. */
export function materialColumns(
  returnState: ListReturnState,
): DataTableColumn<StudyMaterialSummary>[] {
  return [
    {
      id: 'title',
      header: 'Title',
      sortable: true,
      hideable: false,
      cell: (item) => (
        <Link to={STUDY_MATERIAL_PATHS.detail(item.id)} state={returnState} className={styles.name}>
          {item.title}
        </Link>
      ),
    },
    { id: 'type', header: 'Type', cell: (item) => TYPE_LABEL[item.type] },
    { id: 'level', header: 'Level', cell: (item) => dash(item.level?.name) },
    { id: 'category', header: 'Category', cell: (item) => dash(item.category?.name) },
    {
      id: 'section',
      header: 'Section / topic',
      cell: (item) =>
        item.section ? `${item.section.name}${item.topic ? ` / ${item.topic.name}` : ''}` : '—',
    },
    {
      id: 'difficulty',
      header: 'Difficulty',
      cell: (item) => (item.difficulty ? DIFFICULTY_LABEL[item.difficulty] : '—'),
    },
    {
      id: 'visibility',
      header: 'Visibility',
      cell: (item) => VISIBILITY_LABEL[item.visibility.type],
    },
    {
      id: 'status',
      header: 'Status',
      cell: (item) => <MaterialStatusBadge status={item.status} />,
    },
    {
      id: 'publishedAt',
      header: 'Published',
      sortable: true,
      cell: (item) => formatDate(item.publishedAt),
    },
    {
      id: 'updatedAt',
      header: 'Updated',
      sortable: true,
      cell: (item) => formatDateTime(item.updatedAt),
    },
    {
      id: 'download',
      header: 'Download',
      cell: (item) =>
        item.type === 'ARTICLE' || item.type === 'VIDEO_LINK' || item.type === 'LINK'
          ? 'Not applicable'
          : item.downloadAllowed
            ? 'Allowed'
            : 'View only',
    },
  ];
}
