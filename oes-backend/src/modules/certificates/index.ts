import type { AppModule } from '../module.types.js';

import {
  adminCertificatesController,
  certificatesService,
  certificateTemplatesController,
  publicCertificatesController,
  studentCertificatesController,
  studentScorecardController,
} from './certificates.controller.js';

/** How often the eligibility sweep looks for newly published results. */
const SWEEP_INTERVAL_MS = 60_000;
const SWEEP_BATCH = 100;

/**
 * Scorecards and certificates (docs/certificates-api.md). A background sweep turns published
 * results into certificates (idempotently) and a worker renders them; students download through
 * short-lived signed links, anyone can verify a certificate number.
 */
export const certificatesAdminModule: AppModule = {
  name: 'certificates',
  prefix: '/admin/certificates',
  routes: adminCertificatesController,
  jobs: (deps) => {
    if (!deps.config.certificates.workerEnabled) return [];
    const service = certificatesService(deps);
    let nextSweepAt = 0;
    return [
      {
        name: 'certificate-eligibility-sweep',
        runOnce: async () => {
          if (Date.now() < nextSweepAt) return false;
          const result = await service.processPublishedResults(SWEEP_BATCH);
          // A full batch means more may be waiting: sweep again right away.
          if (result.evaluations < SWEEP_BATCH) nextSweepAt = Date.now() + SWEEP_INTERVAL_MS;
          return result.evaluations >= SWEEP_BATCH;
        },
      },
      {
        name: 'certificate-generation',
        runOnce: () => service.processNextGenerationJob(),
      },
    ];
  },
};

export const certificateTemplatesModule: AppModule = {
  name: 'certificate-templates',
  prefix: '/admin/certificate-templates',
  routes: certificateTemplatesController,
};

export const studentCertificatesModule: AppModule = {
  name: 'student-certificates',
  prefix: '/student/certificates',
  routes: studentCertificatesController,
};

/** The scorecard sits next to the result routes of the attempt. */
export const studentScorecardModule: AppModule = {
  name: 'student-scorecard',
  prefix: '/student/exam-attempts',
  routes: studentScorecardController,
};

export const publicCertificatesModule: AppModule = {
  name: 'public-certificates',
  prefix: '/certificates',
  routes: publicCertificatesController,
};

export { examCycleOf } from './certificates.rules.js';
export { CertificatesService } from './certificates.service.js';
