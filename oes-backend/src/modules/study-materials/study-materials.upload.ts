import { AppError } from '../../common/errors/app-error.js';
import { sanitizeDisplayFileName } from '../../common/security/upload-policy.js';

export interface UploadedFile {
  readonly name: string;
  readonly contentType: string;
  readonly bytes: Buffer;
}

const mb = (bytes: number) => String(Math.floor(bytes / 1024 / 1024));

/**
 * Reads the single `file` part of a multipart request. The raw body is already bounded by the
 * route's body limit, so buffering it is safe. Problems become 415 / 413 / 422 naming the field.
 */
export async function readUploadedFile(
  body: unknown,
  contentType: string | undefined,
  maxBytes: number,
): Promise<UploadedFile> {
  if (!(body instanceof Buffer) || !contentType?.toLowerCase().startsWith('multipart/form-data')) {
    throw new AppError('UNSUPPORTED_MEDIA_TYPE', {
      message: 'Send multipart/form-data with a "file" part.',
      details: [{ field: 'file', issue: 'Choose the file to upload.' }],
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
    throw new AppError('UNSUPPORTED_MEDIA_TYPE', {
      message: 'The upload could not be read. Send multipart/form-data with a "file" part.',
      details: [{ field: 'file', issue: 'Choose the file to upload.' }],
    });
  }
  const values = form.getAll('file');
  const [value] = values;
  if (values.length !== 1 || !(value instanceof File)) {
    throw new AppError('STUDY_MATERIAL_FILE_REJECTED', {
      message: 'Send exactly one "file" part.',
      details: [{ field: 'file', issue: 'Choose the file to upload.' }],
    });
  }
  if (value.size > maxBytes) {
    throw new AppError('PAYLOAD_TOO_LARGE', {
      message: `The file is larger than ${mb(maxBytes)} MB.`,
      details: [{ field: 'file', issue: `The file must be at most ${mb(maxBytes)} MB.` }],
    });
  }
  return {
    name: sanitizeDisplayFileName(value.name).slice(0, 255),
    contentType: value.type,
    bytes: Buffer.from(await value.arrayBuffer()),
  };
}
