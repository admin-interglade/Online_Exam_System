import { zipSync } from 'fflate';
import { sql } from 'kysely';

import { AppError } from '../../common/errors/app-error.js';
import { buildPageMeta, toLimitOffset } from '../../common/http/pagination.js';
import type { Principal } from '../../common/security/principal.js';
import { type DbExecutor, withTransaction } from '../../database/transaction.js';

import { Level3Notifier } from './level3.notifier.js';
import { type CardDocument, Level3Repository } from './level3.repository.js';
import {
  admitCardNumber,
  signAdmitCardToken,
  type VerificationStatus,
  verificationStatus,
  verifyAdmitCardToken,
  zonedInstant,
} from './level3.rules.js';
import type { CardQuery, GenerateCardsBody } from './level3.schemas.js';
import {
  callerOf,
  centralOf,
  clock,
  iso,
  type Level3Deps,
  level3Exam,
  record,
} from './level3.shared.js';
import { renderAdmitCardPdf } from './level3-admit-card.pdf.js';

/**
 * Supersedes the current admit card of an allocation and issues the next version (published when
 * the old one was). Used when a venue or slot changes after the card was generated. Runs in the
 * caller's transaction; nothing happens when the allocation has no current card.
 */
export async function reissueAdmitCard(
  executor: DbExecutor,
  allocation: { id: string; organization_id: string; exam_id: string; roll_number: string },
  now: Date,
): Promise<{ reissued: boolean; published: boolean }> {
  const repository = new Level3Repository(executor);
  const retired = await repository.retireCards(allocation.id, 'SUPERSEDED', now);
  if (!retired.any) return { reissued: false, published: false };
  const version = (await repository.latestVersion(allocation.id)) + 1;
  await repository.insertCard({
    organizationId: allocation.organization_id,
    examId: allocation.exam_id,
    allocationId: allocation.id,
    number: admitCardNumber(allocation.exam_id, allocation.roll_number, version),
    version,
    status: retired.wasPublished ? 'PUBLISHED' : 'GENERATED',
    publishedAt: retired.wasPublished ? now : null,
    reissuedAt: now,
  });
  return { reissued: true, published: retired.wasPublished };
}

export interface PdfFile {
  readonly fileName: string;
  readonly contentType: 'application/pdf';
  readonly body: Buffer;
}

const dateLabel = (day: string, timeZone: string): string =>
  new Intl.DateTimeFormat('en-IN', {
    timeZone,
    day: '2-digit',
    month: 'long',
    year: 'numeric',
    weekday: 'long',
  }).format(zonedInstant(day, '12:00', timeZone));

/** Admit cards (docs/level3-api.md, decisions 10 and 11). */
export class Level3AdmitCardService {
  private readonly notifier: Level3Notifier;

  constructor(private readonly deps: Level3Deps) {
    this.notifier = new Level3Notifier(deps.db, deps.logger);
  }

  // ==========================================================================================
  // Admin
  // ==========================================================================================

  async generate(principal: Principal, body: GenerateCardsBody) {
    const caller = centralOf(principal);
    const exam = await level3Exam(
      new Level3Repository(this.deps.db),
      caller.organizationId,
      body.examId,
    );
    const outcome = await withTransaction(this.deps.db, async (trx) => {
      const repository = new Level3Repository(trx);
      const allocations = await repository.allocationsForExam(exam.id, body.allocationIds);
      const found = new Set(allocations.map((row) => row.id));
      const skipped = body.allocationIds
        .filter((id) => !found.has(id))
        .map((allocationId) => ({
          allocationId,
          reason: 'The allocation does not exist or is not active.',
        }));
      let generated = 0;
      let alreadyExisting = 0;
      for (const allocation of allocations) {
        if (await repository.currentCard(allocation.id)) {
          alreadyExisting += 1;
          continue;
        }
        const version = (await repository.latestVersion(allocation.id)) + 1;
        await repository.insertCard({
          organizationId: caller.organizationId,
          examId: exam.id,
          allocationId: allocation.id,
          number: admitCardNumber(allocation.exam_id, allocation.roll_number, version),
          version,
          status: 'GENERATED',
          publishedAt: null,
          reissuedAt: null,
        });
        generated += 1;
      }
      return { generated, alreadyExisting, skipped };
    });
    if (outcome.generated > 0) {
      await record(this.deps, {
        action: 'level3.admit-card.generated',
        outcome: 'success',
        resource: { type: 'exam', id: exam.id },
        metadata: { generated: outcome.generated },
      });
    }
    return outcome;
  }

  /** Publishes every generated card of the exam; students and schools are notified once. */
  async publish(principal: Principal, examId: string) {
    const caller = centralOf(principal);
    const now = clock(this.deps);
    const exam = await level3Exam(
      new Level3Repository(this.deps.db),
      caller.organizationId,
      examId,
    );
    const published = await withTransaction(this.deps.db, async (trx) => {
      const repository = new Level3Repository(trx);
      await repository.lockConfig(caller.organizationId, examId);
      const rows = await repository.publishCards(examId, now);
      await repository.stampCardsPublished(examId, now);
      return rows;
    });

    const repository = new Level3Repository(this.deps.db);
    const bySchool = new Map<string, number>();
    for (const row of published) {
      const allocation = await repository.allocation(row.allocation_id);
      if (!allocation) continue;
      await this.notifier.student(allocation.student_id, {
        type: 'LEVEL_3_ADMIT_CARD_AVAILABLE',
        title: 'Level 3 admit card available',
        message: `Your Level 3 exam admit card is now available for download. Confirm your attendance first. Roll number: ${allocation.roll_number}.`,
        examName: exam.title,
        key: row.id,
      });
      if (allocation.school_id) {
        bySchool.set(allocation.school_id, (bySchool.get(allocation.school_id) ?? 0) + 1);
      }
    }
    for (const [schoolId, count] of bySchool) {
      await this.notifier.school(schoolId, {
        type: 'LEVEL_3_ADMIT_CARD_AVAILABLE',
        title: `Level 3 admit cards published for ${String(count)} students`,
        message: `The Level 3 admit cards of ${String(count)} students of your school are now available.`,
        examName: exam.title,
        key: `${examId}:${now.toISOString()}`,
      });
    }
    if (published.length > 0) {
      await record(this.deps, {
        action: 'level3.admit-card.published',
        outcome: 'success',
        resource: { type: 'exam', id: examId },
        metadata: { published: published.length },
      });
    }
    return {
      published: published.length,
      notified: published.length,
      publishedAt: now.toISOString(),
    };
  }

  async list(principal: Principal, query: CardQuery) {
    const caller = callerOf(principal);
    const repository = new Level3Repository(this.deps.db);
    await level3Exam(repository, caller.organizationId, query.examId);
    const { limit, offset } = toLimitOffset(query);
    const page = await repository.listCards(query.examId, {
      schoolId: caller.schoolId,
      status: query.status,
      search: query.search,
      limit,
      offset,
    });
    return {
      items: page.rows.map((row) => ({
        id: row.id,
        allocationId: row.allocation_id,
        admitCardNumber: row.admit_card_number,
        studentName: row.student_name,
        rollNumber: row.roll_number,
        status: row.status,
        documentVersion: row.document_version,
        generatedAt: row.generated_at.toISOString(),
        publishedAt: iso(row.published_at),
      })),
      pagination: buildPageMeta(query, page.total),
    };
  }

  /** One card as a PDF for an administrator (a school administrator: own school only). */
  async adminDownload(principal: Principal, admitCardId: string): Promise<PdfFile> {
    const caller = callerOf(principal);
    const repository = new Level3Repository(this.deps.db);
    const card = await repository.cardDocument(
      sql`c.id = ${admitCardId} and c.organization_id = ${caller.organizationId}`,
    );
    if (!card) throw AppError.notFound('admit card');
    if (caller.schoolId) {
      const allocation = await repository.allocation(card.allocation_id);
      if (allocation?.school_id !== caller.schoolId) throw AppError.notFound('admit card');
    }
    const file = await this.render(card);
    await record(this.deps, {
      action: 'level3.admit-card.downloaded',
      outcome: 'success',
      resource: { type: 'level3-admit-card', id: card.id },
      metadata: { by: 'admin' },
    });
    return file;
  }

  /** A ZIP of the current cards of the given allocations. */
  async bulkDownload(
    principal: Principal,
    body: { examId: string; allocationIds: string[] },
  ): Promise<{ fileName: string; contentType: 'application/zip'; body: Buffer }> {
    const caller = centralOf(principal);
    const repository = new Level3Repository(this.deps.db);
    await level3Exam(repository, caller.organizationId, body.examId);
    const files: Record<string, Uint8Array> = {};
    for (const allocationId of body.allocationIds) {
      const current = await repository.currentCard(allocationId);
      if (!current || current.exam_id !== body.examId) continue;
      const card = await repository.cardDocument(sql`c.id = ${current.id}`);
      if (!card) continue;
      const file = await this.render(card);
      files[file.fileName] = new Uint8Array(file.body);
    }
    if (Object.keys(files).length === 0) throw AppError.notFound('admit card');
    await record(this.deps, {
      action: 'level3.admit-card.bulk-downloaded',
      outcome: 'success',
      resource: { type: 'exam', id: body.examId },
      metadata: { count: Object.keys(files).length },
    });
    return {
      fileName: 'level3-admit-cards.zip',
      contentType: 'application/zip',
      body: Buffer.from(zipSync(files, { level: 0 })),
    };
  }

  // ==========================================================================================
  // Student
  // ==========================================================================================

  /** The signed-in student's own published card, once they confirmed their attendance. */
  async studentDownload(principal: Principal): Promise<PdfFile> {
    const repository = new Level3Repository(this.deps.db);
    const allocation = await repository.activeAllocationForStudent(principal.userId);
    if (!allocation) throw AppError.notFound('admit card');
    const current = await repository.currentCard(allocation.id);
    if (current?.status !== 'PUBLISHED') throw AppError.notFound('admit card');
    if (allocation.attendance_status !== 'CONFIRMED') {
      throw new AppError('ATTENDANCE_NOT_CONFIRMED');
    }
    const card = await repository.cardDocument(sql`c.id = ${current.id}`);
    if (!card) throw AppError.notFound('admit card');
    const file = await this.render(card);
    await record(this.deps, {
      action: 'level3.admit-card.downloaded',
      outcome: 'success',
      resource: { type: 'level3-admit-card', id: card.id },
      metadata: { by: 'student' },
    });
    return file;
  }

  // ==========================================================================================
  // Public verification
  // ==========================================================================================

  async verify(token: string, ip: string | null) {
    const repository = new Level3Repository(this.deps.db);
    const payload = verifyAdmitCardToken(this.deps.signingSecret, token);
    const card = payload
      ? await repository.cardDocument(sql`c.id = ${payload.admitCardId}`)
      : undefined;
    if (!payload || !card || card.document_version !== payload.version) {
      await repository.logVerification(null, 'INVALID', ip);
      return { valid: false, status: 'INVALID' as const };
    }
    const status: VerificationStatus = verificationStatus({
      cardStatus: card.status,
      allocationActive: card.allocation_status === 'ACTIVE',
      slotEnd: zonedInstant(card.exam_date, card.end_time, this.deps.timeZone),
      now: clock(this.deps),
    });
    await repository.logVerification(card.id, status, ip);
    return {
      valid: status === 'VALID',
      status,
      studentName: card.student_name,
      rollNumber: card.roll_number,
      examDate: card.exam_date,
      venue: card.venue_name,
      slot: `${card.start_time} - ${card.end_time}`,
    };
  }

  // ==========================================================================================
  // Rendering
  // ==========================================================================================

  private async render(card: CardDocument): Promise<PdfFile> {
    let photo: { body: Uint8Array; contentType: string } | null = null;
    if (card.photo_storage_key && card.photo_content_type) {
      try {
        const object = await this.deps.storage.getObject(card.photo_storage_key);
        if (object) photo = { body: object.body, contentType: card.photo_content_type };
      } catch (error) {
        this.deps.logger?.error({ err: error }, 'admit card photo could not be read');
      }
    }
    const token = signAdmitCardToken(this.deps.signingSecret, {
      admitCardId: card.id,
      version: card.document_version,
    });
    const body = await renderAdmitCardPdf({
      card,
      verifyUrl: `${this.deps.publicBaseUrl}/admit-card/verify/${token}`,
      photo,
      dateLabel: dateLabel(card.exam_date, this.deps.timeZone),
    });
    return {
      fileName: `admit-card-${card.roll_number}.pdf`,
      contentType: 'application/pdf',
      body,
    };
  }
}
