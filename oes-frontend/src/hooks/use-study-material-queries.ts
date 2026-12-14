import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { reportEngagementEvent } from '@/services/engagement/engagement-events';
import {
  STUDENT_MATERIAL_QUERY_KEYS,
  studentStudyMaterialService,
  STUDY_MATERIAL_QUERY_KEYS,
  studyMaterialService,
} from '@/services/study-materials/study-material-service';
import {
  type LifecycleAction,
  type MaterialListQuery,
  type MaterialMetadata,
  type MaterialUpdate,
  type StudentMaterialQuery,
  type StudyMaterial,
  type VisibilityInput,
} from '@/types/study-materials';

/**
 * Study material queries (oes-backend docs/study-materials-api.md). The screens render their own
 * loading, empty and error states, so the global error toast is suppressed.
 */
const OWN_ERROR_UI = { suppressErrorNotification: true } as const;

export function useMaterialOptions() {
  return useQuery({
    queryKey: STUDY_MATERIAL_QUERY_KEYS.options(),
    queryFn: ({ signal }) => studyMaterialService.fetchOptions(signal),
    staleTime: 60_000,
    meta: OWN_ERROR_UI,
  });
}

export function useMaterials(query: MaterialListQuery) {
  return useQuery({
    queryKey: STUDY_MATERIAL_QUERY_KEYS.list(query),
    queryFn: ({ signal }) => studyMaterialService.fetchMaterials(query, signal),
    placeholderData: keepPreviousData,
    meta: OWN_ERROR_UI,
  });
}

export function useMaterial(id: string) {
  return useQuery({
    queryKey: STUDY_MATERIAL_QUERY_KEYS.detail(id),
    queryFn: ({ signal }) => studyMaterialService.fetchMaterial(id, signal),
    enabled: id !== '',
    meta: OWN_ERROR_UI,
  });
}

/** A fresh signed URL on every read, so it is only read on demand and never cached for long. */
export function useMaterialPreview(id: string, enabled: boolean) {
  return useQuery({
    queryKey: STUDY_MATERIAL_QUERY_KEYS.preview(id),
    queryFn: ({ signal }) => studyMaterialService.fetchPreview(id, signal),
    enabled: id !== '' && enabled,
    gcTime: 0,
    staleTime: 0,
    refetchOnWindowFocus: false,
    meta: OWN_ERROR_UI,
  });
}

function useStoreMaterial() {
  const queryClient = useQueryClient();
  return (material: StudyMaterial) => {
    queryClient.setQueryData(STUDY_MATERIAL_QUERY_KEYS.detail(material.id), material);
    void queryClient.invalidateQueries({ queryKey: STUDY_MATERIAL_QUERY_KEYS.lists() });
    void queryClient.invalidateQueries({
      queryKey: STUDY_MATERIAL_QUERY_KEYS.preview(material.id),
    });
    // Students see the change at once (publish, archive, visibility).
    void queryClient.invalidateQueries({ queryKey: STUDENT_MATERIAL_QUERY_KEYS.all });
  };
}

export function useCreateMaterial() {
  const store = useStoreMaterial();
  return useMutation({
    mutationFn: (input: MaterialMetadata) => studyMaterialService.createMaterial(input),
    onSuccess: store,
    meta: OWN_ERROR_UI,
  });
}

export function useUpdateMaterial() {
  const store = useStoreMaterial();
  return useMutation({
    mutationFn: ({ id, input }: { id: string; input: MaterialUpdate }) =>
      studyMaterialService.updateMaterial(id, input),
    onSuccess: store,
    meta: OWN_ERROR_UI,
  });
}

export function useUploadMaterialFile() {
  const store = useStoreMaterial();
  return useMutation({
    mutationFn: ({ id, file }: { id: string; file: File }) =>
      studyMaterialService.uploadFile(id, file),
    onSuccess: store,
    meta: OWN_ERROR_UI,
  });
}

export function useSetVideoLink() {
  const store = useStoreMaterial();
  return useMutation({
    mutationFn: ({ id, url }: { id: string; url: string }) =>
      studyMaterialService.setVideoLink(id, url),
    onSuccess: store,
    meta: OWN_ERROR_UI,
  });
}

export function useSetVisibility() {
  const store = useStoreMaterial();
  return useMutation({
    mutationFn: ({ id, input }: { id: string; input: VisibilityInput }) =>
      studyMaterialService.setVisibility(id, input),
    onSuccess: store,
    meta: OWN_ERROR_UI,
  });
}

export function useChangeMaterialStatus() {
  const store = useStoreMaterial();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, action }: { id: string; action: LifecycleAction }) =>
      studyMaterialService.changeStatus(id, action),
    onSuccess: store,
    // A refused change means the material moved on: show what it is now.
    onError: (_error, { id }) => {
      void queryClient.invalidateQueries({ queryKey: STUDY_MATERIAL_QUERY_KEYS.detail(id) });
      void queryClient.invalidateQueries({ queryKey: STUDY_MATERIAL_QUERY_KEYS.lists() });
    },
    meta: OWN_ERROR_UI,
  });
}

export function useCreateSection() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (name: string) => studyMaterialService.createSection(name),
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: STUDY_MATERIAL_QUERY_KEYS.options() }),
    meta: OWN_ERROR_UI,
  });
}

export function useCreateTopic() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ sectionId, name }: { sectionId: string; name: string }) =>
      studyMaterialService.createTopic(sectionId, name),
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: STUDY_MATERIAL_QUERY_KEYS.options() }),
    meta: OWN_ERROR_UI,
  });
}

// Student side

export function useStudentMaterials(query: StudentMaterialQuery) {
  return useQuery({
    queryKey: STUDENT_MATERIAL_QUERY_KEYS.list(query),
    queryFn: ({ signal }) => studentStudyMaterialService.fetchMaterials(query, signal),
    placeholderData: keepPreviousData,
    meta: OWN_ERROR_UI,
  });
}

/**
 * One material. Every read logs a view and signs a new URL, so it is not refetched on window
 * focus: the page reads it again when the user asks, after the signed URL has expired.
 */
export function useStudentMaterial(id: string) {
  return useQuery({
    queryKey: STUDENT_MATERIAL_QUERY_KEYS.detail(id),
    queryFn: async ({ signal }) => {
      const material = await studentStudyMaterialService.fetchMaterial(id, signal);
      // Background report for engagement campaigns; never awaited, never fails the read.
      reportEngagementEvent({ eventType: 'MATERIAL_VIEWED', materialId: id });
      return material;
    },
    enabled: id !== '',
    gcTime: 0,
    staleTime: Infinity,
    refetchOnWindowFocus: false,
    retry: false,
    meta: OWN_ERROR_UI,
  });
}

export function useDownloadStudentMaterial() {
  return useMutation({
    mutationFn: (id: string) => studentStudyMaterialService.download(id),
    onSuccess: (_download, id) => {
      reportEngagementEvent({ eventType: 'MATERIAL_DOWNLOADED', materialId: id });
    },
    meta: OWN_ERROR_UI,
  });
}
