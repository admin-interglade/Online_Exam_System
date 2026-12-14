# Study material library — frontend contract

**Source:** ticket "Study material library (Portal Admin) and student access". Pages: admin
`/app/study-materials` (sidebar "Study materials"; `/new`, `/:materialId`, `/:materialId/edit`),
student `/app/student/study-materials` (`/:materialId`; sidebar and dashboard link "Study materials").
Admin routes need `study-materials:read`, changes need `study-materials:manage`; students need
`study-materials:view`. The guards are for usability only, the backend authorizes every call.

**Backend contract:** `oes-backend/docs/study-materials-api.md`. That document is the source of
truth for paths, fields, rules and error codes. This file records what the frontend uses and the
few things it assumed where the document is silent. Every path in
`services/endpoints/study-material-endpoints.ts` is set.

## What is wired

| Screen action                                 | Request                                                                   |
| --------------------------------------------- | ------------------------------------------------------------------------- |
| Form data (levels, categories, sections, ...) | `GET /admin/study-materials/options`                                      |
| Library list, search, filters, sort, page     | `GET /admin/study-materials` (`search`, filters, `sort`, `page&pageSize`) |
| Open one material                             | `GET /admin/study-materials/:id`                                          |
| Create (always a draft)                       | `POST /admin/study-materials`                                             |
| Save changes                                  | `PUT /admin/study-materials/:id` (+ `expectedUpdatedAt`)                  |
| Upload or replace the file                    | `POST /admin/study-materials/:id/file` (multipart `file`)                 |
| Set the video link                            | `POST /admin/study-materials/:id/video` (`videoType`, `videoUrl`)         |
| Visibility rule                               | `PATCH /admin/study-materials/:id/visibility`                             |
| Publish, unpublish, archive, restore          | `POST /admin/study-materials/:id/{publish,unpublish,archive,restore}`     |
| Preview what a student would get              | `GET /admin/study-materials/:id/preview`                                  |
| Add a section or topic from the form          | `POST /admin/study-materials/sections`, `/topics`                         |
| Student library and filter options            | `GET /student/study-materials` (`meta.filters`)                           |
| Student material page                         | `GET /student/study-materials/:id`                                        |
| Student download (fresh URL, logged)          | `POST /student/study-materials/:id/download`                              |

## Behaviour the screens rely on

- **Actions.** The list and detail offer Edit, Publish, Unpublish, Archive and Restore only when
  the material's `allowedActions` lists them (and the user has `study-materials:manage`).
  Publish, unpublish, archive and restore always ask for confirmation. A refusal stays in the
  dialog: 422 `STUDY_MATERIAL_NOT_PUBLISHABLE` lists every `details[]` entry by field name.
- **Saving.** `POST` or `PUT` (metadata), then `PATCH /visibility` when the rule changed, then
  the file upload or the video link, each only when it changed. If a later step is refused after
  a create, the draft exists and the page continues on its edit page. 422 `details[]` are shown
  against the form fields. A 409 `STUDY_MATERIAL_CONFLICT` offers "Reload the latest version";
  `STUDY_MATERIAL_TYPE_LOCKED` is avoided by disabling the type once `hasSource` is true.
- **Articles.** The editor is a textarea with insert buttons and a preview. The preview and every
  article page run the HTML through DOMPurify with the backend's allowlist (see "Decisions").
- **Files and links.** The form checks the extension and size before uploading (PDF: `.pdf .docx
.xlsx .pptx`; worksheet adds `.png .jpg .jpeg`; video `.mp4 .webm`; 25 MB documents, 100 MB
  video unless `/options` says otherwise). Video links must be `https` from a provider listed by
  `/options` (default `youtube.com, youtu.be, vimeo.com`).
- **Students.** Filters (`levelId, categoryId, sectionId, topicId, difficulty, type, search`) live
  in the URL; their options come from `meta.filters` only. The page shows an article, an inline
  viewer for PDF and worksheets, a hosted video player, or an embedded provider player plus an
  "open in a new tab" link. "Download" appears only when `downloadAllowed` is true and calls the
  download endpoint on each click (never a stored URL). A 404 shows "This material is not
  available". 403 `STUDY_MATERIAL_DOWNLOAD_NOT_ALLOWED` shows a message and reads the page again.
- **Expired links.** `accessUrl` is short-lived (`expiresAt`). When it passes, the viewer is
  replaced by "This view has expired" with a button that reads the material again (a new signed
  URL, and one more `VIEW` log row). The page is not refetched on window focus.

## Decisions beyond the backend document

- `POST /` and `PUT /:id` bodies use the filter names: `title, description, type, levelId,
categoryId, sectionId, topicId, difficulty, downloadAllowed, content` (ARTICLE only). The
  visibility rule is sent with `PATCH /visibility` after a create, never inside `POST /`.
- Coded lists in `/options` and `meta.filters` (types, difficulties, statuses, visibility types,
  video providers) may be plain strings or `{ code | value, label? }`; the parser accepts both.
  Limits are read from `limits.maxFileBytes / maxVideoBytes / maxContentLength` when present.
  Please confirm the exact shape.
- `createdBy` may be a name or `{ name }`. Student detail may also carry `fileName` and
  `contentType` (optional).
- The detail page and the list sort allow `title, updatedAt, publishedAt, createdAt`; the search
  parameter is `search`.
- A PDF material accepts `.docx .xlsx .pptx` as well as `.pdf` in the client precheck (the
  document lists them for "PDF and WORKSHEET"); the server decides.
- Articles, video links and legacy `LINK` materials show "Not applicable" for downloads.
- `dompurify` was added as a dependency: nothing in the repo rendered HTML, and a faulty or
  bypassed server rule must never become script in the browser. It is used only through
  `components/media/SanitizedHtml.tsx`.
- Not built: personalised recommendations, re-attempt registration and reminder campaigns (the
  document lists them as separate stories).
