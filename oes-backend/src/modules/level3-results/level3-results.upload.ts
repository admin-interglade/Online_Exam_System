import { z } from 'zod';

import { AppError } from '../../common/errors/app-error.js';
import { sanitizeDisplayFileName } from '../../common/security/upload-policy.js';

import { IMPORT_MAX_BYTES } from './level3-results.rules.js';

/**
 * Reads the multipart body of the result import: the text part `examId` and one `file` part.
 * The body is already bounded by the route's raw-body limit, so buffering it is safe.
 */
export async function readImportUpload(
  body: unknown,
  contentType: string | undefined,
): Promise<{ examId: string; file: { name: string; bytes: Buffer } }> {
  if (!(body instanceof Buffer) || !contentType) {
    throw new AppError('UNSUPPORTED_MEDIA_TYPE', {
      message: 'Send multipart/form-data with an "examId" field and a "file" part.',
      details: [{ field: 'file', issue: 'Choose the result file to upload.' }],
    });
  }
  let form: FormData;
  try {
    form = await new Request('http://localhost/', {
      method: 'POST',
      headers: { 'content-type': contentType },
      body: new Uint8Array(body),
      // eslint-disable-next-line @typescript-eslint/no-deprecated
    }).formData();
  } catch {
    throw AppError.validation([
      { field: 'file', issue: 'The upload could not be read. Send multipart/form-data.' },
    ]);
  }
  const examId = form.get('examId');
  const parsedExamId = z.uuid().safeParse(typeof examId === 'string' ? examId.trim() : '');
  if (!parsedExamId.success) {
    throw AppError.validation([{ field: 'examId', issue: 'Send the exam id as a UUID.' }]);
  }
  const files = form.getAll('file');
  const [value] = files;
  if (files.length !== 1 || !(value instanceof File)) {
    throw AppError.validation([{ field: 'file', issue: 'Send exactly one "file" part.' }]);
  }
  if (value.size > IMPORT_MAX_BYTES) {
    throw new AppError('PAYLOAD_TOO_LARGE', { message: 'The file is larger than 5 MB.' });
  }
  return {
    examId: parsedExamId.data,
    file: {
      name: sanitizeDisplayFileName(value.name),
      bytes: Buffer.from(await value.arrayBuffer()),
    },
  };
}
