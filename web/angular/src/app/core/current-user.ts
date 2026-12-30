// SPDX-License-Identifier: AGPL-3.0-only

import { computed, Injectable, inject, resource } from '@angular/core';
import { AppRuntime } from './app-runtime';

/** The signed-in user's profile and role. The API enforces the role; the app only uses it to decide what to show. */
@Injectable({ providedIn: 'root' })
export class CurrentUser {
  readonly #runtime = inject(AppRuntime);

  readonly profile = resource({
    loader: async () => {
      const { data, error } = await this.#runtime.api.GET('/api/me');
      if (error || !data) throw new Error('Could not load your profile');
      return data;
    },
  });

  readonly isAdmin = computed(() => this.profile.hasValue() && this.profile.value().role === 'admin');
}

/** The shared CurrentUser. Tries again if the last attempt failed, so opening another page recovers without a reload. */
export function injectCurrentUser(): CurrentUser {
  const user = inject(CurrentUser);
  if (user.profile.error()) user.profile.reload();
  return user;
}
