// SPDX-License-Identifier: AGPL-3.0-only

import { ChangeDetectionStrategy, Component, inject, resource } from '@angular/core';
import { AppRuntime } from '../core/app-runtime';

@Component({
  selector: 'st-home-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="card">
      <header class="row">
        <h1>Spend Tracker</h1>
        <button type="button" (click)="signOut()">Sign out</button>
      </header>
      @if (me.isLoading()) {
        <p>Loading…</p>
      } @else if (me.error()) {
        <p role="alert" class="error">We couldn't load your profile.</p>
      } @else if (me.value(); as user) {
        <p>
          Signed in as <strong>{{ user.displayName ?? user.email }}</strong> ({{ user.role }}).
        </p>
      }
    </section>
  `,
})
export class HomePage {
  readonly #runtime = inject(AppRuntime);

  protected readonly me = resource({
    loader: async () => {
      const { data, error } = await this.#runtime.api.GET('/api/me');
      if (error || !data) throw new Error('Could not load your profile');
      return data;
    },
  });

  protected signOut(): void {
    void this.#runtime.auth.signOut();
  }
}
