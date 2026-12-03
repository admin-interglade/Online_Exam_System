import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { ImageUp, RefreshCw, School as SchoolIcon, Trash2 } from 'lucide-react';

import { Button } from '@/components/buttons/Button';
import { Fieldset } from '@/components/forms/Fieldset';
import { useSchoolLogo, useUploadSchoolLogo } from '@/hooks/use-school-queries';
import { type SchoolOptions } from '@/types/schools';

import {
  describeLogoTypes,
  formatBytes,
  logoUploadFailure,
  validateLogo,
} from '../school-form-model';

import styles from '../Schools.module.css';

export interface LogoUploadFieldProps {
  policy: SchoolOptions['logo'];
  /** The logo reference the form will submit; `null` = no logo. */
  value: string | null;
  onChange: (logoId: string | null) => void;
  /** Reports an upload in progress, so the form can wait for it before saving. */
  onUploadingChange: (uploading: boolean) => void;
  /** Edit mode: the saved school, to show its current logo. */
  saved?: { schoolId: string; logoId: string | null };
  error?: string | undefined;
  disabled?: boolean;
}

type UploadState =
  | { kind: 'idle' }
  | { kind: 'uploading'; percent: number }
  | { kind: 'uploaded' }
  | { kind: 'failed'; message: string };

/**
 * Optional school logo. A chosen file is checked (type, size), previewed locally and uploaded at
 * once; the form then submits the reference the backend returns, never a local path. The admin
 * can replace or remove it before saving.
 */
export function LogoUploadField({
  policy,
  value,
  onChange,
  onUploadingChange,
  saved,
  error,
  disabled = false,
}: LogoUploadFieldProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const hintId = useId();
  const upload = useUploadSchoolLogo();
  const [file, setFile] = useState<File | null>(null);
  const [state, setState] = useState<UploadState>({ kind: 'idle' });
  const [localError, setLocalError] = useState<string | undefined>();

  // Preview of the chosen file, released when it changes or the form closes.
  const preview = useMemo(() => (file ? URL.createObjectURL(file) : null), [file]);
  useEffect(
    () => () => {
      if (preview) URL.revokeObjectURL(preview);
    },
    [preview],
  );

  // The saved logo, shown while the value still points at it.
  const showingSaved = saved !== undefined && saved.logoId !== null && value === saved.logoId;
  const savedLogo = useSchoolLogo(
    saved?.schoolId ?? '',
    showingSaved ? (saved.logoId ?? null) : null,
  );
  const savedUrl = useMemo(
    () => (showingSaved && savedLogo.data ? URL.createObjectURL(savedLogo.data) : null),
    [showingSaved, savedLogo.data],
  );
  useEffect(
    () => () => {
      if (savedUrl) URL.revokeObjectURL(savedUrl);
    },
    [savedUrl],
  );

  const start = async (chosen: File) => {
    setFile(chosen);
    setState({ kind: 'uploading', percent: 0 });
    onUploadingChange(true);
    try {
      const uploaded = await upload.mutateAsync({
        file: chosen,
        onProgress: (percent) => {
          setState({ kind: 'uploading', percent });
        },
      });
      onChange(uploaded.id);
      setState({ kind: 'uploaded' });
    } catch (uploadError: unknown) {
      setState({ kind: 'failed', message: logoUploadFailure(uploadError) });
    } finally {
      onUploadingChange(false);
    }
  };

  const choose = (chosen: File | undefined) => {
    if (inputRef.current) inputRef.current.value = '';
    if (!chosen) return;
    const problem = validateLogo(chosen, policy);
    setLocalError(problem);
    if (problem) return;
    void start(chosen);
  };

  const remove = () => {
    setFile(null);
    setState({ kind: 'idle' });
    setLocalError(undefined);
    onChange(null);
  };

  const uploading = state.kind === 'uploading';
  const shown = preview ?? savedUrl;
  const hasLogo = value !== null || file !== null;
  const message = localError ?? (state.kind === 'failed' ? state.message : undefined) ?? error;

  return (
    <Fieldset
      legend="School logo (optional)"
      helperText={`${describeLogoTypes(policy.contentTypes)}, up to ${formatBytes(policy.maxBytes)}.`}
      error={message}
      className={styles.full}
    >
      <div className={styles.logoRow}>
        {shown ? (
          <img src={shown} alt="Selected school logo" className={styles.logo} />
        ) : (
          <span className={styles.logoPlaceholder} aria-hidden="true">
            <SchoolIcon />
          </span>
        )}
        <div className={styles.logoControls}>
          <input
            ref={inputRef}
            id={hintId}
            type="file"
            accept={policy.contentTypes.join(',')}
            className={styles.fileInput}
            tabIndex={-1}
            aria-hidden="true"
            disabled={disabled || uploading}
            onChange={(event) => {
              choose(event.target.files?.[0]);
            }}
          />
          <div className={styles.inline}>
            <Button
              variant="secondary"
              size="sm"
              leadingIcon={<ImageUp aria-hidden="true" />}
              disabled={disabled || uploading}
              onClick={() => inputRef.current?.click()}
            >
              {hasLogo ? 'Replace logo' : 'Choose logo'}
            </Button>
            {state.kind === 'failed' && file && (
              <Button
                variant="secondary"
                size="sm"
                leadingIcon={<RefreshCw aria-hidden="true" />}
                disabled={disabled}
                onClick={() => void start(file)}
              >
                Retry upload
              </Button>
            )}
            {hasLogo && (
              <Button
                variant="tertiary"
                size="sm"
                leadingIcon={<Trash2 aria-hidden="true" />}
                disabled={disabled || uploading}
                onClick={remove}
              >
                Remove logo
              </Button>
            )}
          </div>
          {uploading && (
            <>
              <progress
                className={styles.progress}
                max={100}
                value={state.percent}
                aria-label="Logo upload progress"
              />
              <span className={styles.muted} aria-live="polite">
                Uploading… {state.percent}%
              </span>
            </>
          )}
          {state.kind === 'uploaded' && file && (
            <span className={styles.muted} aria-live="polite">
              Uploaded {file.name} ({formatBytes(file.size)}). It is saved with the school.
            </span>
          )}
          {showingSaved && savedLogo.isError && (
            <span className={styles.muted}>The current logo could not be shown.</span>
          )}
        </div>
      </div>
    </Fieldset>
  );
}
