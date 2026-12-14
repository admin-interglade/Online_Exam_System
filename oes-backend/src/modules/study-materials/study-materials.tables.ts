import type { ColumnType, Generated, Selectable } from 'kysely';

import type {
  Difficulty,
  MaterialStatus,
  MaterialType,
  UsageAction,
  VisibilityType,
} from './study-materials.rules.js';

/**
 * `study_materials` (migrations 202612020011 and 202612170001). The student dashboard and the
 * practice tests read it too, which is why the legacy types (`DOCUMENT`, `IMAGE`, `LINK`) stay.
 */
export interface StudyMaterialsTable {
  id: Generated<string>;
  organization_id: string;
  school_id: string | null;
  category_id: string | null;
  exam_level_id: string | null;
  exam_id: string | null;
  title: string;
  description: string | null;
  material_type: MaterialType | 'DOCUMENT' | 'IMAGE' | 'LINK';
  storage_key: string | null;
  external_url: string | null;
  content_type: string | null;
  /** bigint: the driver returns a string. */
  size_bytes: ColumnType<string | null, number | string | null | undefined, number | string | null>;
  is_published: Generated<boolean>;
  published_at: Date | null;
  status: Generated<MaterialStatus>;
  difficulty: Difficulty | null;
  section_id: string | null;
  topic_id: string | null;
  content: string | null;
  file_name: string | null;
  checksum_sha256: string | null;
  download_allowed: Generated<boolean>;
  video_provider: string | null;
  video_reference: string | null;
  published_by: string | null;
  archived_at: Date | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
  created_by: string | null;
  updated_by: string | null;
}

export interface StudyMaterialSectionsTable {
  id: Generated<string>;
  organization_id: string;
  name: string;
  sort_order: Generated<number>;
  is_active: Generated<boolean>;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
  created_by: string | null;
  updated_by: string | null;
}

export interface StudyMaterialTopicsTable {
  id: Generated<string>;
  organization_id: string;
  section_id: string;
  name: string;
  sort_order: Generated<number>;
  is_active: Generated<boolean>;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
  created_by: string | null;
  updated_by: string | null;
}

export interface StudyMaterialVisibilityTable {
  material_id: string;
  visibility_type: Generated<VisibilityType>;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface StudyMaterialVisibilityCategoriesTable {
  material_id: string;
  category_id: string;
}

export interface StudyMaterialAccessLogsTable {
  id: Generated<string>;
  organization_id: string;
  material_id: string;
  student_id: string;
  action: UsageAction;
  created_at: Generated<Date>;
}

export interface StudyMaterialDownloadsTable {
  id: Generated<string>;
  organization_id: string;
  material_id: string;
  student_id: string;
  downloaded_at: Generated<Date>;
  status: 'ISSUED' | 'DENIED';
  ip_hash: string | null;
  user_agent: string | null;
}

export type StudyMaterialRow = Selectable<StudyMaterialsTable>;

declare module '../../database/schema.js' {
  interface Database {
    study_materials: StudyMaterialsTable;
    study_material_sections: StudyMaterialSectionsTable;
    study_material_topics: StudyMaterialTopicsTable;
    study_material_visibility: StudyMaterialVisibilityTable;
    study_material_visibility_categories: StudyMaterialVisibilityCategoriesTable;
    study_material_access_logs: StudyMaterialAccessLogsTable;
    study_material_downloads: StudyMaterialDownloadsTable;
  }
}
