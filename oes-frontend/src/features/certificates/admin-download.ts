import { ApiError } from '@/services/api/api-error';
import { certificateService } from '@/services/certificates/certificate-service';
import { type DownloadLink } from '@/types/certificates';

/**
 * A fresh signed link for an administrator: the details are read again for every download, so an
 * expired link is never used.
 */
export async function adminDownloadLink(certificateId: string): Promise<DownloadLink> {
  const detail = await certificateService.adminCertificate(certificateId);
  if (!detail.downloadUrl || detail.expiresIn === null) {
    throw new ApiError('conflict', {
      status: 409,
      code: 'CERTIFICATE_NOT_ISSUED',
      cause: 'No download link for this certificate',
    });
  }
  return { downloadUrl: detail.downloadUrl, expiresIn: detail.expiresIn };
}
