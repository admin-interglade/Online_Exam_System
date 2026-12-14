import {
  addDays,
  type Channel,
  channelRates,
  CHANNELS,
  daysBetween,
  rate,
} from './engagement.rules.js';

/**
 * Turns the rows of `engagement_metrics_daily` into the metrics response (pure: no I/O). Only
 * counts and rates come out: no names, contact details, payment or provider data.
 */

export interface DailyRow {
  readonly day: string;
  readonly campaign_id: string;
  readonly channel: Channel;
  readonly audience: number;
  readonly queued: number;
  readonly sent: number;
  readonly delivered: number;
  readonly opened: number;
  readonly clicked: number;
  readonly failed: number;
  readonly material_views: number;
  readonly practice_starts: number;
  readonly practice_completions: number;
  readonly reregistration_started: number;
  readonly reregistration_completed: number;
}

export type GroupBy = 'CAMPAIGN' | 'CHANNEL' | 'DAY';

interface Sums {
  audience: number;
  queued: number;
  sent: number;
  delivered: number;
  opened: number;
  clicked: number;
  failed: number;
  materialViews: number;
  practiceStarts: number;
  practiceCompletions: number;
  reRegistrationStarted: number;
  reRegistrationCompleted: number;
  /** Email only: the open rate is not defined for other channels. */
  emailDelivered: number;
  emailOpened: number;
}

function emptySums(): Sums {
  return {
    audience: 0,
    queued: 0,
    sent: 0,
    delivered: 0,
    opened: 0,
    clicked: 0,
    failed: 0,
    materialViews: 0,
    practiceStarts: 0,
    practiceCompletions: 0,
    reRegistrationStarted: 0,
    reRegistrationCompleted: 0,
    emailDelivered: 0,
    emailOpened: 0,
  };
}

function bucket<K>(map: Map<K, Sums>, key: K): Sums {
  let sums = map.get(key);
  if (!sums) {
    sums = emptySums();
    map.set(key, sums);
  }
  return sums;
}

function add(sums: Sums, row: DailyRow): void {
  sums.audience += row.audience;
  sums.queued += row.queued;
  sums.sent += row.sent;
  sums.delivered += row.delivered;
  sums.opened += row.opened;
  sums.clicked += row.clicked;
  sums.failed += row.failed;
  sums.materialViews += row.material_views;
  sums.practiceStarts += row.practice_starts;
  sums.practiceCompletions += row.practice_completions;
  sums.reRegistrationStarted += row.reregistration_started;
  sums.reRegistrationCompleted += row.reregistration_completed;
  if (row.channel === 'EMAIL') {
    sums.emailDelivered += row.delivered;
    sums.emailOpened += row.opened;
  }
}

function totalsOf(sums: Sums) {
  return {
    audience: sums.audience,
    queued: sums.queued,
    sent: sums.sent,
    delivered: sums.delivered,
    opened: sums.opened,
    clicked: sums.clicked,
    failed: sums.failed,
    materialViews: sums.materialViews,
    practiceStarts: sums.practiceStarts,
    practiceCompletions: sums.practiceCompletions,
    reRegistrationStarted: sums.reRegistrationStarted,
    reRegistrationCompleted: sums.reRegistrationCompleted,
    deliveryRate: rate(sums.delivered, sums.sent),
    openRate: rate(sums.emailOpened, sums.emailDelivered),
    clickRate: rate(sums.clicked, sums.delivered),
    reRegistrationConversionRate: rate(sums.reRegistrationCompleted, sums.audience),
  };
}

export function aggregateMetrics(
  rows: readonly DailyRow[],
  campaignNames: ReadonlyMap<string, string>,
  range: { from: string; to: string },
  groupBy?: GroupBy,
) {
  const all = emptySums();
  const channels = new Map<Channel, Sums>();
  const campaigns = new Map<string, Sums>();
  const days = new Map<string, Sums>();
  for (const row of rows) {
    add(all, row);
    add(bucket(channels, row.channel), row);
    add(bucket(campaigns, row.campaign_id), row);
    add(bucket(days, row.day), row);
  }

  const byChannel = CHANNELS.filter((channel) => channels.has(channel)).map((channel) => {
    const sums = channels.get(channel) ?? emptySums();
    const counts = {
      sent: sums.sent,
      delivered: sums.delivered,
      opened: sums.opened,
      clicked: sums.clicked,
      failed: sums.failed,
    };
    return { channel, ...counts, ...channelRates(channel, counts) };
  });

  const byCampaign = [...campaigns.entries()]
    .map(([campaignId, sums]) => ({
      campaignId,
      name: campaignNames.get(campaignId) ?? '',
      ...totalsOf(sums),
    }))
    .sort((a, b) => b.sent - a.sent || a.name.localeCompare(b.name));

  // Every day of the range, so a trend chart has no gaps.
  const byDay: {
    day: string;
    sent: number;
    delivered: number;
    opened: number;
    clicked: number;
    reRegistrationCompleted: number;
  }[] = [];
  const length = Math.max(0, daysBetween(range.from, range.to));
  for (let offset = 0; offset <= length; offset += 1) {
    const day = addDays(range.from, offset);
    const sums = days.get(day) ?? emptySums();
    byDay.push({
      day,
      sent: sums.sent,
      delivered: sums.delivered,
      opened: sums.opened,
      clicked: sums.clicked,
      reRegistrationCompleted: sums.reRegistrationCompleted,
    });
  }

  return {
    totals: totalsOf(all),
    byChannel: groupBy === undefined || groupBy === 'CHANNEL' ? byChannel : [],
    byCampaign: groupBy === undefined || groupBy === 'CAMPAIGN' ? byCampaign : [],
    byDay: groupBy === undefined || groupBy === 'DAY' ? byDay : [],
  };
}
