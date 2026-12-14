# Engagement campaigns and reminders (frontend contract note)

Authoritative contract: `oes-backend/docs/engagement-campaigns-api.md`. This note only lists what the frontend assumes beyond it.

## Where things live
- Endpoints: `src/services/endpoints/engagement-endpoints.ts`
- Types: `src/types/engagement.ts`; parsers, service, events: `src/services/engagement/`
- Hooks: `src/hooks/use-engagement.ts`
- Admin UI: `src/features/engagement-campaigns/` (permissions `engagement-campaigns:read|manage`, `engagement-metrics:read`)
- Student UI: `src/features/student-engagement/` (permission `engagement:use`); reminders panel in `src/features/reattempt/components/UpcomingReminders.tsx`

## Assumptions
- The server is the authority. Client validation only mirrors `options.limits`; `details[]` are shown per field.
- `endDate` is required on create/update. A missing end date in a response is read as null.
- The metrics range is omitted (`from`/`to`) when the user picks none, so the server default period applies.
- No time zone is exposed by the engagement API. Parsers read `timeZone` from options or metrics meta if added; otherwise the browser zone is the fallback.
- Client events (MATERIAL_VIEWED, MATERIAL_DOWNLOADED, PRACTICE_STARTED) are sent only when the student arrived through an opened engagement message (in-memory context, 2 h TTL, 60 s dedupe). NOTIFICATION_DISPLAYED is sent once per notification per session. NOTIFICATION_OPENED is not auto-sent because `/open` records it server-side.
- Links returned by `/open` are followed only if they are in-app paths (`safeInAppLink`).
- Category and school pickers appear only if options supply them.
- Parsers accept both the documented shape and the shape of the backend code (flat or `{campaign, runs}` detail, nested `limits`).
