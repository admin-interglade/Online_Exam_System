import { Award, FileBadge } from 'lucide-react';

import { RequireAccess } from '@/app/access';
import { type FeatureModule } from '@/app/routes/route-handle';

import { CERTIFICATES_READ, STUDENT_CERTIFICATES_ACCESS } from './access';
import { CERTIFICATE_PATHS } from './paths';

const verifyPage = async () => ({
  Component: (await import('./pages/CertificateVerificationPage')).CertificateVerificationPage,
});

/**
 * Certificates (oes-backend docs/certificates-api.md): the student's certificates, certificate
 * management for central admins, and the public verification page the QR code opens. Route
 * guards are for usability; the backend authorizes every call.
 */
export const certificatesModule: FeatureModule = {
  id: 'certificates',
  routes: [
    {
      element: <RequireAccess requirement={STUDENT_CERTIFICATES_ACCESS} />,
      children: [
        {
          path: CERTIFICATE_PATHS.student,
          handle: { title: 'My certificates', breadcrumb: 'Certificates' },
          lazy: async () => ({
            Component: (await import('./pages/StudentCertificatesPage')).StudentCertificatesPage,
          }),
        },
      ],
    },
    {
      element: <RequireAccess requirement={CERTIFICATES_READ} />,
      children: [
        {
          path: CERTIFICATE_PATHS.issued,
          handle: { title: 'Issued certificates', breadcrumb: 'Certificates' },
          lazy: async () => ({
            Component: (await import('./pages/IssuedCertificatesPage')).IssuedCertificatesPage,
          }),
        },
        {
          path: CERTIFICATE_PATHS.templates,
          handle: { title: 'Certificate templates', breadcrumb: 'Templates' },
          lazy: async () => ({
            Component: (await import('./pages/CertificateTemplatesPage')).CertificateTemplatesPage,
          }),
        },
        {
          path: CERTIFICATE_PATHS.detailPattern,
          handle: { title: 'Certificate', breadcrumb: 'Certificate' },
          lazy: async () => ({
            Component: (await import('./pages/CertificateDetailPage')).CertificateDetailPage,
          }),
        },
      ],
    },
  ],
  // PUBLIC: anyone with a certificate ID or its QR code; no sign-in.
  publicRoutes: [
    {
      path: CERTIFICATE_PATHS.verifyHome,
      handle: { title: 'Certificate verification' },
      lazy: verifyPage,
    },
    {
      path: CERTIFICATE_PATHS.verifyPattern,
      handle: { title: 'Certificate verification' },
      lazy: verifyPage,
    },
  ],
  navigation: [
    {
      id: 'student-certificates',
      label: 'Certificates',
      to: CERTIFICATE_PATHS.student,
      icon: Award,
      access: STUDENT_CERTIFICATES_ACCESS,
      order: 13.5,
    },
    {
      id: 'certificate-management',
      label: 'Certificates',
      to: CERTIFICATE_PATHS.issued,
      icon: FileBadge,
      access: CERTIFICATES_READ,
      order: 23.9,
    },
  ],
};
