import type { Kysely } from 'kysely';

import { AppError } from '../../common/errors/app-error.js';
import { buildPageMeta, toLimitOffset } from '../../common/http/pagination.js';
import type { Principal } from '../../common/security/principal.js';
import { requireTenant } from '../../common/security/tenant.js';
import { uniqueViolationConstraint } from '../../database/errors.js';
import type { Database } from '../../database/schema.js';
import { withTransaction } from '../../database/transaction.js';
import type { Auditor } from '../../observability/audit/audit-service.js';
import { EMAIL_EVENTS } from '../email-templates/index.js';

import {
  type CampaignListRow,
  type CampaignRow,
  EngagementRepository,
  type RunRow,
} from './engagement.repository.js';
import {
  activationIssue,
  CAMPAIGN_STATUSES,
  type CampaignInput,
  CHANNEL_LABELS,
  CHANNELS,
  dayInZone,
  DEFAULT_CADENCE,
  FREQUENCIES,
  LIMITS,
  statusChangeAllowed,
  STUDENT_STATUS_LABELS,
  STUDENT_STATUSES,
  TEMPLATE_EVENT_BY_TRIGGER,
  TRIGGER_DESCRIPTIONS,
  TRIGGER_LABELS,
  TRIGGER_TYPES,
  validateCampaign,
  withinCampaignWindow,
} from './engagement.rules.js';
import type { EngagementRunner } from './engagement.runner.js';
import type {
  CampaignBody,
  CampaignDetailDto,
  CampaignDto,
  CampaignListItemDto,
  CampaignListQuery,
  CampaignUpdateBody,
  OptionsDto,
  RunDto,
} from './engagement.schemas.js';

export interface EngagementServiceDeps {
  readonly db: Kysely<Database>;
  readonly audit: Auditor;
  readonly timeZone: string;
  readonly runner: EngagementRunner;
  readonly now?: () => Date;
}

const NAME_INDEX = 'uq_engagement_campaigns_name';

export function toCampaignDto(row: CampaignRow): CampaignDto {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    target: {
      studentStatus: row.target.studentStatus,
      categoryIds: row.target.categoryIds,
      schoolIds: row.target.schoolIds,
    },
    triggerType: row.trigger_type,
    triggerConfig: row.trigger_config,
    channels: row.channels,
    templateEvent: row.template_event,
    inApp: row.in_app,
    cadence: { frequency: row.cadence_frequency, maxMessagesPerPeriod: row.cadence_max_messages },
    cooldownHours: row.cooldown_hours,
    maxMessagesPerStudentPerPeriod: row.max_messages_per_student_per_period,
    attributionDays: row.attribution_days,
    startDate: row.start_date,
    endDate: row.end_date,
    status: row.status,
    version: row.version,
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
    createdBy: row.created_by,
    updatedBy: row.updated_by,
  };
}

function toRunDto(row: RunRow): RunDto {
  return {
    id: row.id,
    kind: row.kind,
    runAt: row.run_at.toISOString(),
    finishedAt: row.finished_at?.toISOString() ?? null,
    targetCount: row.target_count,
    queuedCount: row.queued_count,
    skippedCount: row.skipped_count,
    failedCount: row.failed_count,
    status: row.status,
    error: row.error,
  };
}

function toListItem(row: CampaignListRow): CampaignListItemDto {
  return {
    ...toCampaignDto(row),
    performance: {
      sent: row.perf_sent,
      delivered: row.perf_delivered,
      opened: row.perf_opened,
      reRegistrationCompleted: row.perf_reregistration_completed,
    },
  };
}

/** Administrators' side of the engagement campaigns. The organization comes from the session. */
export class EngagementCampaignsService {
  constructor(private readonly deps: EngagementServiceDeps) {}

  private now(): Date {
    return this.deps.now ? this.deps.now() : new Date();
  }

  private organizationOf(principal: Principal): string {
    const tenant = requireTenant(principal);
    if (tenant.schoolId) throw AppError.forbidden(undefined, 'school-scoped-session');
    return tenant.organizationId;
  }

  private validated(body: CampaignBody): CampaignInput {
    const { campaign, issues } = validateCampaign({
      name: body.name,
      description: body.description,
      target: body.target,
      triggerType: body.triggerType,
      triggerConfig: body.triggerConfig,
      channels: body.channels,
      templateEvent: body.templateEvent,
      inApp: body.inApp,
      cadence: body.cadence,
      cooldownHours: body.cooldownHours,
      maxMessagesPerStudentPerPeriod: body.maxMessagesPerStudentPerPeriod,
      attributionDays: body.attributionDays,
      startDate: body.startDate,
      endDate: body.endDate,
    });
    if (!campaign) throw AppError.validation(issues);
    return campaign;
  }

  private nameTaken(): AppError {
    return new AppError('CAMPAIGN_NAME_TAKEN', {
      details: [{ field: 'name', issue: 'A campaign with this name already exists.' }],
    });
  }

  // --- reads -----------------------------------------------------------------------------------------

  options(principal: Principal): OptionsDto {
    this.organizationOf(principal);
    return {
      triggerTypes: TRIGGER_TYPES.map((code) => ({
        code,
        label: TRIGGER_LABELS[code],
        description: TRIGGER_DESCRIPTIONS[code],
        templateEvent: TEMPLATE_EVENT_BY_TRIGGER[code],
        configShape: CONFIG_SHAPES[code],
        defaultConfig: DEFAULT_CONFIGS[code],
      })),
      channels: CHANNELS.map((code) => ({ code, label: CHANNEL_LABELS[code] })),
      studentStatuses: STUDENT_STATUSES.map((code) => ({
        code,
        label: STUDENT_STATUS_LABELS[code],
      })),
      templateEvents: TRIGGER_TYPES.map((triggerType) => {
        const code = TEMPLATE_EVENT_BY_TRIGGER[triggerType];
        const label =
          code in EMAIL_EVENTS ? EMAIL_EVENTS[code as keyof typeof EMAIL_EVENTS].label : code;
        return { code, label, triggerType };
      }),
      statuses: [...CAMPAIGN_STATUSES],
      frequencies: [...FREQUENCIES],
      limits: { ...LIMITS },
      defaults: {
        cadence: { ...DEFAULT_CADENCE },
        cooldownHours: LIMITS.cooldownHoursDefault,
        maxMessagesPerStudentPerPeriod: LIMITS.maxMessagesPerStudentPerPeriodDefault,
        attributionDays: LIMITS.attributionDays.default,
      },
    };
  }

  async list(principal: Principal, query: CampaignListQuery) {
    const organizationId = this.organizationOf(principal);
    const { limit, offset } = toLimitOffset(query);
    const { rows, total } = await new EngagementRepository(this.deps.db).listCampaigns(
      organizationId,
      { status: query.status, triggerType: query.triggerType, q: query.q },
      { limit, offset },
    );
    return { items: rows.map(toListItem), pagination: buildPageMeta(query, total) };
  }

  async get(principal: Principal, campaignId: string): Promise<CampaignDetailDto> {
    const organizationId = this.organizationOf(principal);
    const repository = new EngagementRepository(this.deps.db);
    const campaign = await repository.findCampaign(organizationId, campaignId);
    if (!campaign) throw new AppError('CAMPAIGN_NOT_FOUND');
    const [runs, performance] = await Promise.all([
      repository.recentRuns(campaign.id, 10),
      repository.performance(organizationId, campaign.id),
    ]);
    return {
      ...toCampaignDto(campaign),
      performance: {
        sent: performance.sent,
        delivered: performance.delivered,
        opened: performance.opened,
        reRegistrationCompleted: performance.completed,
      },
      runs: runs.map(toRunDto),
    };
  }

  // --- writes ----------------------------------------------------------------------------------------

  async create(principal: Principal, body: CampaignBody): Promise<CampaignDto> {
    const organizationId = this.organizationOf(principal);
    const input = this.validated(body);
    const repository = new EngagementRepository(this.deps.db);
    if (await repository.nameTaken(organizationId, input.name)) throw this.nameTaken();
    let row: CampaignRow;
    try {
      row = await repository.insertCampaign(organizationId, input, principal.userId);
    } catch (error: unknown) {
      if (uniqueViolationConstraint(error) === NAME_INDEX) throw this.nameTaken();
      throw error;
    }
    await this.deps.audit.record({
      action: 'engagement.campaign.created',
      outcome: 'success',
      resource: { type: 'engagement-campaign', id: row.id },
      tenant: { organizationId },
      metadata: {
        triggerType: row.trigger_type,
        channels: row.channels,
        studentStatus: row.target.studentStatus,
      },
    });
    return toCampaignDto(row);
  }

  async update(
    principal: Principal,
    campaignId: string,
    body: CampaignUpdateBody,
  ): Promise<CampaignDto> {
    const organizationId = this.organizationOf(principal);
    const input = this.validated(body);
    const updated = await withTransaction(this.deps.db, async (trx) => {
      const repository = new EngagementRepository(trx);
      const current = await repository.findCampaign(organizationId, campaignId, true);
      if (!current) throw new AppError('CAMPAIGN_NOT_FOUND');
      if (current.version !== body.version) throw new AppError('CAMPAIGN_VERSION_CONFLICT');
      if (await repository.nameTaken(organizationId, input.name, campaignId)) {
        throw this.nameTaken();
      }
      const row = await repository.updateCampaign(
        organizationId,
        campaignId,
        body.version,
        input,
        principal.userId,
      );
      if (!row) throw new AppError('CAMPAIGN_VERSION_CONFLICT');
      return { row, before: current };
    }).catch((error: unknown) => {
      if (uniqueViolationConstraint(error) === NAME_INDEX) throw this.nameTaken();
      throw error;
    });
    await this.deps.audit.record({
      action: 'engagement.campaign.updated',
      outcome: 'success',
      resource: { type: 'engagement-campaign', id: campaignId },
      tenant: { organizationId },
      metadata: {
        status: updated.row.status,
        fromVersion: updated.before.version,
        toVersion: updated.row.version,
        changed: changedFields(updated.before, updated.row),
      },
    });
    return toCampaignDto(updated.row);
  }

  async setStatus(
    principal: Principal,
    campaignId: string,
    status: 'ACTIVE' | 'PAUSED',
  ): Promise<CampaignDto> {
    const organizationId = this.organizationOf(principal);
    const today = dayInZone(this.now(), this.deps.timeZone);
    const result = await withTransaction(this.deps.db, async (trx) => {
      const repository = new EngagementRepository(trx);
      const current = await repository.findCampaign(organizationId, campaignId, true);
      if (!current) throw new AppError('CAMPAIGN_NOT_FOUND');
      if (!statusChangeAllowed(current.status, status)) {
        throw new AppError('CAMPAIGN_INVALID', {
          details: [{ field: 'status', issue: 'Only an active campaign can be paused.' }],
        });
      }
      if (status === 'ACTIVE') {
        const issue = activationIssue(
          {
            channels: current.channels,
            inApp: current.in_app,
            endDate: current.end_date,
            triggerType: current.trigger_type,
            triggerConfig: current.trigger_config,
          },
          today,
        );
        if (issue) {
          throw new AppError('CAMPAIGN_INVALID', { details: [{ field: 'status', issue }] });
        }
      }
      if (current.status === status) return { row: current, before: current.status };
      const row = await repository.setStatus(campaignId, status, principal.userId);
      if (!row) throw new AppError('CAMPAIGN_NOT_FOUND');
      return { row, before: current.status };
    });
    if (result.before !== result.row.status) {
      await this.deps.audit.record({
        action: 'engagement.campaign.status-changed',
        outcome: 'success',
        resource: { type: 'engagement-campaign', id: campaignId },
        tenant: { organizationId },
        metadata: { from: result.before, to: result.row.status },
      });
    }
    return toCampaignDto(result.row);
  }

  /** Announces one published material now, to the students who may see it (idempotent). */
  async triggerMaterialReminder(
    principal: Principal,
    body: { materialId: string; campaignId?: string | undefined },
  ): Promise<{ runId: string; targetCount: number; queuedCount: number }> {
    const organizationId = this.organizationOf(principal);
    const repository = new EngagementRepository(this.deps.db);
    const material = await repository.findMaterial(organizationId, body.materialId);
    if (!material) throw AppError.notFound('study material');
    if (material.status !== 'PUBLISHED') {
      throw new AppError('MATERIAL_NOT_ELIGIBLE', {
        details: [
          { field: 'materialId', issue: 'Only a published study material can be announced.' },
        ],
      });
    }

    let campaign: CampaignRow | undefined;
    if (body.campaignId) {
      campaign = await repository.findCampaign(organizationId, body.campaignId);
      if (!campaign) throw new AppError('CAMPAIGN_NOT_FOUND');
    } else {
      const { rows } = await repository.listCampaigns(
        organizationId,
        { status: 'ACTIVE', triggerType: 'NEW_MATERIAL' },
        { limit: 1, offset: 0 },
      );
      campaign = rows[0];
      if (!campaign) {
        throw new AppError('CAMPAIGN_INVALID', {
          details: [{ field: 'campaignId', issue: 'There is no active new-material campaign.' }],
        });
      }
    }
    const today = dayInZone(this.now(), this.deps.timeZone);
    if (
      campaign.trigger_type !== 'NEW_MATERIAL' ||
      campaign.status !== 'ACTIVE' ||
      !withinCampaignWindow(today, campaign.start_date, campaign.end_date)
    ) {
      throw new AppError('CAMPAIGN_INVALID', {
        details: [
          {
            field: 'campaignId',
            issue: 'Choose an active new-material campaign that is within its dates.',
          },
        ],
      });
    }

    const result = await this.deps.runner.runCampaign(campaign, 'MANUAL', {
      materialId: material.id,
    });
    if (!result) throw AppError.conflict('A run of this campaign is already in progress.');
    await this.deps.audit.record({
      action: 'engagement.material-reminder.triggered',
      outcome: result.status === 'COMPLETED' ? 'success' : 'failure',
      resource: { type: 'engagement-campaign', id: campaign.id },
      tenant: { organizationId },
      metadata: {
        materialId: material.id,
        runId: result.runId,
        targetCount: result.targetCount,
        queuedCount: result.queuedCount,
      },
    });
    return {
      runId: result.runId,
      targetCount: result.targetCount,
      queuedCount: result.queuedCount,
    };
  }
}

const CONFIG_SHAPES: Record<(typeof TRIGGER_TYPES)[number], Record<string, unknown>> = {
  NEW_MATERIAL: {
    lookbackHours: { type: 'integer', ...LIMITS.lookbackHours, required: false },
  },
  PRACTICE_REMINDER: {
    inactiveDays: {
      type: 'integer[]',
      min: LIMITS.inactiveDays.min,
      max: LIMITS.inactiveDays.max,
      maxItems: LIMITS.inactiveDays.maxItems,
      required: true,
    },
  },
  NO_ACTIVITY: {
    inactiveDays: {
      type: 'integer[]',
      min: LIMITS.inactiveDays.min,
      max: LIMITS.inactiveDays.max,
      maxItems: LIMITS.inactiveDays.maxItems,
      required: true,
    },
  },
  UPCOMING_REATTEMPT: {
    daysBefore: {
      type: 'integer[]',
      min: LIMITS.daysBefore.min,
      max: LIMITS.daysBefore.max,
      maxItems: LIMITS.daysBefore.maxItems,
      required: true,
    },
    anchor: { type: 'enum', values: ['EXAM_DATE', 'REGISTRATION_DEADLINE'], required: false },
  },
  REATTEMPT_REGISTRATION_OPEN: {},
};

const DEFAULT_CONFIGS: Record<(typeof TRIGGER_TYPES)[number], Record<string, unknown>> = {
  NEW_MATERIAL: { lookbackHours: LIMITS.lookbackHours.default },
  PRACTICE_REMINDER: { inactiveDays: [7, 14] },
  NO_ACTIVITY: { inactiveDays: [7, 14] },
  UPCOMING_REATTEMPT: { daysBefore: [30, 14, 7, 1], anchor: 'REGISTRATION_DEADLINE' },
  REATTEMPT_REGISTRATION_OPEN: {},
};

/** Which editable groups changed (names only: never the text itself). */
function changedFields(before: CampaignRow, after: CampaignRow): string[] {
  const pairs: [string, unknown, unknown][] = [
    ['name', before.name, after.name],
    ['description', before.description, after.description],
    ['target', before.target, after.target],
    ['triggerType', before.trigger_type, after.trigger_type],
    ['triggerConfig', before.trigger_config, after.trigger_config],
    ['channels', before.channels, after.channels],
    ['templateEvent', before.template_event, after.template_event],
    ['inApp', before.in_app, after.in_app],
    [
      'cadence',
      [before.cadence_frequency, before.cadence_max_messages],
      [after.cadence_frequency, after.cadence_max_messages],
    ],
    ['cooldownHours', before.cooldown_hours, after.cooldown_hours],
    [
      'maxMessagesPerStudentPerPeriod',
      before.max_messages_per_student_per_period,
      after.max_messages_per_student_per_period,
    ],
    ['attributionDays', before.attribution_days, after.attribution_days],
    ['startDate', before.start_date, after.start_date],
    ['endDate', before.end_date, after.end_date],
  ];
  return pairs.filter(([, a, b]) => JSON.stringify(a) !== JSON.stringify(b)).map(([name]) => name);
}
