export const CERTIFICATE_PATHS = {
  /** Student Dashboard → Certificates. */
  student: '/app/student/certificates',
  /** Admin → Certificate Management → Issued Certificates. */
  issued: '/app/certificates',
  /** Admin → Certificate Management → Templates. */
  templates: '/app/certificates/templates',
  detailPattern: '/app/certificates/issued/:certificateId',
  detail: (certificateId: string) =>
    `/app/certificates/issued/${encodeURIComponent(certificateId)}`,
  /** Public verification (no sign-in); the QR code on a certificate opens it. */
  verifyHome: '/verify',
  verifyPattern: '/verify/:certificateNumber',
  verify: (certificateNumber: string) => `/verify/${encodeURIComponent(certificateNumber)}`,
} as const;
