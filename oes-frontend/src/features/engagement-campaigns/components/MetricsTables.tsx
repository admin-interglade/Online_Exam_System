import { Card } from '@/components/common/Card';
import { type CampaignMetrics, type ChannelMetrics } from '@/types/engagement';

import { CHANNEL_LABEL, formatCount, formatRate } from '../engagement-labels';

import styles from '../EngagementCampaigns.module.css';

/** Results per channel. Counts and rates only. */
export function ChannelTable({ rows }: { rows: readonly ChannelMetrics[] }) {
  return (
    <Card as="section" aria-label="By channel" title="By channel">
      {rows.length === 0 ? (
        <p className={styles.muted}>No messages were sent on any channel in this period.</p>
      ) : (
        <div className={styles.tableScroll}>
          <table className={styles.table}>
            <caption className="srOnly">Engagement results by channel</caption>
            <thead>
              <tr>
                <th scope="col">Channel</th>
                <th scope="col" className={styles.number}>
                  Sent
                </th>
                <th scope="col" className={styles.number}>
                  Delivered
                </th>
                <th scope="col" className={styles.number}>
                  Delivery rate
                </th>
                <th scope="col" className={styles.number}>
                  Opened
                </th>
                <th scope="col" className={styles.number}>
                  Clicked
                </th>
                <th scope="col" className={styles.number}>
                  Failed
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.channel}>
                  <th scope="row">{CHANNEL_LABEL[row.channel]}</th>
                  <td className={styles.number}>{formatCount(row.sent)}</td>
                  <td className={styles.number}>{formatCount(row.delivered)}</td>
                  <td className={styles.number}>{formatRate(row.deliveryRate)}</td>
                  <td className={styles.number}>
                    {row.channel === 'EMAIL' ? formatCount(row.opened) : '—'}
                  </td>
                  <td className={styles.number}>{formatCount(row.clicked)}</td>
                  <td className={styles.number}>{formatCount(row.failed)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}

/** Results per campaign. The names are the administrators' own campaign names. */
export function CampaignTable({ rows }: { rows: readonly CampaignMetrics[] }) {
  return (
    <Card as="section" aria-label="By campaign" title="By campaign">
      {rows.length === 0 ? (
        <p className={styles.muted}>No campaign sent messages in this period.</p>
      ) : (
        <div className={styles.tableScroll}>
          <table className={styles.table}>
            <caption className="srOnly">Engagement results by campaign</caption>
            <thead>
              <tr>
                <th scope="col">Campaign</th>
                <th scope="col" className={styles.number}>
                  Sent
                </th>
                <th scope="col" className={styles.number}>
                  Delivered
                </th>
                <th scope="col" className={styles.number}>
                  Open rate
                </th>
                <th scope="col" className={styles.number}>
                  Click rate
                </th>
                <th scope="col" className={styles.number}>
                  Re-registered
                </th>
                <th scope="col" className={styles.number}>
                  Conversion
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.campaignId}>
                  <th scope="row">{row.name}</th>
                  <td className={styles.number}>{formatCount(row.sent)}</td>
                  <td className={styles.number}>{formatCount(row.delivered)}</td>
                  <td className={styles.number}>{formatRate(row.openRate)}</td>
                  <td className={styles.number}>{formatRate(row.clickRate)}</td>
                  <td className={styles.number}>{formatCount(row.reRegistrationCompleted)}</td>
                  <td className={styles.number}>{formatRate(row.reRegistrationConversionRate)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}
