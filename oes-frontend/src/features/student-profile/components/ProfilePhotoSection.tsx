import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { ImageUp, Save, UserRound, X } from 'lucide-react';

import { Alert } from '@/components/alerts/Alert';
import { Button } from '@/components/buttons/Button';
import { Card } from '@/components/common/Card';
import {
  type PhotoContentType,
  type StudentProfile,
  type UpdateStudentProfileRequest,
} from '@/types/student-profile';

import {
  describePhotoTypes,
  formatBytes,
  readFileAsBase64,
  safePhotoSrc,
  saveErrorMessage,
  validatePhoto,
} from '../profile-model';

import styles from '../StudentProfile.module.css';

export interface ProfilePhotoSectionProps {
  profile: StudentProfile;
  /** Null without `student-profile:update`: the photo is shown but cannot be changed. */
  onSave: ((request: UpdateStudentProfileRequest) => Promise<StudentProfile>) | null;
}

type Status = { kind: 'idle' } | { kind: 'saved' } | { kind: 'error'; message: string };

/**
 * Current photo, a preview of a newly chosen one, and saving it through R9 (no separate upload
 * API). The shown photo changes only after the backend confirms; it is also the photo used for
 * proctoring identity checks.
 */
export function ProfilePhotoSection({ profile, onSave }: ProfilePhotoSectionProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const hintId = useId();
  const [file, setFile] = useState<File | null>(null);
  const [saving, setSaving] = useState(false);
  const [status, setStatus] = useState<Status>({ kind: 'idle' });
  const policy = profile.policy.photo;
  const current = safePhotoSrc(profile.photo?.url);

  // A local object URL for the chosen file, released when it changes or the page closes.
  const preview = useMemo(() => (file ? URL.createObjectURL(file) : null), [file]);
  useEffect(
    () => () => {
      if (preview) URL.revokeObjectURL(preview);
    },
    [preview],
  );

  const clearSelection = () => {
    setFile(null);
    if (inputRef.current) inputRef.current.value = '';
  };

  const save = async () => {
    if (!file || saving || !onSave) return;
    setSaving(true);
    setStatus({ kind: 'idle' });
    try {
      const data = await readFileAsBase64(file);
      await onSave({ photo: { contentType: file.type as PhotoContentType, data } });
      clearSelection();
      setStatus({ kind: 'saved' });
    } catch (error: unknown) {
      setStatus({ kind: 'error', message: saveErrorMessage(error, 'photo') });
    } finally {
      setSaving(false);
    }
  };

  const shown = preview ?? current;
  return (
    <Card as="section" aria-label="Profile photo" title="Profile photo">
      <div className={styles.photoRow}>
        {shown ? (
          <img
            src={shown}
            alt={preview ? 'Preview of your new profile photo' : 'Your profile photo'}
            className={styles.photo}
          />
        ) : (
          <div className={styles.photoPlaceholder} role="img" aria-label="No profile photo yet">
            <UserRound aria-hidden="true" />
          </div>
        )}
        <div className={styles.photoControls}>
          <p id={hintId} className={styles.note}>
            Use a clear, recent photo of your face. It is used to confirm your identity during
            exams. {describePhotoTypes(policy.allowedTypes)}, up to {formatBytes(policy.maxBytes)}.
          </p>
          {onSave ? (
            <>
              <input
                ref={inputRef}
                type="file"
                accept={policy.allowedTypes.join(',')}
                className="srOnly"
                tabIndex={-1}
                aria-hidden="true"
                onChange={(event) => {
                  const chosen = event.target.files?.[0] ?? null;
                  setStatus({ kind: 'idle' });
                  if (!chosen) return;
                  const problem = validatePhoto(chosen, policy);
                  if (problem) {
                    clearSelection();
                    setStatus({ kind: 'error', message: problem });
                    return;
                  }
                  setFile(chosen);
                }}
              />
              <div className={styles.actions}>
                <Button
                  variant="secondary"
                  leadingIcon={<ImageUp aria-hidden="true" />}
                  aria-describedby={hintId}
                  disabled={saving}
                  onClick={() => inputRef.current?.click()}
                >
                  {current || file ? 'Choose a different photo' : 'Choose a photo'}
                </Button>
                {file && (
                  <>
                    <Button
                      loading={saving}
                      leadingIcon={<Save aria-hidden="true" />}
                      onClick={() => void save()}
                    >
                      {saving ? 'Saving…' : 'Save photo'}
                    </Button>
                    <Button
                      variant="tertiary"
                      leadingIcon={<X aria-hidden="true" />}
                      disabled={saving}
                      onClick={clearSelection}
                    >
                      Cancel
                    </Button>
                  </>
                )}
              </div>
            </>
          ) : (
            <p className={styles.note}>You can't change your photo here. Ask your School Admin.</p>
          )}
        </div>
      </div>
      {status.kind === 'error' && (
        <Alert status="error" title="Photo not saved">
          {status.message}
        </Alert>
      )}
      {status.kind === 'saved' && <Alert status="success">Your profile photo was updated.</Alert>}
    </Card>
  );
}
