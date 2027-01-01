// SPDX-License-Identifier: AGPL-3.0-only

import { ChangeDetectionStrategy, Component } from '@angular/core';
import { Loading } from '../components/loading';
import { injectCurrentUser } from '../core/current-user';

@Component({
  selector: 'st-home-page',
  imports: [Loading],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="card">
      <h1>Spend Tracker</h1>
      @if (me.isLoading()) {
        <st-loading />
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
  protected readonly me = injectCurrentUser().profile;
}
