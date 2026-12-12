import type { ColumnType, Generated, Insertable, Selectable } from 'kysely';

/** `student_categories` table (migration 202612020002). Age and grade ranges are inclusive. */
export interface StudentCategoriesTable {
  id: Generated<string>;
  organization_id: string;
  code: string;
  name: string;
  min_age: number;
  max_age: number;
  min_grade: number;
  max_grade: number;
  is_active: Generated<boolean>;
  /** Lower wins when several categories match (migration 202612020012). */
  priority: Generated<number>;
  /** Date the ages are counted on (migration 202612070001). ISO "YYYY-MM-DD" on write. */
  age_cutoff_date: ColumnType<Date | null, string | null | undefined, string | null>;
  created_by: Generated<string | null>;
  updated_by: Generated<string | null>;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export type StudentCategoryRow = Selectable<StudentCategoriesTable>;
export type NewStudentCategoryRow = Insertable<StudentCategoriesTable>;

declare module '../../database/schema.js' {
  interface Database {
    student_categories: StudentCategoriesTable;
  }
}
