import { Search } from 'lucide-react';

import { Select } from '@/components/inputs/Select';
import { TextInput } from '@/components/inputs/TextInput';
import {
  DIFFICULTIES,
  DIFFICULTY_LABEL,
  MATERIAL_TYPES,
  STATUS_LABEL,
  STATUSES,
  TYPE_LABEL,
  VISIBILITY_LABEL,
  VISIBILITY_TYPES,
} from '@/constants/study-materials';
import {
  type MaterialDifficulty,
  type MaterialListQuery,
  type MaterialOptions,
  type MaterialStatus,
  type MaterialType,
  type VisibilityType,
} from '@/types/study-materials';

import { SEARCH_LIMIT } from '../list-model';

import styles from '../StudyMaterials.module.css';

const named = (items: readonly { id: string; name: string }[]) =>
  items.map((item) => ({ value: item.id, label: item.name }));

/** Search and the eight filters of the library; every change goes to the URL via `onChange`. */
export function MaterialFilters({
  query,
  options,
  text,
  onText,
  onChange,
}: {
  query: MaterialListQuery;
  options: MaterialOptions | undefined;
  text: string;
  onText: (value: string) => void;
  onChange: (changes: Partial<MaterialListQuery>) => void;
}) {
  const sections = options?.sections ?? [];
  const topics = sections.find((item) => item.id === query.sectionId)?.topics ?? [];
  return (
    <div className={styles.toolbar}>
      <TextInput
        label="Search"
        type="search"
        placeholder="Title or description"
        prefix={<Search aria-hidden="true" />}
        maxLength={SEARCH_LIMIT}
        value={text}
        onChange={(event) => {
          onText(event.target.value);
        }}
      />
      <Select
        label="Level"
        options={named(options?.levels ?? [])}
        value={query.levelId}
        placeholder="All levels"
        clearable
        onChange={(value) => {
          onChange({ levelId: value });
        }}
      />
      <Select
        label="Category"
        options={named(options?.categories ?? [])}
        value={query.categoryId}
        placeholder="All categories"
        clearable
        onChange={(value) => {
          onChange({ categoryId: value });
        }}
      />
      <Select
        label="Section"
        options={named(sections)}
        value={query.sectionId}
        placeholder="All sections"
        clearable
        onChange={(value) => {
          onChange({ sectionId: value, topicId: null });
        }}
      />
      <Select
        label="Topic"
        options={named(topics)}
        value={query.topicId}
        placeholder={query.sectionId ? 'All topics' : 'Choose a section first'}
        disabled={query.sectionId === null}
        clearable
        onChange={(value) => {
          onChange({ topicId: value });
        }}
      />
      <Select
        label="Difficulty"
        options={DIFFICULTIES.map((value) => ({ value, label: DIFFICULTY_LABEL[value] }))}
        value={query.difficulty}
        placeholder="Any difficulty"
        clearable
        onChange={(value) => {
          onChange({ difficulty: value as MaterialDifficulty | null });
        }}
      />
      <Select
        label="Type"
        options={MATERIAL_TYPES.map((value) => ({ value, label: TYPE_LABEL[value] }))}
        value={query.type}
        placeholder="All types"
        clearable
        onChange={(value) => {
          onChange({ type: value as MaterialType | null });
        }}
      />
      <Select
        label="Status"
        options={STATUSES.map((value) => ({ value, label: STATUS_LABEL[value] }))}
        value={query.status}
        placeholder="All statuses"
        clearable
        onChange={(value) => {
          onChange({ status: value as MaterialStatus | null });
        }}
      />
      <Select
        label="Visibility"
        options={VISIBILITY_TYPES.map((value) => ({ value, label: VISIBILITY_LABEL[value] }))}
        value={query.visibility}
        placeholder="Any visibility"
        clearable
        onChange={(value) => {
          onChange({ visibility: value as VisibilityType | null });
        }}
      />
    </div>
  );
}
