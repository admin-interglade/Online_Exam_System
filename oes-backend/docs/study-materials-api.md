# Study material library (Portal Admin) and student access

Shared contract for backend AND frontend. Repo conventions apply (not the ticket's `success` wrapper):
envelopes `{ data, meta? }` / `{ error }`, camelCase, UUID ids, UTC `Z` instants, session cookie, pagination
`?page&pageSize` (max 100, response `meta.pagination`). The ticket's `limit` is accepted as an alias of `pageSize`.
Admin routes: `/api/v1/admin/study-materials` (role PORTAL_ADMIN; `study-materials:read` to look,
`study-materials:manage` to change). Student routes: `/api/v1/student/study-materials` (role STUDENT,
permission `study-materials:view`). Always the caller's own organization; another organization's material = 404.

## Decisions (confirm with the business)

1. **Extend the existing `study_materials` table** (migration `202612170001_study_materials_library`), do not
   create a second one. The student dashboard and practice tests already read it (`is_published`, `category_id`,
   `exam_level_id`, `school_id`, `external_url`, `material_type`); they must keep working. New columns: `status`
   (`DRAFT|PUBLISHED|ARCHIVED`, default `DRAFT`), `difficulty` (`EASY|MEDIUM|HARD`, null), `section_id`,
   `topic_id`, `content` (sanitized HTML, ARTICLE), `file_name`, `checksum_sha256`, `download_allowed`
   (default true), `video_provider`, `video_reference`, `published_by`, `archived_at`. `is_published` is kept in
   step with `status` (`true` only when PUBLISHED), by the service in the same statement. `material_type`
   check becomes `PDF|VIDEO|VIDEO_LINK|ARTICLE|WORKSHEET` plus the legacy `DOCUMENT|IMAGE|LINK` (old rows stay
   valid; the admin API never creates the legacy ones). The source check is relaxed: a DRAFT may have no
   source; a PUBLISHED row must have exactly the source its type needs (PDF/WORKSHEET/VIDEO: `storage_key`;
   VIDEO_LINK: `external_url`; ARTICLE: `content`). Existing `external_url ~ '^https://'` check stays.
2. **Classification.** `exam_level_id` = Level, `category_id` = Category (both existing FKs). New taxonomy
   tables `study_material_sections` (id, organization_id, name, sort_order, is_active, unique
   (organization_id, lower(name))) and `study_material_topics` (id, organization_id, section_id FK, name,
   sort_order, is_active, unique (section_id, lower(name))). A topic must belong to the chosen section; a
   section or topic without the parent is rejected (422 `STUDY_MATERIAL_CLASSIFICATION_INVALID`, details per
   field). Level and category must exist in the organization and be active. `GET /options` returns levels,
   categories, sections with topics, types, difficulties, visibility types, statuses, video providers and
   limits. Sections/topics are created through `POST /sections` and `POST /topics` (manage permission); seed
   a few (Numbers, Logic, Mathematical Puzzles; Addition, Subtraction, Patterns) in `db:seed` for local use.
3. **Visibility** (`study_material_visibility`: material_id PK/FK, visibility_type, timestamps;
   `study_material_visibility_categories`: material_id, category_id, PK both). Types `ALL_STUDENTS` (default),
   `NON_QUALIFIED_STUDENTS`, `SPECIFIC_CATEGORIES` (1..20 active categories of the organization, else 422).
   `NON_QUALIFIED_STUDENTS` requires the material's `exam_level_id` (the target level) to be set; a student is
   *qualified* for a level when they have a PUBLISHED result with `qualification_status = 'QUALIFIED'` for an
   exam of that level (reuse the rule `level-eligibility` uses; import only what its `index.ts` exports, or
   add a small exported read function there). Not qualified (including never attempted) = visible. In
   addition to the visibility type, the existing narrowing columns still apply: `school_id` (null = all),
   `category_id`/`exam_level_id` do NOT hide a material by themselves for `ALL_STUDENTS` (they are
   classification filters), only `school_id` restricts. Evaluated server-side on every list/open/download.
4. **Files.** Private object storage via `deps.integrations.storage`; key from `generateStorageKey(org,
   'study-materials', type)`; never a client path; display name through `sanitizeDisplayFileName`. Allowed:
   PDF and WORKSHEET: `pdf`, `docx`, `xlsx`/`zip`-based Office files by magic bytes AND extension AND MIME
   all agreeing (`.pdf`, `.docx`, `.xlsx`, `.pptx`); images `png/jpeg` for WORKSHEET; VIDEO: `mp4`/`webm`
   (magic bytes `ftyp` at 4 / EBML `1A45DFA3`). Extend `upload-policy.ts` only additively. Limits: documents
   25 MB, video 500 MB is too large for the in-memory raw body: set `STUDY_MATERIALS_MAX_FILE_BYTES`
   (default 25 MB, documents) and `STUDY_MATERIALS_MAX_VIDEO_BYTES` (default 100 MB); larger = 413. SHA-256
   stored. A virus-scan hook `scanUpload(bytes)` returns clean in the mock adapter (port point only, no new
   provider); infected/failed = 422 `STUDY_MATERIAL_FILE_REJECTED`. Replacing a file stores the new object,
   updates the row in one statement, then deletes the old object (best effort, logged). A file whose
   type does not fit the material type (e.g. a .mp4 on a PDF material) = 422.
5. **Video links.** `POST /:id/video` `{ videoType: 'VIDEO_LINK', videoUrl }` only allows `https:` URLs whose
   host is in `STUDY_MATERIALS_VIDEO_PROVIDERS` (comma list of host suffixes, default
   `youtube.com,youtu.be,vimeo.com`; no credentials in the URL, no `javascript:`/`data:`/`http:`). The row keeps
   `external_url` plus `video_provider` (e.g. `youtube`) and `video_reference` (the video id when parseable).
   An uploaded video uses the file endpoint with `type = VIDEO`; students get a short-lived signed URL
   (playback token) the same way as files. A VIDEO_LINK returns the embed-safe `https` URL (no signing).
6. **Articles.** `content` is sanitized on every write with an allowlist HTML sanitizer (headings, paragraphs,
   lists, emphasis, links `http(s)/mailto` with `rel="noopener noreferrer"`, tables, images only from `https`;
   no script, style, event handlers, iframes). Add `sanitize-html` (or equivalent) if not present. Max 100 000
   characters. Students receive only the sanitized content.
7. **Signed URLs.** `STUDY_MATERIALS_SIGNED_URL_TTL_SECONDS` (default 600, allowed 60 to 900). The student
   never receives a storage key, bucket URL or credentials. `expiresAt` = now + ttl. `view` URLs and
   `download` URLs are separate: the download URL is generated only when `downloadAllowed` and carries
   `Content-Disposition: attachment` when the provider supports it (extend `createSignedDownloadUrl` with an
   optional `{ disposition: 'inline' | 'attachment', fileName }` third parameter, additive).
8. **Download restriction.** `downloadAllowed = false`: the student can open (view/stream) but `GET`/`POST
   .../download` = 403 `STUDY_MATERIAL_DOWNLOAD_NOT_ALLOWED`. Authorization and visibility are re-checked on
   every call. Articles and video links have no download (always 403 there, `downloadAllowed` shown `false`
   to students for them).
9. **Publish rules** (`POST /:id/publish`, 422 `STUDY_MATERIAL_NOT_PUBLISHABLE` with `details[]`): title;
   valid type; the source for the type exists (file uploaded / link / content); level and category exist;
   section/topic consistent; visibility valid (and level set for NON_QUALIFIED_STUDENTS). Idempotent: an already
   PUBLISHED material returns itself. ARCHIVED cannot be published (409 `STUDY_MATERIAL_ARCHIVED`); an admin restores it
   with `POST /:id/restore`, which returns it to DRAFT. `POST /:id/unpublish` returns PUBLISHED to DRAFT. A student
   can no longer open it at once.
10. **Archive** is a soft delete (`status = ARCHIVED`, `archived_at`); rows are never physically deleted
    (downloads and access logs reference them). Archived materials disappear from the student library and
    reject open/download with 404.
11. **Concurrency.** `PUT` carries `expectedUpdatedAt`; a stale value = 409 `STUDY_MATERIAL_CONFLICT`.
    A PUBLISHED material may be edited; the changes apply at once (re-validated as for publish).
12. **Audit** (`audit.record`): `study-materials.material.created|updated|published|unpublished|archived|restored|file-replaced|video-set|visibility-changed`
    (visibility audit metadata: previous and new type and category ids), `study-materials.section.created`,
    `.topic.created`. Student actions are not audited; they go to the tables in 13.
13. **Usage tables.** `study_material_access_logs` (id, organization_id, material_id, student_id, action
    `VIEW|DOWNLOAD|DOWNLOAD_DENIED`, created_at) written on each open and download attempt (index
    (material_id, created_at)); `study_material_downloads` (id, organization_id, material_id, student_id,
    downloaded_at, status `ISSUED|DENIED`, ip_hash, user_agent varchar(200) truncated). IP is stored only as a
    SHA-256 hash with the cookie secret as pepper, never raw. Logging failures never fail the request.
14. **Student scope.** Student principal -> `student_profiles` (organization, school, category). A student
    sees materials of their organization where `status = PUBLISHED`, (`school_id` null or theirs), and the
    visibility rule passes. Student filters (`levelId, categoryId, sectionId, topicId, difficulty, type,
    search`) only narrow that set. Unknown or not-visible id = 404 `STUDY_MATERIAL_NOT_FOUND` (never 403, so
    ids cannot be probed). `search` is a case-insensitive match on title and description (escape `%`/`_`).
    Indexes: (organization_id, status, exam_level_id, category_id), (section_id, topic_id), (type), trigram
    or lower(title) as practical.
15. **Not in this ticket** (separate stories under the same epic): personalised recommendations from weak
    sections, re-attempt registration and reminder campaigns. Do not build them; keep `section_id` so
    they can use it later.

## Admin endpoints

| Method | Path | Notes |
| --- | --- | --- |
| GET | `/options` | form data (see 2) |
| GET | `/` | `?page&pageSize|limit&levelId&categoryId&sectionId&topicId&difficulty&type&status&visibility&search&sort`; default hides nothing (all statuses); sort default `-updatedAt` |
| POST | `/` | create (metadata, `status` must be `DRAFT` or omitted; a `PUBLISHED` request is 422, use publish). Returns 201 `MaterialDto` |
| GET | `/:id` | full detail (`MaterialDto`) |
| PUT | `/:id` | update fields (not `type` once a source exists: 409 `STUDY_MATERIAL_TYPE_LOCKED`) |
| POST | `/:id/file` | multipart `file`; replace allowed |
| POST | `/:id/video` | `{ videoType: 'VIDEO_LINK', videoUrl }` |
| PATCH | `/:id/visibility` | `{ type, categoryIds? }`, atomic |
| POST | `/:id/publish` `/unpublish` `/archive` `/restore` | empty body |
| GET | `/:id/preview` | `{ accessUrl|null, content|null, externalUrl|null, expiresAt|null }` admin view of what a student would get (no visibility check, no logs) |
| POST | `/sections` | `{ name }` -> section; `POST /topics` `{ sectionId, name }` -> topic |

`MaterialDto`: `id, title, description, type, level {id,name}|null, category {id,name}|null, section
{id,name}|null, topic {id,name}|null, difficulty, visibility { type, categoryIds[] , categories[{id,name}] },
downloadAllowed, status, hasSource (bool), fileName, fileSize, contentType, externalUrl, videoProvider,
content (ARTICLE only, detail only), publishedAt, updatedAt, createdAt, createdBy, allowedActions
[`EDIT|PUBLISH|UNPUBLISH|ARCHIVE|RESTORE|REPLACE_FILE|SET_VISIBILITY|PREVIEW`]`. The list rows omit `content`.
Never return `storage_key`.

## Student endpoints

| Method | Path | Notes |
| --- | --- | --- |
| GET | `/` | paged `StudentMaterialSummary`: `id, title, description, type, level, category, section, topic, difficulty, downloadAllowed, publishedAt` + `meta.filters` options (levels, categories, sections/topics, types, difficulties actually available) |
| GET | `/:id` | summary + `content` (ARTICLE) or `accessUrl` + `expiresAt` (PDF/WORKSHEET/VIDEO signed) or `externalUrl` (VIDEO_LINK); logs `VIEW` |
| GET | `/:id/download` and POST same path | `{ downloadUrl, fileName, expiresAt }`; logs a download row; 403 when not allowed |

## Errors

401/403 standard; 404 `STUDY_MATERIAL_NOT_FOUND`; 409 `STUDY_MATERIAL_CONFLICT | STUDY_MATERIAL_ARCHIVED |
STUDY_MATERIAL_TYPE_LOCKED`; 413 file too large; 415 unsupported type; 422 `VALIDATION_FAILED |
STUDY_MATERIAL_CLASSIFICATION_INVALID | STUDY_MATERIAL_NOT_PUBLISHABLE | STUDY_MATERIAL_FILE_REJECTED |
STUDY_MATERIAL_VIDEO_URL_INVALID`; student 403 `STUDY_MATERIAL_DOWNLOAD_NOT_ALLOWED`.
