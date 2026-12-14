import { randomUUID } from 'node:crypto';

import { type Kysely, sql } from 'kysely';

import type { Database } from '../schema.js';
import type { SeedEnvironment } from '../seed-runner.js';

import { DEMO_ORGANIZATION_ID } from './010_demo_registration_setup.js';

/**
 * SYNTHETIC demo data for the engagement campaigns: one campaign of every trigger type, all PAUSED
 * (nothing is sent until an admin activates one), for the improvement-plan demo student
 * (`improvement.demo@demo-students.example.com`, seed 050) as the only person in the demo
 * organization with a NOT_QUALIFIED result, plus a few notifications and events so that the
 * campaign list, the student's notification list and the metrics have something to show.
 *
 * - Idempotent: campaigns are found by name, the notifications by their idempotency key and the
 *   events only when the student has none from this seed. Needs seed 050.
 * - The notifications are synthetic rows only; no email or SMS is queued. Delete the campaigns by
 *   the prefix `Demo engagement:` (their notifications, runs, events and metrics go with them).
 */
export const environments: readonly SeedEnvironment[] = ['local', 'development'];

const EMAIL = 'improvement.demo@demo-students.example.com';
const PREFIX = 'Demo engagement: ';
const DAY = 86_400_000;

interface DemoCampaign {
  readonly name: string;
  readonly description: string;
  readonly triggerType:
    | 'NO_ACTIVITY'
    | 'PRACTICE_REMINDER'
    | 'UPCOMING_REATTEMPT'
    | 'NEW_MATERIAL'
    | 'REATTEMPT_REGISTRATION_OPEN';
  readonly triggerConfig: Record<string, unknown>;
  readonly channels: readonly ('EMAIL' | 'SMS' | 'IN_APP')[];
  readonly templateEvent: string;
}

const CAMPAIGNS: readonly DemoCampaign[] = [
  {
    name: `${PREFIX}Come back to your plan`,
    description: 'Reminds students who have not studied for a while.',
    triggerType: 'NO_ACTIVITY',
    triggerConfig: { inactiveDays: [3, 7, 14] },
    channels: ['EMAIL', 'IN_APP'],
    templateEvent: 'ENGAGEMENT_NO_ACTIVITY',
  },
  {
    name: `${PREFIX}Practice a little today`,
    description: 'Nudges students to take a practice test.',
    triggerType: 'PRACTICE_REMINDER',
    triggerConfig: { inactiveDays: [5, 10] },
    channels: ['EMAIL', 'IN_APP'],
    templateEvent: 'ENGAGEMENT_PRACTICE_REMINDER',
  },
  {
    name: `${PREFIX}Re-attempt countdown`,
    description: 'Counts down to the registration deadline of the next Level 1 exam.',
    triggerType: 'UPCOMING_REATTEMPT',
    triggerConfig: { daysBefore: [7, 3, 1], anchor: 'REGISTRATION_DEADLINE' },
    channels: ['EMAIL', 'SMS', 'IN_APP'],
    templateEvent: 'ENGAGEMENT_REATTEMPT_UPCOMING',
  },
  {
    name: `${PREFIX}New study material`,
    description: 'Tells students when new study material is published.',
    triggerType: 'NEW_MATERIAL',
    triggerConfig: { lookbackHours: 24 },
    channels: ['EMAIL', 'IN_APP'],
    templateEvent: 'ENGAGEMENT_NEW_MATERIAL',
  },
  {
    name: `${PREFIX}Registration is open`,
    description: 'Tells students when re-registration opens.',
    triggerType: 'REATTEMPT_REGISTRATION_OPEN',
    triggerConfig: {},
    channels: ['EMAIL', 'IN_APP'],
    templateEvent: 'ENGAGEMENT_REATTEMPT_REGISTRATION_OPEN',
  },
];

const IN_APP = {
  title: 'Your plan is waiting',
  message: 'A few minutes today keeps you on track.',
};

function day(offset: number): string {
  return new Date(Date.now() + offset * DAY).toISOString().slice(0, 10);
}

export async function run(db: Kysely<Database>): Promise<void> {
  const organizationId = DEMO_ORGANIZATION_ID;
  const student = await db
    .selectFrom('users')
    .select('id')
    .where('email', '=', EMAIL)
    .executeTakeFirst();
  if (!student) throw new Error('Run the improvement-plan demo seed (050) first.');

  const campaignIds: string[] = [];
  for (const campaign of CAMPAIGNS) {
    const existing = await sql<{ id: string }>`
      select id from engagement_campaigns
      where organization_id = ${organizationId} and lower(name) = lower(${campaign.name})
    `.execute(db);
    let id = existing.rows[0]?.id;
    if (!id) {
      id = randomUUID();
      await sql`
        insert into engagement_campaigns
          (id, organization_id, name, description, target, trigger_type, trigger_config, channels,
           template_event, in_app, start_date, end_date, status)
        values
          (${id}, ${organizationId}, ${campaign.name}, ${campaign.description},
           ${JSON.stringify({ studentStatus: 'LEVEL_1_NOT_QUALIFIED', categoryIds: [], schoolIds: [] })}::jsonb,
           ${campaign.triggerType}, ${JSON.stringify(campaign.triggerConfig)}::jsonb,
           ${sql.raw(`ARRAY[${campaign.channels.map((c) => `'${c}'`).join(',')}]::text[]`)},
           ${campaign.templateEvent},
           ${campaign.channels.includes('IN_APP') ? JSON.stringify(IN_APP) : null}::jsonb,
           ${day(-7)}::date, ${day(60)}::date, 'PAUSED')
        on conflict do nothing
      `.execute(db);
      const created = await sql<{ id: string }>`
        select id from engagement_campaigns
        where organization_id = ${organizationId} and lower(name) = lower(${campaign.name})
      `.execute(db);
      id = created.rows[0]?.id ?? id;
    }
    campaignIds.push(id);
  }

  // A few synthetic notifications (never queued anywhere) for the first campaign.
  const [firstCampaign] = campaignIds;
  if (!firstCampaign) return;
  const samples = [
    { subject: 'step:0:demo-1', status: 'OPENED', hoursAgo: 96 },
    { subject: 'step:1:demo-2', status: 'DELIVERED', hoursAgo: 48 },
    { subject: 'step:2:demo-3', status: 'FAILED', hoursAgo: 24 },
  ] as const;
  for (const sample of samples) {
    const queuedAt = new Date(Date.now() - sample.hoursAgo * 3_600_000);
    const at = (value: boolean) => (value ? queuedAt : null);
    const messageKey = `engagement:${firstCampaign}:${student.id}:${sample.subject}`;
    await sql`
      insert into engagement_notifications
        (organization_id, campaign_id, student_id, channel, template_event, status, subject_key,
         message_key, idempotency_key, provider_ref_type, queued_at, sent_at, delivered_at,
         opened_at, failure_reason)
      values
        (${organizationId}, ${firstCampaign}, ${student.id}, 'IN_APP', 'ENGAGEMENT_NO_ACTIVITY',
         ${sample.status}, ${sample.subject}, ${messageKey},
         ${`${messageKey}:IN_APP`}, 'IN_APP', ${queuedAt}, ${at(sample.status !== 'FAILED')},
         ${at(sample.status !== 'FAILED')}, ${at(sample.status === 'OPENED')},
         ${sample.status === 'FAILED' ? 'DELIVERY_FAILED' : null})
      on conflict (idempotency_key) do nothing
    `.execute(db);
  }

  const hasEvents = await sql<{ n: number }>`
    select count(*)::int as n from engagement_events
    where organization_id = ${organizationId} and student_id = ${student.id}
      and campaign_id = ${firstCampaign}
  `.execute(db);
  if ((hasEvents.rows[0]?.n ?? 0) === 0) {
    for (const [index, eventType] of ['NOTIFICATION_OPENED', 'MATERIAL_VIEWED'].entries()) {
      const at = new Date(Date.now() - (3 - index) * DAY);
      await sql`
        insert into engagement_events
          (organization_id, student_id, campaign_id, event_type, source, subject_key, minute_bucket,
           created_at)
        values
          (${organizationId}, ${student.id}, ${firstCampaign}, ${eventType}, 'CLIENT',
           ${`demo-${String(index)}`}, date_trunc('minute', ${at}::timestamptz), ${at})
      `.execute(db);
    }
  }
}
