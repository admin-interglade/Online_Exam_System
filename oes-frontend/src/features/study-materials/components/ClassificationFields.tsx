import { Plus } from 'lucide-react';

import { Button } from '@/components/buttons/Button';
import { Select } from '@/components/inputs/Select';
import { DIFFICULTIES, DIFFICULTY_LABEL } from '@/constants/study-materials';
import { type MaterialDifficulty, type MaterialOptions } from '@/types/study-materials';

import { type MaterialForm } from '../form-model';

import styles from '../StudyMaterials.module.css';

const named = (items: readonly { id: string; name: string }[]) =>
  items.map((item) => ({ value: item.id, label: item.name }));

/** Level, category, section, topic (dependent on the section) and difficulty. */
export function ClassificationFields({
  form,
  options,
  canAddTaxonomy,
  onAddSection,
  onAddTopic,
}: {
  form: MaterialForm;
  options: MaterialOptions;
  canAddTaxonomy: boolean;
  onAddSection: () => void;
  onAddTopic: (sectionId: string, sectionName: string) => void;
}) {
  const level = form.getFieldProps('levelId');
  const category = form.getFieldProps('categoryId');
  const section = form.getFieldProps('sectionId');
  const topic = form.getFieldProps('topicId');
  const difficulty = form.getFieldProps('difficulty');
  const chosen = options.sections.find((item) => item.id === section.value);

  return (
    <div className={styles.fields}>
      <Select
        label="Level"
        options={named(options.levels)}
        clearable
        placeholder="No level"
        {...level}
      />
      <Select
        label="Category"
        options={named(options.categories)}
        clearable
        placeholder="No category"
        {...category}
      />
      <div className={styles.column}>
        <Select
          label="Section"
          options={named(options.sections)}
          clearable
          placeholder="No section"
          {...section}
          onChange={(value) => {
            section.onChange(value);
            if (value !== section.value) form.setFieldValue('topicId', null);
          }}
        />
        {canAddTaxonomy && (
          <Button variant="link" leadingIcon={<Plus aria-hidden="true" />} onClick={onAddSection}>
            New section
          </Button>
        )}
      </div>
      <div className={styles.column}>
        <Select
          label="Topic"
          options={named(chosen?.topics ?? [])}
          clearable
          disabled={!chosen}
          placeholder={chosen ? 'No topic' : 'Choose a section first'}
          emptyText="This section has no topics yet"
          {...topic}
        />
        {canAddTaxonomy && chosen && (
          <Button
            variant="link"
            leadingIcon={<Plus aria-hidden="true" />}
            onClick={() => {
              onAddTopic(chosen.id, chosen.name);
            }}
          >
            New topic in {chosen.name}
          </Button>
        )}
      </div>
      <Select
        label="Difficulty"
        options={DIFFICULTIES.map((value) => ({ value, label: DIFFICULTY_LABEL[value] }))}
        clearable
        placeholder="Not set"
        {...difficulty}
        onChange={(value) => {
          difficulty.onChange(value as MaterialDifficulty | null);
        }}
      />
    </div>
  );
}
