import { Badge } from '@/components/common/Badge';
import { type LeaderboardRow } from '@/types/leaderboard';
import { cn } from '@/utils/class-names';

import { formatPercentage, formatScore } from '../leaderboard-model';

import styles from '../Leaderboard.module.css';

export const MY_ROW_ID = 'leaderboard-my-row';

export interface RankingTableProps {
  caption: string;
  rows: readonly LeaderboardRow[];
  showSchool: boolean;
  /** A new page is loading: the current rows stay, dimmed. */
  busy: boolean;
}

/**
 * The ranking rows of one page, exactly as served (names masked by the server when the
 * organization says so). The current student's row is highlighted and marked for assistive
 * technology. On narrow screens each row becomes a card.
 */
export function RankingTable({ caption, rows, showSchool, busy }: RankingTableProps) {
  return (
    <div className={cn(styles.tableWrap, busy && styles.busy)} aria-busy={busy}>
      <table className={styles.table}>
        <caption className={styles.visuallyHidden}>{caption}</caption>
        <thead>
          <tr>
            <th scope="col">Rank</th>
            <th scope="col">Student</th>
            {showSchool && <th scope="col">School</th>}
            <th scope="col" className={styles.numeric}>
              Score
            </th>
            <th scope="col" className={styles.numeric}>
              Percentage
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr
              key={row.rank}
              id={row.isCurrentStudent ? MY_ROW_ID : undefined}
              className={cn(row.isCurrentStudent && styles.myRow)}
              aria-current={row.isCurrentStudent ? 'true' : undefined}
              tabIndex={row.isCurrentStudent ? -1 : undefined}
            >
              <td data-label="Rank" className={styles.rank}>
                #{row.rank}
              </td>
              <td data-label="Student">
                <span className={styles.student}>
                  {row.studentName}
                  {row.isCurrentStudent && (
                    <Badge tone="primary" size="sm">
                      You
                    </Badge>
                  )}
                </span>
              </td>
              {showSchool && <td data-label="School">{row.schoolName ?? '—'}</td>}
              <td data-label="Score" className={styles.numeric}>
                {formatScore(row.score)}
              </td>
              <td data-label="Percentage" className={styles.numeric}>
                {formatPercentage(row.percentage)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
