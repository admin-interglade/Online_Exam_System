# R8 / R9 — Student profile, and R5 — change password

**Status:** R8 and R9 are **proposed by the frontend, pending backend confirmation**. R5 is
**implemented** by the backend (OES-36) and the frontend follows it as built. If R8/R9 end up
different, update `src/services/student-profile/student-profile-parser.ts` and
`src/types/student-profile.ts` and keep this document in sync.

All three identify the student from the HttpOnly session cookie only. No student id is ever sent.

## R8 — `GET /api/v1/student/profile`

Guard: authenticated Student (`students:read`, scope self).

```jsonc
{
  "data": {
    "id": "uuid",
    "photo": { "url": "https://…/photo.jpg", "updatedAt": "2026-12-03T10:00:00Z" }, // or null
    "personal": {
      // LOCKED: read-only for the student
      "name": "Kavya Rao",
      "dateOfBirth": "2014-03-10",
      "grade": { "value": 6, "label": "Grade 6" }, // or null
      "gender": "Female", // display label; or null
      "school": { "name": "Demo Public School", "listed": true }, // listed=false for "not listed"; or null
    },
    "contact": {
      // EDITABLE
      "email": "kavya@example.com",
      "mobile": "9111122222",
      "emailVerified": true, // or null
      "mobileVerified": true, // or null
      "parentGuardianName": "Ravi Rao", // or null
    },
    "address": "3 Park Lane, Pune", // EDITABLE; or null
    "policy": {
      // optional; frontend defaults shown
      "photo": { "maxBytes": 512000, "allowedTypes": ["image/jpeg", "image/png", "image/webp"] },
      "password": { "minLength": 12, "maxLength": 128 },
    },
  },
}
```

Never include the password hash, tokens, session data or internal ids beyond `id`.

**`photo.url`:** the page displays it only when it is an `https:` URL or an in-app path
(`/api/v1/...`). Serve it so only the student (and authorized staff) can fetch it. This is the
photo future proctoring identity checks compare against.

## R9 — `PUT /api/v1/student/profile`

Guard: authenticated Student. **Partial update:** only the fields present are changed. The page
sends only the fields that actually changed.

```jsonc
{
  "email": "new@example.com", // optional
  "mobile": "+919111122222", // optional; separators already removed
  "parentGuardianName": "Ravi Rao", // optional
  "address": "9 Lake Road, Pune", // optional
  "photo": {
    // optional; sent on its own from the photo section
    "contentType": "image/png", // image/jpeg | image/png | image/webp
    "data": "<base64 of the file bytes>",
  },
}
```

- The photo is part of R9's JSON body because the approved API has no separate upload endpoint.
  With the default `BODY_LIMIT_BYTES=1048576`, base64 limits a photo to about 700 KB, so the
  default `maxBytes` is 512000. If larger photos are needed, raise both together.
- **Reject** `name`, `dateOfBirth`, `grade`, `school` (and any unknown field). A strict body
  schema does this; the page never sends them.
- Validate the image on the server (real image content, allowed type, size) before storing it.
- **Response:** the full updated profile, same shape as R8. The page shows it as returned.
- **Errors:** `VALIDATION_FAILED` with `details[].field` = `body.email`, `body.mobile`,
  `body.parentGuardianName`, `body.address` or `body.photo`. `CONFLICT` (409) with
  `details[].field` = `body.email` / `body.mobile` when another account uses them.
  `PAYLOAD_TOO_LARGE` (413) for an oversized body.
- **Open question:** whether changing email or mobile resets `emailVerified` / `mobileVerified`
  and requires OTP verification again (OES-34). The page shows the verified state from the
  response and tells the student they may need to verify again.
- **Open question:** whether the parent/guardian name is an editable contact detail. The ticket
  lists only name, DOB, grade and school as locked, so the page treats it as editable.

## R5 — `PUT /api/v1/auth/change-password` (implemented)

Body `{ currentPassword, newPassword, confirmPassword }` → `{ data: { status: "PASSWORD_CHANGED",
otherSessionsRevoked } }`. `CURRENT_PASSWORD_INCORRECT` (400) for a wrong current password;
`VALIDATION_FAILED` for policy failures. This session stays signed in; other sessions are ended.

## Locked-field corrections

No change-request API exists (and none is added). The page explains that only an administrator can
correct name, date of birth, grade and school, and points students to their School Admin or the
Portal Admin through the existing contact page.
