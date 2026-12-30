// SPDX-License-Identifier: AGPL-3.0-only

import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { RouterLink, RouterLinkActive } from '@angular/router';
import { AppRuntime } from '../core/app-runtime';

@Component({
  selector: 'st-nav-bar',
  imports: [RouterLink, RouterLinkActive],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (runtime.authState().status === 'signed-in') {
      <header class="navbar">
        <nav aria-label="Main">
          <a routerLink="/" routerLinkActive="active" [routerLinkActiveOptions]="{ exact: true }" ariaCurrentWhenActive="page">Home</a>
          <a routerLink="/accounts" routerLinkActive="active" ariaCurrentWhenActive="page">Accounts</a>
        </nav>
        <button type="button" (click)="signOut()">Sign out</button>
      </header>
    }
  `,
})
export class NavBar {
  protected readonly runtime = inject(AppRuntime);

  protected signOut(): void {
    void this.runtime.auth.signOut();
  }
}
