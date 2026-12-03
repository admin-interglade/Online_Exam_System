# Data model

PostgreSQL 17 schema of the Online Examination System. Conventions and their reasons:
[ADR 0005](adr/0005-data-model.md) and [database-conventions.md](database-conventions.md).
Migrations live in `src/database/migrations` and run in file-name order.

## Relationships

```mermaid
erDiagram
  organizations ||--o{ schools : has
  organizations ||--o{ users : has
  organizations ||--o{ student_categories : defines
  organizations ||--o{ exam_levels : defines
  organizations ||--o{ system_settings : configures
  schools ||--o{ users : "employs / enrols"
  users ||--o| student_profiles : "is (students)"
  users ||--o{ user_roles : holds
  roles ||--o{ user_roles : granted
  roles ||--o{ role_permissions : grants
  permissions ||--o{ role_permissions : in
  users ||--o{ auth_sessions : "signs in"
  student_categories ||--o{ student_profiles : "assigned to"
  student_categories ||--o{ exams : "exam is for"
  exam_levels ||--o{ exams : "exam is at"
  exams ||--o{ exam_questions : uses
  questions ||--o{ exam_questions : "used in"
  questions ||--o{ question_options : has
  exams ||--o{ exam_registrations : "students enrol"
  student_profiles ||--o{ exam_registrations : enrols
  exam_registrations ||--o{ exam_attempts : "sat as"
  exam_attempts ||--o{ attempt_answers : contains
  exam_attempts ||--o| results : "scored as"
  results ||--o{ result_section_scores : "broken down"
  student_profiles ||--o{ payments : pays
  exam_registrations ||--o{ payments : "exam fee"
  payments ||--o{ payment_transactions : "gateway events"
  exam_attempts ||--o{ proctoring_snapshots : captured
  exam_attempts ||--o{ proctoring_events : logged
  organizations ||--o{ study_materials : publishes
  organizations ||--o{ contact_requests : receives
```

`audit_events` deliberately has no foreign keys: audit rows outlive what they describe.

## Tables

| Area             | Table                                                    | Purpose                                                                                         | Key constraints and indexes                                                                                                                               |
| ---------------- | -------------------------------------------------------- | ----------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Hierarchy        | `organizations`                                          | Top of the hierarchy                                                                            | `code` unique                                                                                                                                             |
|                  | `schools`                                                | Schools of an organization                                                                      | (`organization_id`, lower(`name`)) unique                                                                                                                 |
| Users and access | `users`                                                  | Login identity (all roles)                                                                      | `email`, `mobile`, `username` unique; `school_id` required for School Admins (enforced at login)                                                          |
|                  | `roles`, `permissions`, `role_permissions`, `user_roles` | RBAC (see [rbac.md](rbac.md))                                                                   | composite primary keys                                                                                                                                    |
|                  | `auth_sessions`, `login_events`                          | Sessions (token hash only) and login attempts                                                   | `token_hash` unique                                                                                                                                       |
| Students         | `student_profiles`                                       | One row per student user                                                                        | FK `user_id` → `users`; `category_status` check                                                                                                           |
|                  | `student_categories`                                     | Age and grade groups; `priority` resolves overlaps                                              | (`organization_id`, `code`) unique                                                                                                                        |
|                  | `otp_verifications`, `otp_verification_attempts`         | Contact verification (OES-34)                                                                   |                                                                                                                                                           |
| Exams            | `exam_levels`                                            | Ordered levels (Level 1, 2, 3…)                                                                 | (`organization_id`, `code`) and (`organization_id`, `sequence`) unique                                                                                    |
|                  | `exams`                                                  | Exam for one category at one level: schedule, fee, marks, proctoring switches, `settings` JSONB | (`organization_id`, `code`) unique; index (`organization_id`, `status`, `starts_at`)                                                                      |
|                  | `questions`, `question_options`                          | Reusable question bank                                                                          | (`question_id`, `position`) unique                                                                                                                        |
|                  | `exam_questions`                                         | Questions of an exam, order and marks                                                           | PK (`exam_id`, `question_id`); (`exam_id`, `position`) unique                                                                                             |
| Taking exams     | `exam_registrations`                                     | Student enrolled for an exam                                                                    | (`exam_id`, `student_id`) unique                                                                                                                          |
|                  | `exam_attempts`                                          | One sitting                                                                                     | (`exam_id`, `student_id`, `attempt_number`) unique; one `IN_PROGRESS` per student and exam (partial unique index); index on open attempts by `expires_at` |
|                  | `attempt_answers`                                        | One answer per question per attempt                                                             | (`attempt_id`, `question_id`) unique                                                                                                                      |
|                  | `results`, `result_section_scores`                       | Score, rank, outcome, publication; per-section performance                                      | `attempt_id` unique; index (`exam_id`, `status`)                                                                                                          |
| Payments         | `payments`                                               | Registration or exam fee and its state                                                          | (`student_id`, `idempotency_key`) unique; one successful registration fee per student; exam fee ⇔ `exam_registration_id`                                  |
|                  | `payment_transactions`                                   | Gateway charges and refunds                                                                     | (`provider`, `provider_transaction_id`) and (`provider`, `provider_event_id`) unique                                                                      |
| Study materials  | `study_materials`                                        | Files or links, optionally narrowed by school, category, level or exam                          | storage key XOR https URL                                                                                                                                 |
| Proctoring       | `proctoring_snapshots`                                   | Webcam images (object storage key, SHA-256, analysis flags, review)                             | `retention_until`; review-queue and retention indexes                                                                                                     |
|                  | `proctoring_events`                                      | Tab switches, face checks, camera loss…                                                         | index (`attempt_id`, `occurred_at`)                                                                                                                       |
| Configuration    | `system_settings`                                        | GLOBAL / ORGANIZATION / SCHOOL settings (JSONB)                                                 | one value per key and scope target                                                                                                                        |
| Public site      | `contact_requests`                                       | Enquiries (OES-32)                                                                              | `reference_no` unique                                                                                                                                     |
|                  | `reference_counters`                                     | Daily counters for reference numbers                                                            | PK (`name`, `period`)                                                                                                                                     |
| Audit            | `audit_events`                                           | Append-only audit trail                                                                         | UPDATE / DELETE / TRUNCATE rejected by trigger                                                                                                            |

## Integrity rules worth knowing

- Deleting an organization, school, exam, question, attempt or student with history is refused
  (`restrict`). Deactivate (`is_active = false`) or change status instead.
- Students are referenced by `student_profiles.user_id` everywhere (`student_id` columns).
- Exam, attempt and result consistency checks: `ends_at > starts_at`, `pass_marks ≤ total_marks`,
  a `SUBMITTED` attempt has `submitted_at`, a `PUBLISHED` result has `published_at`.
- Which tenant a row belongs to is copied from the student when the row is created; services keep
  `exams.organization_id` and the student's `organization_id` equal (checked in the service layer).

## Kysely types

Each module declares the tables it owns with declaration merging (`<module>.tables.ts`). Tables
for features that have no module yet (questions, attempts, results, payments, study materials,
proctoring) get their types with the module's ticket.
