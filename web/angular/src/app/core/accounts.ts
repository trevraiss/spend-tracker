// SPDX-License-Identifier: AGPL-3.0-only

import { inject, resource } from '@angular/core';
import { AppRuntime } from './app-runtime';

/** Every account, archived ones included. Call it while a component is being created. */
export function accountsResource() {
  const runtime = inject(AppRuntime);
  return resource({
    loader: async () => {
      const { data } = await runtime.api.GET('/api/accounts');
      if (!data) throw new Error('Could not load the accounts');
      return data;
    },
  });
}
