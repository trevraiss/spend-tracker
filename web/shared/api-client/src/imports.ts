// SPDX-License-Identifier: AGPL-3.0-only

import type { ApiClient, ApiSchemas } from './index';

/** All of an import's possible duplicates. The API returns them in pages, and an empty page is the end. */
export async function loadPossibleDuplicates(api: ApiClient, id: number): Promise<ApiSchemas['ImportedTransaction'][]> {
  const all: ApiSchemas['ImportedTransaction'][] = [];
  for (;;) {
    const { data } = await api.GET('/api/admin/imports/{id}/transactions', {
      params: { path: { id }, query: { possibleDuplicates: true, after: all.at(-1)?.id ?? 0 } },
    });
    if (!data) throw new Error('Could not load the possible duplicates');
    if (data.length === 0) return all;
    all.push(...data);
  }
}
