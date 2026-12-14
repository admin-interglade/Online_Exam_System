import { useState } from 'react';

import { Button } from '@/components/buttons/Button';
import { TextInput } from '@/components/inputs/TextInput';
import { Modal } from '@/components/modals/Modal';
import { useCreateSection, useCreateTopic } from '@/hooks/use-study-material-queries';
import { normalizeApiError } from '@/services/api/api-error';
import { type Named } from '@/types/study-materials';

export type TaxonomyTarget =
  { kind: 'section' } | { kind: 'topic'; sectionId: string; sectionName: string };

const NAME_MAX = 100;

/** Creates a section, or a topic of the chosen section, without leaving the material form. */
export function AddTaxonomyDialog({
  target,
  onClose,
  onCreated,
}: {
  target: TaxonomyTarget | null;
  onClose: () => void;
  onCreated: (created: Named, kind: 'section' | 'topic') => void;
}) {
  const [name, setName] = useState('');
  const [error, setError] = useState<string | undefined>();
  const createSection = useCreateSection();
  const createTopic = useCreateTopic();
  const pending = createSection.isPending || createTopic.isPending;

  const close = () => {
    setName('');
    setError(undefined);
    onClose();
  };
  const submit = async () => {
    const trimmed = name.trim();
    if (trimmed === '') {
      setError('Enter a name.');
      return;
    }
    if (!target) return;
    try {
      const created =
        target.kind === 'section'
          ? await createSection.mutateAsync(trimmed)
          : await createTopic.mutateAsync({ sectionId: target.sectionId, name: trimmed });
      onCreated(created, target.kind);
      close();
    } catch (failure: unknown) {
      const apiError = normalizeApiError(failure);
      setError(
        apiError.kind === 'validation' || apiError.kind === 'conflict'
          ? (apiError.fieldErrors[0]?.issue ?? 'That name is not accepted. It may already exist.')
          : 'It could not be created. Try again.',
      );
    }
  };

  const title = target?.kind === 'topic' ? `New topic in ${target.sectionName}` : 'New section';
  return (
    <Modal
      open={target !== null}
      onClose={close}
      title={title}
      size="sm"
      preventClose={pending}
      footer={
        <>
          <Button variant="secondary" onClick={close} disabled={pending}>
            Cancel
          </Button>
          <Button loading={pending} onClick={() => void submit()}>
            {target?.kind === 'topic' ? 'Add topic' : 'Add section'}
          </Button>
        </>
      }
    >
      <TextInput
        label="Name"
        required
        maxLength={NAME_MAX}
        value={name}
        error={error}
        autoComplete="off"
        onChange={(event) => {
          setName(event.target.value);
          setError(undefined);
        }}
        onKeyDown={(event) => {
          if (event.key === 'Enter') {
            event.preventDefault();
            void submit();
          }
        }}
      />
    </Modal>
  );
}
