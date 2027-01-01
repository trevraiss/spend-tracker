// SPDX-License-Identifier: AGPL-3.0-only

import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { RouterLink, RouterLinkActive } from '@angular/router';
import { AppRuntime } from '../core/app-runtime';
import { injectCurrentUser } from '../core/current-user';

/** A component of its own, so the profile is only asked for once someone is signed in. */
@Component({
  selector: 'st-admin-links',
  // The links belong to the menu's own layout.
  styles: ':host { display: contents; }',
  imports: [RouterLink, RouterLinkActive],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (isAdmin()) {
      <a routerLink="/imports" routerLinkActive="active" ariaCurrentWhenActive="page">Imports</a>
    }
  `,
})
export class AdminLinks {
  protected readonly isAdmin = injectCurrentUser().isAdmin;
}

@Component({
  selector: 'st-nav-bar',
  imports: [AdminLinks, RouterLink, RouterLinkActive],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (runtime.authState().status === 'signed-in') {
      <header class="navbar">
        <nav aria-label="Main">
          <a routerLink="/" routerLinkActive="active" [routerLinkActiveOptions]="{ exact: true }" ariaCurrentWhenActive="page">Home</a>
          <a routerLink="/transactions" routerLinkActive="active" ariaCurrentWhenActive="page">Transactions</a>
          <a routerLink="/accounts" routerLinkActive="active" ariaCurrentWhenActive="page">Accounts</a>
          <st-admin-links />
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
