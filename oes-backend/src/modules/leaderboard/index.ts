import type { AppModule } from '../module.types.js';

import {
  adminLeaderboardController,
  studentLeaderboardController,
} from './leaderboard.controller.js';

/**
 * Leaderboard (docs/leaderboard-api.md): versioned tie-breaking rules, immutable ranking
 * snapshots per exam cycle and level, explicit publication, and a cached, paginated student
 * read with the student's own position.
 */
export const studentLeaderboardModule: AppModule = {
  name: 'student-leaderboard',
  prefix: '/student/leaderboard',
  routes: studentLeaderboardController,
};

/** Shares `/admin/exams` with the other per-exam admin modules. */
export const adminLeaderboardModule: AppModule = {
  name: 'leaderboard',
  prefix: '/admin/exams',
  routes: adminLeaderboardController,
};

export { LeaderboardService } from './leaderboard.service.js';
