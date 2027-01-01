// SPDX-License-Identifier: AGPL-3.0-only

/** What the API returns for an upload: where to post the file, and the signed fields to send with it. */
export interface SignedUpload {
  readonly uploadUrl: string;
  readonly uploadFields: Readonly<Record<string, string>>;
}

/**
 * Posts a file straight to S3 (ADR-0023). The signed fields are the only permission needed, so the access token is
 * never sent. Throws if S3 refuses it.
 */
export async function uploadFile(upload: SignedUpload, file: Blob, send: typeof fetch = fetch): Promise<void> {
  const form = new FormData();
  for (const [name, value] of Object.entries(upload.uploadFields)) form.append(name, value);
  // S3 ignores every field after the file.
  form.append('file', file);
  const response = await send(upload.uploadUrl, { method: 'POST', body: form, credentials: 'omit' });
  if (!response.ok) throw new Error(`The upload was refused (${String(response.status)}).`);
}
