// SPDX-License-Identifier: AGPL-3.0-only

import { effect, inject, resource, type Signal } from '@angular/core';
import { loadPossibleDuplicates, type ApiSchemas } from '@spend-tracker/api-client';
import { importPollMilliseconds, isImportWorking } from '@spend-tracker/domain';
import { AppRuntime } from './app-runtime';

/** The latest imports, newest first. Call these functions while a component is being created. */
export function importsResource() {
  const runtime = inject(AppRuntime);
  return resource({
    loader: async () => {
      const { data } = await runtime.api.GET('/api/admin/imports');
      if (!data) throw new Error('Could not load the imports');
      return data;
    },
  });
}

/** One import, or null if it doesn't exist. Keeps checking while its file is on its way or being read. */
export function importResource(id: Signal<string>) {
  const runtime = inject(AppRuntime);
  let last: ApiSchemas['ImportResponse'] | undefined;
  const load = async (number: number) => {
    try {
      const { data, response } = await runtime.api.GET('/api/admin/imports/{id}', { params: { path: { id: number } } });
      if (response.status === 404) return null;
      if (data) return (last = data);
    } catch {
      // Handled below, like any other failure.
    }
    // One failed check shouldn't take the page away. A copy, so the effect below checks again.
    if (last?.id === number) return { ...last };
    throw new Error('Could not load the import');
  };
  const item = resource({ params: () => Number(id()), loader: ({ params }) => load(params) });
  effect((onCleanup) => {
    const now = item.hasValue() ? item.value() : null;
    if (!now || !isImportWorking(now.status)) return;
    const timer = setTimeout(() => item.reload(), importPollMilliseconds);
    onCleanup(() => clearTimeout(timer));
  });
  /** Like reload(), but finishes only when the new state is shown. */
  const refresh = async () => item.set(await load(Number(id())));
  return { item, refresh };
}

/** The formats that accounts remember. */
export function importFormatsResource() {
  const runtime = inject(AppRuntime);
  return resource({
    loader: async () => {
      const { data } = await runtime.api.GET('/api/admin/import-formats');
      if (!data) throw new Error('Could not load the formats');
      return data;
    },
  });
}

/** All of an import's possible duplicates, because each needs a decision. */
export function possibleDuplicatesResource(id: Signal<number>) {
  const runtime = inject(AppRuntime);
  return resource({ params: () => id(), loader: ({ params }) => loadPossibleDuplicates(runtime.api, params) });
}
