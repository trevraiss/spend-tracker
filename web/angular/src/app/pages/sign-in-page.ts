// SPDX-License-Identifier: AGPL-3.0-only

import { ChangeDetectionStrategy, Component, effect, inject, input, signal } from '@angular/core';
import { Router } from '@angular/router';
import { safeReturnPath } from '@spend-tracker/auth';
import { AppRuntime } from '../core/app-runtime';

@Component({
  selector: 'st-sign-in-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="card narrow">
      <h1>Spend Tracker</h1>
      <p>Sign in with your email, password and authenticator app.</p>
      <button type="button" class="primary" (click)="signIn()" [disabled]="busy()">
        {{ busy() ? 'Redirecting…' : 'Sign in' }}
      </button>
      @if (failed()) {
        <p role="alert" class="error">Sign-in is unavailable right now. Please try again.</p>
      }
    </section>
  `,
})
export class SignInPage {
  /** Bound from the ?returnPath= query parameter set by authGuard. */
  readonly returnPath = input<string>();

  readonly #runtime = inject(AppRuntime);
  readonly #router = inject(Router);
  protected readonly busy = signal(false);
  protected readonly failed = signal(false);

  constructor() {
    effect(() => {
      if (this.#runtime.authState().status === 'signed-in') {
        void this.#router.navigateByUrl(safeReturnPath(this.returnPath()), { replaceUrl: true });
      }
    });
  }

  protected signIn(): void {
    this.busy.set(true);
    this.failed.set(false);
    this.#runtime.auth.signIn(safeReturnPath(this.returnPath())).catch(() => {
      this.busy.set(false);
      this.failed.set(true);
    });
  }
}
