import type { Kysely } from 'kysely';

import { AppError } from '../../common/errors/app-error.js';
import type { Principal } from '../../common/security/principal.js';
import { generateStorageKey } from '../../common/security/upload-policy.js';
import { uniqueViolationConstraint } from '../../database/errors.js';
import type { Database } from '../../database/schema.js';
import { withTransaction } from '../../database/transaction.js';
import type { ObjectStorageProvider } from '../../integrations/storage/object-storage.js';
import type { Auditor } from '../../observability/audit/audit-service.js';
import { GENDER_LABELS } from '../auth/registration.rules.js';

import { StudentProfileRepository } from './student-profile.repository.js';
import { inspectPhoto, PHOTO_MIME, PHOTO_PROBLEM_MESSAGES } from './student-profile.rules.js';
import {
  PROFILE_POLICY,
  type StudentProfileDto,
  type UpdateStudentProfileBody,
} from './student-profile.schemas.js';

export const PHOTO_PATH = '/api/v1/student/profile/photo';

export interface StudentProfileDeps {
  readonly db: Kysely<Database>;
  readonly storage: ObjectStorageProvider;
  readonly audit: Auditor;
}

/**
 * Student profile (R8, R9). The student is always the authenticated principal: no request field
 * chooses whose profile is read or changed. Locked registration fields never reach an UPDATE:
 * the body schema rejects them and this service only writes the editable columns.
 */
export class StudentProfileService {
  constructor(private readonly deps: StudentProfileDeps) {}

  getProfile(principal: Principal): Promise<StudentProfileDto> {
    return this.load(principal.userId);
  }

  async updateProfile(
    principal: Principal,
    body: UpdateStudentProfileBody,
  ): Promise<StudentProfileDto> {
    const userId = principal.userId;
    const current = await new StudentProfileRepository(this.deps.db).findProfile(userId);
    // A STUDENT-role account without a profile row is inconsistent data: show nothing.
    if (!current) throw AppError.forbidden();

    // Photo: validate, then store under a generated key BEFORE the database change, so the row
    // never points at an object that does not exist. External calls stay out of the transaction.
    let photo: { key: string; contentType: string; size: number; sha256: string } | null = null;
    if (body.photo) {
      const inspected = inspectPhoto(body.photo.data, body.photo.contentType);
      if (!inspected.ok) {
        throw AppError.validation([
          { field: 'body.photo', issue: PHOTO_PROBLEM_MESSAGES[inspected.problem] },
        ]);
      }
      const key = generateStorageKey(current.organization_id, 'student-photos', inspected.type);
      const contentType = PHOTO_MIME[inspected.type];
      await this.deps.storage.putObject({
        key,
        body: inspected.bytes,
        contentType,
        checksumSha256: inspected.sha256,
      });
      photo = { key, contentType, size: inspected.bytes.length, sha256: inspected.sha256 };
    }

    const changed: string[] = [];
    let replacedKey: string | null = null;
    try {
      replacedKey = await withTransaction(this.deps.db, async (trx) => {
        const repository = new StudentProfileRepository(trx);
        const account = await repository.lockAccount(userId);
        if (!account) throw AppError.unauthenticated();

        // A new address is unverified until the student proves they own it (OES-34 flow).
        const contacts: Parameters<StudentProfileRepository['updateContacts']>[1] = {};
        if (body.email !== undefined && body.email !== account.email) {
          Object.assign(contacts, { email: body.email, email_verified: false });
          changed.push('email');
        }
        if (body.mobile !== undefined && body.mobile !== account.mobile) {
          Object.assign(contacts, { mobile: body.mobile, mobile_verified: false });
          changed.push('mobile');
        }
        if (Object.keys(contacts).length > 0) await repository.updateContacts(userId, contacts);

        const profile: Parameters<StudentProfileRepository['updateProfile']>[1] = {};
        if (body.address !== undefined) {
          profile.address = body.address;
          changed.push('address');
        }
        if (body.parentGuardianName !== undefined) {
          profile.parent_guardian_name = body.parentGuardianName;
          changed.push('parentGuardianName');
        }
        let previous: string | null = null;
        if (photo) {
          previous = await repository.lockPhotoKey(userId);
          Object.assign(profile, {
            photo_storage_key: photo.key,
            photo_content_type: photo.contentType,
            photo_size_bytes: photo.size,
            photo_sha256: photo.sha256,
            photo_updated_at: new Date(),
          });
          changed.push('photo');
        }
        if (Object.keys(profile).length > 0) await repository.updateProfile(userId, profile);
        return previous;
      });
    } catch (error) {
      // The new object is orphaned when the change did not commit.
      if (photo) await this.deleteQuietly(photo.key);
      const constraint = uniqueViolationConstraint(error);
      if (constraint !== null) {
        const field = constraint.includes('mobile') ? 'mobile' : 'email';
        throw new AppError('CONFLICT', {
          message: `This ${field} is already used by another account.`,
          details: [{ field: `body.${field}`, issue: `This ${field} is already in use.` }],
        });
      }
      throw error;
    }

    if (replacedKey && photo && replacedKey !== photo.key) await this.deleteQuietly(replacedKey);

    // Field names only: contact values and the photo itself never enter the audit trail.
    await this.deps.audit.record({
      action: 'student-profile.updated',
      outcome: 'success',
      actor: { type: 'user', id: userId },
      resource: { type: 'student-profile', id: userId },
      metadata: { changed, ...(photo ? { photoSha256: photo.sha256 } : {}) },
    });

    return this.load(userId);
  }

  /** The student's own photo bytes for `GET /student/profile/photo`, or null when none is set. */
  async getPhoto(principal: Principal): Promise<{ body: Uint8Array; contentType: string } | null> {
    const row = await new StudentProfileRepository(this.deps.db).findPhoto(principal.userId);
    if (!row?.photo_storage_key || !row.photo_content_type) return null;
    const object = await this.deps.storage.getObject(row.photo_storage_key);
    return object ? { body: object.body, contentType: row.photo_content_type } : null;
  }

  private async deleteQuietly(key: string): Promise<void> {
    try {
      await this.deps.storage.deleteObject(key);
    } catch {
      // A leftover private object is harmless; failing the request over it would not be.
    }
  }

  private async load(userId: string): Promise<StudentProfileDto> {
    const row = await new StudentProfileRepository(this.deps.db).findProfile(userId);
    if (!row) throw AppError.forbidden();
    const listed = row.school_id !== null;
    return {
      id: row.user_id,
      photo:
        row.photo_storage_key && row.photo_updated_at
          ? {
              // The version query lets the browser refetch after a change and cache otherwise.
              url: `${PHOTO_PATH}?v=${String(row.photo_updated_at.getTime())}`,
              updatedAt: row.photo_updated_at.toISOString(),
            }
          : null,
      personal: {
        name: row.full_name,
        dateOfBirth: toIsoDate(row.date_of_birth),
        grade: { value: row.grade, label: `Grade ${String(row.grade)}` },
        gender: GENDER_LABELS[row.gender],
        school: { name: row.school_name ?? row.school_name_other ?? '', listed },
      },
      contact: {
        email: row.email,
        mobile: row.mobile,
        emailVerified: row.email_verified,
        mobileVerified: row.mobile_verified,
        parentGuardianName: row.parent_guardian_name,
      },
      address: row.address,
      policy: {
        photo: {
          maxBytes: PROFILE_POLICY.photo.maxBytes,
          allowedTypes: [...PROFILE_POLICY.photo.allowedTypes],
        },
        password: { ...PROFILE_POLICY.password },
      },
    };
  }
}

function toIsoDate(value: Date | string): string {
  if (typeof value === 'string') return value.slice(0, 10);
  // `date` columns come back as local-midnight Dates; format from local parts.
  const month = String(value.getMonth() + 1).padStart(2, '0');
  const day = String(value.getDate()).padStart(2, '0');
  return `${String(value.getFullYear())}-${month}-${day}`;
}
