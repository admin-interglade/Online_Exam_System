import {
  useCreateMaterial,
  useSetVideoLink,
  useSetVisibility,
  useUpdateMaterial,
  useUploadMaterialFile,
} from '@/hooks/use-study-material-queries';
import { type StudyMaterial } from '@/types/study-materials';

import {
  type MaterialFormValues,
  toMetadata,
  toUpdate,
  toVisibility,
  videoChanged,
  visibilityChanged,
} from './form-model';

export type FollowUpStep = 'visibility' | 'file' | 'video';

/** The material itself was saved, but a later step (visibility, file or link) was refused. */
export class FollowUpError extends Error {
  constructor(
    readonly material: StudyMaterial,
    readonly step: FollowUpStep,
    readonly reason: unknown,
  ) {
    super(`Study material ${step} step failed`);
  }
}

/**
 * Saves a material in the order the API needs: metadata (`POST` or `PUT` with
 * `expectedUpdatedAt`), then the visibility rule, then the file or video link. Only the steps
 * that changed are sent. A refused later step throws FollowUpError carrying the saved material.
 */
export function useSaveMaterial() {
  const create = useCreateMaterial();
  const update = useUpdateMaterial();
  const setVisibility = useSetVisibility();
  const upload = useUploadMaterialFile();
  const setVideo = useSetVideoLink();

  return async (
    values: MaterialFormValues,
    material: StudyMaterial | null,
  ): Promise<StudyMaterial> => {
    let saved = material
      ? await update.mutateAsync({
          id: material.id,
          input: toUpdate(values, material.updatedAt),
        })
      : await create.mutateAsync(toMetadata(values));
    let step: FollowUpStep = 'visibility';
    try {
      if (visibilityChanged(values, material)) {
        saved = await setVisibility.mutateAsync({ id: saved.id, input: toVisibility(values) });
      }
      step = 'file';
      if (values.file) saved = await upload.mutateAsync({ id: saved.id, file: values.file });
      step = 'video';
      if (videoChanged(values, material)) {
        saved = await setVideo.mutateAsync({ id: saved.id, url: values.videoUrl.trim() });
      }
    } catch (error: unknown) {
      throw new FollowUpError(saved, step, error);
    }
    return saved;
  };
}
