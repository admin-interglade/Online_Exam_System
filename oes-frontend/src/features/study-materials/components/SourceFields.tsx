import { useState } from 'react';

import { TextInput } from '@/components/inputs/TextInput';
import { type MaterialLimits, type StudyMaterial } from '@/types/study-materials';

import { checkFile, type MaterialForm } from '../form-model';
import { ArticleEditor } from './ArticleEditor';
import { FileField } from './FileField';

import styles from '../StudyMaterials.module.css';

/** The content of the material: an article, a video link, or a file, by type. */
export function SourceFields({
  form,
  material,
  limits,
  providers,
  canReplaceFile,
  disabled,
}: {
  form: MaterialForm;
  material: StudyMaterial | null;
  limits: MaterialLimits;
  providers: readonly string[];
  canReplaceFile: boolean;
  disabled: boolean;
}) {
  const { type } = form.values;
  const [pickError, setPickError] = useState<string | null>(null);
  if (type === null) {
    return <p className={styles.muted}>Choose the material type to add its content.</p>;
  }
  if (type === 'ARTICLE') {
    const content = form.getFieldProps('content');
    return (
      <ArticleEditor
        value={content.value}
        maxLength={limits.maxContentLength}
        error={content.error}
        disabled={disabled}
        onChange={content.onChange}
        onBlur={content.onBlur}
      />
    );
  }
  if (type === 'VIDEO_LINK') {
    return (
      <TextInput
        label="Video link"
        type="url"
        autoComplete="off"
        placeholder="https://www.youtube.com/watch?v=…"
        helperText={`Allowed providers: ${providers.join(', ')}. Only https links are accepted.`}
        disabled={disabled}
        {...form.getInputProps('videoUrl')}
      />
    );
  }
  const current =
    material?.fileName != null ? { name: material.fileName, size: material.fileSize } : null;
  return (
    <FileField
      type={type}
      file={form.values.file}
      current={current}
      error={pickError ?? form.getFieldProps('file').error}
      limits={limits}
      disabled={disabled || (current !== null && !canReplaceFile)}
      onPick={(file) => {
        // A wrong or oversized file is refused at once instead of failing the upload later.
        const problem = checkFile(file, type, limits);
        setPickError(problem);
        if (!problem) form.setFieldValue('file', file);
      }}
      onRemove={() => {
        setPickError(null);
        form.setFieldValue('file', null);
      }}
    />
  );
}
