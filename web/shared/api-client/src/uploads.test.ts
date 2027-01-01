// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it, vi } from 'vitest';
import { uploadFile } from './index';

const upload = { uploadUrl: 'https://bucket.example.test/', uploadFields: { key: 'imports/1/source.csv', policy: 'signed' } };

describe('uploadFile', () => {
  it('posts the signed fields first and the file last, without credentials', async () => {
    const send = vi.fn(async (...request: Parameters<typeof fetch>) => new Response(null, { status: request.length > 0 ? 204 : 400 }));

    await uploadFile(upload, new Blob(['a,b']), send);

    const [url, options] = send.mock.calls[0]!;
    expect(url).toBe(upload.uploadUrl);
    expect([...(options?.body as FormData).keys()]).toEqual(['key', 'policy', 'file']);
    expect(options).toMatchObject({ method: 'POST', credentials: 'omit' });
    expect(options?.headers).toBeUndefined();
  });

  it('fails when S3 refuses the file', async () => {
    await expect(uploadFile(upload, new Blob(['a']), async () => new Response('<Error/>', { status: 403 }))).rejects.toThrow('403');
  });
});
